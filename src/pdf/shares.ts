import { longDate, shortDate, yearEnd, yearOf } from "../lib/dates";
import { euros, number, percent, quantity } from "../lib/format";
import { valueOn } from "../lib/loans";
import { sum } from "../lib/settings";
import type { DividendYear, Share, ShareYear, SharesReport } from "../lib/shares";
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
  drawYears(sheet, report);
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

/** The years that fit side by side in a row. */
const YEAR_COLUMNS = 9;
/** One colour for each share in the chart of weights; the rest go together, in grey. */
const WEIGHTS = ["#257de0", "#f47230", "#3d8a5c", "#8e6cc9", "#d4a72c", "#2bb3b1"].map(hex);
const THE_REST = hex("#8a8a8a");

const signedWhole = (value: number) => (Math.abs(value) < 0.5 ? "·" : number(value, 0, true));

/** Each share year by year: what it won, its return, its dividend on cost, and its weight. */
function drawYears(sheet: Sheet, { shares, now }: SharesReport): void {
  const first = Math.min(...shares.flatMap(({ years }) => years.map(({ year }) => year)));
  if (!Number.isFinite(first) || first >= yearOf(now)) return;
  const all = Array.from({ length: yearOf(now) - first + 1 }, (_, index) => first + index);
  const years = all.slice(-YEAR_COLUMNS);
  const partial = now !== yearEnd(yearOf(now));
  const label = (year: number) => (partial && year === yearOf(now) ? `${year}*` : String(year));
  const of = (share: Share, year: number): ShareYear | undefined =>
    share.years.find((row) => row.year === year);
  const until = partial ? ` * Hasta el ${shortDate(now)}.` : "";

  sheet.startPage(TITLE, `Año a año, sumando todas las cuentas, a ${longDate(now)}`);
  const columns = [{ title: "Valor", width: 30 }, ...years.map((year) => right(label(year), 16))];
  block(
    sheet,
    "Lo que ha ganado cada valor cada año",
    {
      columns,
      rows: shares.map((share) => [
        shortName(share.name),
        ...years.map((year) => optional(of(share, year)?.gain, signedWhole)),
      ]),
      total: [
        "Total",
        ...years.map((year) => signedWhole(sum(shares.map((share) => of(share, year)?.gain ?? 0)))),
      ],
      ...DENSE,
    },
    "Euros, sin céntimos",
  );
  block(
    sheet,
    "Rentabilidad de cada año",
    {
      columns,
      rows: shares.map((share) => [
        shortName(share.name),
        ...years.map((year) => optional(of(share, year)?.rate, signedPercent)),
      ]),
      ...DENSE,
    },
    "Lo ganado entre lo que valían, contando los días de cada compra y venta",
    mm(14),
  );
  sheet.paragraph(
    `Lo ganado es lo que subieron o bajaron, más los dividendos, menos comisiones e impuestos: los años suman la ganancia total. Sin rentabilidad el año en que se compró la mayor parte: con tan poco tiempo, se dispara.${until}`,
  );
  sheet.y -= mm(3);

  const paying = shares.filter((share) => share.years.some(({ dividends }) => dividends > 0));
  if (paying.length > 0) {
    const yieldOf = (row?: ShareYear) =>
      row && row.dividends > 0 && row.cost >= 1 ? percent(row.dividends / row.cost) : "";
    block(
      sheet,
      "Dividendo sobre lo que costó",
      {
        columns: [
          { title: "Valor", width: 30 },
          right("Coste hoy", 20),
          ...years.map((year) => right(label(year), 14.5)),
        ],
        rows: paying.map((share) => [
          shortName(share.name),
          euros(share.cost),
          ...years.map((year) => yieldOf(of(share, year))),
        ]),
        ...DENSE,
      },
      "Dividendos brutos del año entre lo que costaron",
      mm(12),
    );
    sheet.paragraph(
      "Lo que costaron los títulos que quedaban al cierre de cada año, con los dividendos en acciones como coste. Un dividendo extraordinario sube el de su año.",
    );
    sheet.y -= mm(3);
  }
  if (shares.length > 1) drawWeights(sheet, shares, years, label);
}

function drawWeights(
  sheet: Sheet,
  shares: Share[],
  years: number[],
  label: (year: number) => string,
): void {
  const named = shares.slice(0, shares.length > WEIGHTS.length ? WEIGHTS.length - 1 : WEIGHTS.length);
  const rest = shares.slice(named.length);
  const at = (share: Share, year: number) => share.years.find((row) => row.year === year)?.end ?? 0;
  const closings = years
    .map((year) => ({ year, total: sum(shares.map((share) => at(share, year))) }))
    .filter(({ total }) => total > 0.5);
  if (closings.length === 0) return;
  const colors = [...WEIGHTS.slice(0, named.length), ...(rest.length ? [THE_REST] : [])];
  const height = mm(30);
  // The chart and its table by sectors, in the same page.
  const sectorsHeight = Sheet.tableHeight({ columns: [], rows: closings.map(() => []), ...DENSE });
  sheet.heading(
    "Cuánto pesa cada valor",
    height + mm(34) + sectorsHeight,
    "Porcentaje del valor de las acciones al cierre de cada año",
  );
  sheet.legend([
    ...named.map((share, index): [string, typeof THE_REST] => [shortName(share.name), WEIGHTS[index]]),
    ...(rest.length ? [["Los demás", THE_REST] as [string, typeof THE_REST]] : []),
  ]);
  columnChart(
    sheet,
    closings.map(({ year, total }) => ({
      label: label(year),
      values: [
        ...named.map((share) => (100 * at(share, year)) / total),
        ...(rest.length ? [(100 * sum(rest.map((share) => at(share, year)))) / total] : []),
      ],
    })),
    colors,
    { height, stacked: true },
  );

  const sectors = [...new Set(shares.map(({ sector }) => sector ?? "Sin sector"))];
  block(
    sheet,
    "Por sectores",
    {
      columns: [
        { title: "Cierre", width: 20 },
        right("Valor", 24),
        ...sectors.map((sector) => right(sector, 26)),
        right("El mayor", 20),
      ],
      rows: closings.map(({ year, total }) => [
        label(year),
        euros(total),
        ...sectors.map((sector) => {
          const part = sum(
            shares.filter((share) => (share.sector ?? "Sin sector") === sector).map((share) => at(share, year)),
          );
          return part > 0.5 ? percent(part / total) : "";
        }),
        percent(Math.max(...shares.map((share) => at(share, year))) / total),
      ]),
      ...DENSE,
    },
    "Los sectores, como los tiene Wealthfolio. «El mayor»: lo que pesa el valor más grande",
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
