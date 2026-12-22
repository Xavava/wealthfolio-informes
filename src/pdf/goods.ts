import { longDate, shortDate, daysBetween, yearEnd, yearOf, type Day } from "../lib/dates";
import { euros, number, percent } from "../lib/format";
import type { GoodCosts, GoodsReport } from "../lib/goods";
import { sum } from "../lib/settings";
import { total } from "../lib/spending";
import type { Good } from "../lib/wealth";
import { shadedTable } from "./charts";
import { block, columnTotal, footerFor, isNothing, list, optional } from "./common";
import { Sheet, mm, type Column } from "./sheet";

const TITLE = "Viviendas y vehículos";
/** The ones that fit in the main figures. */
const MOST_FIGURES = 2;

const right = (title: string, width: number): Column => ({ title, width, align: "right" });

/** What it has gained or lost each year, on average. In less than a year it says nothing. */
function yearly({ bought, price, day, value }: Good): string {
  const years = bought ? daysBetween(bought, day) / 365.25 : 0;
  return price && years >= 1 ? percent((value / price) ** (1 / years) - 1, true) : "";
}

export async function goodsPdf(report: GoodsReport): Promise<Uint8Array> {
  const { now, goods, costs } = report;
  const sheet = await Sheet.create(TITLE, footerFor(now));
  sheet.startPage(TITLE, `Lo que valen y lo que cuestan, a ${longDate(now)}`);
  const value = sum(goods.map((good) => good.value));
  const price = columnTotal(goods, (good) => good.price);
  sheet.figures([
    { label: "Valen hoy", value: euros(value), note: "Según tus valoraciones" },
    ...(price == null
      ? []
      : [
          {
            label: "Costaron",
            value: euros(price),
            note: `${euros(value - price, true)} desde entonces`,
          },
        ]),
    ...costs.slice(0, MOST_FIGURES).map(({ good, monthly }) => ({
      label: `${good.name}, al mes`,
      value: euros(monthly),
      note: "Media de los últimos doce meses",
    })),
  ]);
  block(sheet, "Cada bien", {
    columns: [
      { title: "Bien", width: 46 },
      right("Comprado el", 24),
      right("Costó", 30),
      right("Vale", 30),
      right("Cambio", 32),
      right("Al año", 18),
      right("Valorado el", 24),
    ],
    rows: goods.map((good) => [
      good.name,
      optional(good.bought, shortDate),
      optional(good.price, (paid) => euros(paid)),
      euros(good.value),
      optional(good.price, (paid) => euros(good.value - paid, true)),
      yearly(good),
      shortDate(good.day),
    ]),
    total: [
      "Total",
      "",
      optional(price, (paid) => euros(paid)),
      euros(value),
      optional(price, (paid) => euros(value - paid, true)),
      "",
      "",
    ],
    size: 8,
  });
  for (const cost of costs) drawCosts(sheet, cost);
  drawNotes(sheet, report);
  drawHistory(sheet, report);
  return sheet.save();
}

function drawCosts(sheet: Sheet, { good, years, rows, monthly, since }: GoodCosts): void {
  shadedTable(sheet, {
    title: `Lo que cuesta: ${good.name}`,
    note: "Euros, sin céntimos. Más oscuro, más gasto dentro de cada fila",
    first: "Gasto",
    columns: [...years.map(String), "Al mes"],
    rows: rows.map((row) => ({ name: row.name, values: [...row.years, row.monthly] })),
    totals: [...years.map((_, index) => sum(rows.map((row) => row.years[index]))), monthly],
    shaded: years.length,
  });
  if (!since || good.price == null) return;
  const { spent, months } = since;
  const change = good.value - good.price;
  // What goes up in value is not a gain until it is sold, so it takes nothing away from the cost.
  const lost = Math.max(0, -change);
  const changed = `ha ${change < 0 ? "perdido" : "ganado"} ${euros(Math.abs(change))} de valor`;
  sheet.paragraph(
    `Desde la compra, el ${shortDate(good.bought!)}, ${changed} y ha costado ${euros(spent)}. ${lost > 0 ? "Entre las dos cosas" : "El gasto"}, ${euros((lost + spent) / months)} al mes.`,
  );
}

function drawNotes(sheet: Sheet, { goods, costs, apart }: GoodsReport): void {
  const without = goods.filter(({ id }) => !costs.some(({ good }) => good.id === id));
  const refunds = costs.some(({ rows }) =>
    rows.some(({ years }) => years.some((year) => year <= -0.5)),
  );
  sheet.paragraph(
    [
      "«Al mes» es la media de los últimos doce meses.",
      refunds ? "Un importe negativo es que ese año hubo más abonos que gastos." : "",
      apart.length > 0
        ? `Fuera quedan los gastos que has marcado como extraordinarios: ${euros(total(apart))} en ${list([...new Set(apart.map(({ day }) => String(yearOf(day))))])}.`
        : "",
      without.length > 0 ? `Sin gastos asignados: ${list(without.map(({ name }) => name))}.` : "",
      "Qué gastos son de cada uno se elige en los Ajustes. El valor es una estimación, no un precio de venta.",
    ]
      .filter(Boolean)
      .join(" "),
  );
}

