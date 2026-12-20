import { longDate, shortDate, yearOf } from "../lib/dates";
import { euros, number, percent, quantity } from "../lib/format";
import { valueOn } from "../lib/loans";
import { sum } from "../lib/settings";
import type { DividendYear, Share, SharesReport } from "../lib/shares";
import { INCOME, OUTFLOW, columnChart, lineChart, shadedTable, signedBars } from "./charts";
import { block, footerFor, isNothing, list, optional, shortName, some } from "./common";
import { Sheet, hex, mm, type Column } from "./sheet";

const TITLE = "Acciones";
const BOUGHT = hex("#0b4a94");
const PUT = hex("#b9c3cf");
const DENSE = { size: 8, rowHeight: mm(4.8) };
/** The years that can be read in a row. */
const MOST_YEARS = 15;
/** A purchase may be somewhat above the price of that day, which is the one at the close. */
const FAR = 1.1;

const right = (title: string, width: number): Column => ({ title, width, align: "right" });
const signedPercent = (value: number) => percent(value, true);

export async function sharesPdf(report: SharesReport): Promise<Uint8Array> {
  const { now, shares, total, without } = report;
  const sheet = await Sheet.create(TITLE, footerFor(now));
  const left = without.length > 0 ? `. Sin ${list(without.map(shortName))}` : "";
  sheet.startPage(TITLE, `Sumando todas las cuentas, a ${longDate(now)}${left}`);
  const dividends = total.paid + total.inKind;
  sheet.figures([
    { label: "Valen hoy", value: euros(total.value), note: `Me costaron ${euros(total.cost)}` },
    {
      label: total.rise < 0 ? "Han bajado" : "Han subido",
      value: euros(total.rise, true),
      note: "Las que tengo ahora",
    },
    {
      label: "Dividendos cobrados",
      value: euros(dividends, true),
      note: "Sin comisiones ni impuestos",
    },
    {
      label: "Ganancia total",
      value: euros(total.total, true),
      note: optional(total.yearly, (value) => `${percent(value)} al año de media`),
    },
  ]);
  block(
    sheet,
    "Cada valor",
    {
      columns: [
        { title: "Valor", width: 53 },
        right("Desde", 18),
        right("Títulos", 13),
        right("Costaron", 20),
        right("Valen hoy", 21),
        right("Dividendos", 19),
        right("Ganancia total", 23),
        right("Al año", 16),
      ],
      rows: shares.map((share) => [
        shortName(share.name),
        shortDate(share.since),
        quantity(share.units),
        euros(share.cost),
        euros(share.value),
        euros(share.paid + share.inKind),
        euros(share.total, true),
        optional(share.yearly, signedPercent),
      ]),
      total: [
        "Total",
        "",
        "",
        euros(total.cost),
        euros(total.value),
        euros(dividends),
        euros(total.total, true),
        optional(total.yearly, signedPercent),
      ],
      size: 8,
    },
    "Al año: media anual según la fecha de cada compra y cobro. Con poco tiempo, se dispara",
  );
  if (report.doubtful.length > 0) {
    sheet.paragraph(
      `Los movimientos no dan los títulos que Wealthfolio dice que hay de ${list(report.doubtful.map(shortName))}: sus cifras pueden no ser las correctas.`,
    );
  }
  signedBars(
    sheet,
    "De dónde sale la ganancia",
    [
      { name: "Cambio de las que tengo", value: total.rise },
      {
        name: "Dividendos",
        value: dividends,
        note: total.inKind > 0 ? `${euros(total.inKind)} llegaron en acciones` : undefined,
      },
      { name: "Ganado o perdido al vender", value: total.sold },
      { name: "Comisiones e impuestos aparte", value: -total.apart },
    ].filter(({ value }) => !isNothing(value)),
    { name: "Ganancia total", value: total.total },
    { up: INCOME, down: OUTFLOW },
  );
  sheet.heading("Lo que valían y lo que había puesto, al cierre de cada año", mm(47), "Euros");
  sheet.legend([
    ["Valor", INCOME],
    ["Puesto: compras menos ventas", PUT],
  ]);
  sheet.y -= mm(2);
  columnChart(
    sheet,
    report.closings.map(({ day, value, put }) => ({
      label: day === now ? "Hoy" : String(yearOf(day)),
      values: [value, put],
    })),
    [INCOME, PUT],
    { height: mm(27) },
  );
  drawDividends(sheet, report);
  drawCharges(sheet, report);
  for (const share of shares) drawShare(sheet, share, report);
  return sheet.save();
}

