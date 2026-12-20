import { longDate, shortDate, daysBetween, yearOf } from "../lib/dates";
import { euros, percent } from "../lib/format";
import type { GoodCosts, GoodsReport } from "../lib/goods";
import { sum } from "../lib/settings";
import { total } from "../lib/spending";
import type { Good } from "../lib/wealth";
import { shadedTable } from "./charts";
import { block, columnTotal, footerFor, list, optional } from "./common";
import { Sheet, type Column } from "./sheet";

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