/** The years that fit in a table, and the goods side by side. */
const MOST_ROWS = 12;
const MOST_BESIDE = 4;
const DENSE = { size: 8, rowHeight: mm(4.8) };

function drawHistory(sheet: Sheet, report: GoodsReport): void {
  const { now, history, costs } = report;
  const changing = history.filter(({ years }) => years.length > 0).slice(0, MOST_BESIDE);
  const loans = history.flatMap(({ good, loans: rows }) => rows.map((row) => ({ good, ...row })));
  const priced = history.filter(({ good }) => good.price != null);
  if (changing.length === 0 && loans.length === 0 && priced.length === 0) return;
  sheet.startPage(TITLE, `Año a año, a ${longDate(now)}`);
  const label = (year: number) => (year === yearOf(now) && now !== yearEnd(year) ? shortDate(now) : String(year));

  if (changing.length > 0) {
    const all = [...new Set(changing.flatMap(({ years }) => years.map(({ year }) => year)))].sort();
    const shown = all.slice(-MOST_ROWS);
    block(
      sheet,
      "Cuánto ha subido o bajado cada bien cada año",
      {
        columns: [{ title: "Año", width: 22 }, ...changing.map(({ good }) => right(good.name, 40))],
        rows: shown.map((year) => [
          label(year),
          ...changing.map(({ years }) => {
            const row = years.find((item) => item.year === year);
            if (!row) return "";
            const change = row.end - row.start;
            return row.start > 0
              ? `${number(change, 0, true)} € · ${percent(change / row.start, true)}`
              : `${number(change, 0, true)} €`;
          }),
        ]),
        ...DENSE,
      },
      "Según sus valoraciones",
      mm(12),
    );
    const falling = changing.filter(({ good }) => good.group === "Vehículo" && good.price && good.bought);
    sheet.paragraph(
      [
        "El año de la compra cuenta desde el precio.",
        ...falling.map(({ good }) => {
          const years = daysBetween(good.bought!, good.day) / 365.25;
          return years >= 1
            ? `${good.name} pierde ${euros((good.price! - good.value) / years)} al año de media desde la compra.`
            : "";
        }),
      ]
        .filter(Boolean)
        .join(" "),
    );
    sheet.y -= mm(3);
  }

  if (loans.length > 0) {
    block(
      sheet,
      "El préstamo de cada bien",
      {
        columns: [
          { title: "Bien", width: 40 },
          right("Año", 14),
          right("Al empezar", 26),
          right("Prestado", 24),
          right("Pagado", 24),
          right("Intereses", 22),
          right("Al cierre", 26),
        ],
        rows: loans.map(({ good, year, owed, lent, paid, interest, left }) => [
          good.name,
          label(year),
          euros(owed),
          isNothing(lent) ? "" : euros(lent),
          euros(paid),
          optional(interest, euros),
          euros(left),
        ]),
        ...DENSE,
      },
      "Solo los años con deuda",
      mm(12),
    );
    sheet.paragraph(
      "Lo pagado es lo que bajó la deuda más los intereses. Sin intereses cuando Wealthfolio no calcula el préstamo: entonces cuentan los saldos que se apuntaron.",
    );
    sheet.y -= mm(3);
  }

  drawTotalCost(sheet, priced, costs);
}

function drawTotalCost(sheet: Sheet, priced: GoodsReport["history"], costs: GoodCosts[]): void {
  if (priced.length === 0) return;
  const late: Day[] = [];
  const rows = priced.map(({ good, interest }) => {
    const cost = costs.find((item) => item.good.id === good.id);
    const spent = cost?.since?.spent ?? cost?.spent ?? 0;
    const partial = cost != null && cost.since == null;
    if (partial) late.push(cost.spentFrom);
    const paid = good.price! + spent + (interest ?? 0);
    return [
      good.name,
      optional(good.bought, shortDate),
      euros(good.price!),
      cost ? `${euros(spent)}${partial ? "*" : ""}` : "",
      optional(interest, euros),
      euros(paid),
      euros(good.value),
      euros(good.value - paid, true),
    ];
  });
  block(
    sheet,
    "Lo que ha costado en total frente a lo que vale",
    {
      columns: [
        { title: "Bien", width: 36 },
        right("Comprado", 20),
        right("Precio", 24),
        right("Gastos", 22),
        right("Intereses", 20),
        right("Ha costado", 24),
        right("Vale hoy", 24),
        right("Diferencia", 24),
      ],
      rows,
      ...DENSE,
    },
    "Desde la compra hasta hoy",
    mm(12),
  );
  sheet.paragraph(
    [
      "Los gastos son los de cada bien en los Ajustes, sin los extraordinarios; los intereses, los de sus préstamos cuando Wealthfolio los calcula.",
      late.length > 0
        ? `* Con gastos en Wealthfolio desde el ${shortDate(late.sort()[0])}, no desde la compra.`
        : "",
    ]
      .filter(Boolean)
      .join(" "),
  );
}