const earned = ({ net, inKind }: DividendYear) => net + inKind;

function drawDividends(sheet: Sheet, { shares, now, total }: SharesReport): void {
  const paying = shares.filter(({ dividends }) => dividends.length > 0);
  if (paying.length === 0) return;
  const first = Math.min(...paying.map(({ dividends }) => dividends[0].year));
  const all = yearOf(now) - first + 1;
  const years = Array.from(
    { length: Math.min(all, MOST_YEARS) },
    (_, index) => yearOf(now) - index,
  );
  years.reverse();
  const inYear = (share: Share, year: number) =>
    sum(share.dividends.filter((row) => row.year === year).map(earned));
  shadedTable(sheet, {
    title: "Dividendos de cada año",
    note: `Euros netos, sin céntimos. Más oscuro, más dividendo dentro de cada fila${all > MOST_YEARS ? ". El total, desde el principio" : ""}`,
    first: "Valor",
    columns: [...years.map(String), "Total"],
    rows: paying.map((share) => ({
      name: shortName(share.name),
      values: [...years.map((year) => inYear(share, year)), share.paid + share.inKind],
    })),
    totals: [
      ...years.map((year) => sum(paying.map((share) => inYear(share, year)))),
      total.paid + total.inKind,
    ],
    shaded: years.length,
  });
}

function drawCharges(sheet: Sheet, { shares, total }: SharesReport): void {
  const parts = ({ charges }: Pick<Share, "charges">) => [
    charges.trading,
    charges.dividends,
    charges.other,
    charges.taxes,
  ];
  if (isNothing(sum(parts(total)))) return;
  const gross = sum(
    shares.flatMap(({ dividends }) => dividends.map((year) => year.gross + year.inKind)),
  );
  const arrived = (100 * (total.paid + total.inKind)) / gross;
  block(
    sheet,
    "Comisiones e impuestos",
    {
      columns: [
        { title: "Valor", width: 53 },
        right("Comprar y vender", 29),
        right("Cobrar dividendos", 31),
        right("Otras", 24),
        right("Impuestos", 22),
        right("Total", 24),
      ],
      rows: shares
        .filter((share) => !isNothing(sum(parts(share))))
        .map((share) => [
          shortName(share.name),
          ...parts(share).map(some),
          euros(sum(parts(share))),
        ]),
      total: ["Total", ...parts(total).map((part) => euros(part)), euros(sum(parts(total)))],
      ...DENSE,
    },
    gross > 0 ? `De cada 100 € de dividendo han llegado ${number(arrived, 0)}` : undefined,
  );
}

function drawShare(sheet: Sheet, share: Share, { now }: SharesReport): void {
  const { units, cost, value, price, total, operations, dividends } = share;
  const earnings = share.paid + share.inKind;
  sheet.startPage(
    shortName(share.name),
    units > 0
      ? `${quantity(units)} ${units === 1 ? "título" : "títulos"}, desde el ${longDate(share.since)}`
      : `Ya no tengo ninguno. El primero, del ${longDate(share.since)}`,
  );
  sheet.figures([
    { label: "Precio", value: `${number(price.value, 3)} €`, note: `El ${shortDate(price.day)}` },
    { label: "Valen hoy", value: euros(value), note: `Me costaron ${euros(cost)}` },
    {
      label: "Dividendos cobrados",
      value: euros(earnings),
      note: "Sin comisiones ni impuestos",
    },
    {
      label: "Ganancia total",
      value: euros(total, true),
      note: optional(share.yearly, (yearly) => `${percent(yearly)} al año`),
    },
  ]);

  const marks = operations
    .filter(({ what, price: paid }) => ["Compra", "Venta"].includes(what) && paid > 0)
    .map((operation) => ({
      day: operation.day,
      // In units of now, like the line.
      value: operation.price / operation.split,
      color: operation.what === "Venta" ? OUTFLOW : BOUGHT,
    }));
  const sales = marks.some(({ color }) => color === OUTFLOW);
  const average = units > 0 ? cost / units : undefined;
  sheet.heading(
    sales ? "Precio, compras y ventas" : "Precio y compras",
    mm(70),
    optional(
      average,
      (each) => `La línea de puntos es lo que me costó de media cada una: ${number(each, 3)} €`,
    ),
  );
  sheet.legend([
    ["Precio en euros", INCOME],
    ["Compra", BOUGHT],
    ...(sales ? [["Venta", OUTFLOW] as [string, typeof OUTFLOW]] : []),
  ]);
  sheet.y -= mm(2);
  lineChart(sheet, share.prices, marks, average, { to: now, height: mm(48) });

  const parts = (
    [
      [share.rise, "de las que tengo"],
      [earnings, "de dividendos"],
      [share.sold, "al vender"],
      [-share.apart, "de comisiones e impuestos aparte"],
    ] as const
  ).filter(([amount]) => !isNothing(amount));
  const reasons = list(parts.map(([amount, from]) => `${euros(amount, true)} ${from}`));
  // The old prices only come lowered. One that was paid below the line had a discount.
  const adjusted = marks.some(
    ({ day, value: paid }) => paid > (valueOn(share.prices, day)?.value ?? paid) * FAR,
  );
  sheet.paragraph(
    [
      parts.length > 0 ? `Ganancia total: ${reasons}.` : "",
      share.accounts.length > 1 ? `Han estado en ${list(share.accounts)}.` : "",
      adjusted
        ? "Las compras antiguas pueden no caer en la línea: los precios de entonces llegan ajustados por lo que la empresa ha repartido después."
        : "",
    ]
      .filter(Boolean)
      .join(" "),
  );

  const signed = (amount: number) => (isNothing(amount) ? "" : euros(amount, true));
  const change = (count: number) =>
    Math.abs(count) < 1e-6 ? "" : (count > 0 ? "+" : "–") + quantity(Math.abs(count));
  block(sheet, "Movimientos", {
    columns: [
      { title: "Fecha", width: 20 },
      { title: "Qué", width: 38 },
      { title: "Cuenta", width: 40 },
      right("Títulos", 15),
      right("Precio", 18),
      right("Gastos", 16),
      right("Importe", 24),
      right("Quedan", 15),
    ],
    rows: operations.map((operation) => [
      shortDate(operation.day),
      operation.what,
      operation.account,
      change(operation.units),
      operation.price > 0 ? `${number(operation.price, 3)} €` : "",
      some(operation.charges),
      signed(operation.cash),
      quantity(operation.left),
    ]),
    ...DENSE,
  });

  if (dividends.length === 0) return;
  const columns = ["gross", "fee", "tax", "net", "inKind"] as const;
  block(sheet, "Dividendos de cada año", {
    columns: [
      { title: "Año", width: 18 },
      right("Cobros", 16),
      right("Bruto", 28),
      right("Comisiones", 26),
      right("Impuestos", 26),
      right("Neto", 28),
      right("En acciones", 26),
    ],
    rows: dividends.map((year) => [
      String(year.year),
      String(year.count),
      ...columns.map((column) => some(year[column])),
    ]),
    total:
      dividends.length > 1
        ? [
            "Total",
            String(sum(dividends.map(({ count }) => count))),
            ...columns.map((column) => some(sum(dividends.map((year) => year[column])))),
          ]
        : undefined,
    ...DENSE,
  });
}
