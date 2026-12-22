import { MONTHS_SHORT, dayAndMonth, longDate, monthEnd, monthName, type Day } from "../lib/dates";
import { NO_SUBCATEGORY } from "../lib/filters";
import { euros, number, percent } from "../lib/format";
import type { Compared, MonthSummary } from "../lib/month";
import { sum } from "../lib/settings";
import { total } from "../lib/spending";
import { INCOME, OUTFLOW, columnChart, signedBars, type SignedRow } from "./charts";
import { block, footerFor, isNothing, list } from "./common";
import { Sheet, mm } from "./sheet";
import { drawLargest, drawPayees, drawSavings, drawTrades, drawYields } from "./year";

/** The current month is compared with the same days of the year before. */
const isPartial = ({ year, month, to }: MonthSummary) => to !== monthEnd(year, month);

/** «Resumen de noviembre de 2026». */
export const monthTitle = (year: number, month: number): string =>
  `Resumen de ${monthName(month)} de ${year}`;

/** «nov. 2025», for the head of a column. */
const columnOf = (year: number, month: number) => `${MONTHS_SHORT[month]}. ${year}`;

export async function monthPdf(summary: MonthSummary, now: Day): Promise<Uint8Array> {
  const { year, month, from, to } = summary;
  const title = monthTitle(year, month);
  const period = `del ${Number(from.slice(8))} al ${longDate(to)}`;
  const sheet = await Sheet.create(title, footerFor(now));

  sheet.startPage(title, `En qué se ha ido el dinero, ${period}`);
  drawFigures(sheet, summary);
  drawChart(sheet, summary);
  drawChanges(sheet, summary);
  drawSavings(sheet, summary, "mes");
  if (summary.investments.yields.length > 0) {
    const before = isPartial(summary) ? `, hasta el ${dayAndMonth(to)}` : "";
    drawYields(sheet, summary.investments, columnOf(year - 1, month), before);
  }

  if (summary.categories.length > 0) {
    sheet.startPage(title, `En qué he gastado, ${period}`);
    drawCategories(sheet, summary);
  }

  sheet.startPage(title, `Mayores gastos, ingresos e inversiones, ${period}`);
  drawLargest(sheet, summary);
  drawPayees(sheet, summary);
  drawSources(sheet, summary);
  drawTrades(sheet, summary.investments);
  return sheet.save();
}

function drawFigures(sheet: Sheet, summary: MonthSummary): void {
  const { year, month, income, outflow, previous, average } = summary;
  const ago = isPartial(summary)
    ? "que hace un año, hasta el mismo día"
    : `que en ${monthName(month)} de ${year - 1}`;
  const compared = (value: number, before?: number) => {
    const change = before ? percent(value / before - 1, true) : "";
    return change && `${change} ${ago}`;
  };
  const rate = (received: number, spent: number) =>
    received > 0 ? percent((received - spent) / received) : "";
  const now = rate(income, outflow);
  const before = previous && rate(previous.income, previous.outflow);
  const apart = {
    income: total(summary.extraordinaryIncome),
    outflow: total(summary.extraordinaryExpenses),
  };
  const note = "Aparte de lo demás";
  sheet.figures([
    {
      label: apart.income ? "Ingresos habituales" : "Ingresos",
      value: euros(income),
      note: compared(income, previous?.income),
    },
    {
      label: apart.outflow ? "Gastos habituales" : "Gastos",
      value: euros(outflow),
      note: compared(outflow, previous?.outflow),
    },
    {
      label: "Ahorro",
      value: euros(income - outflow),
      note: now && (before ? `${now}; hace un año, ${before}` : `${now} de los ingresos`),
    },
    ...(apart.income
      ? [{ label: "Ingresos extraordinarios", value: euros(apart.income), note }]
      : []),
    ...(apart.outflow
      ? [{ label: "Gastos extraordinarios", value: euros(apart.outflow), note }]
      : []),
  ]);
  if (average) {
    const months = `${summary.averageMonths} meses anteriores`;
    const days = isPartial(summary) ? ` El mes va hasta el ${dayAndMonth(summary.to)}; la media es de meses enteros.` : "";
    sheet.paragraph(
      `Un mes normal, con la media de los ${months}: ingresos ${euros(average.income)}, gastos ${euros(average.outflow)} y ahorro ${euros(average.income - average.outflow)}.${days}`,
    );
  }
}

function drawChart(sheet: Sheet, summary: MonthSummary): void {
  const { history, month } = summary;
  if (history.length < 2) return;
  const height = mm(40);
  const apart = [
    summary.extraordinaryIncome.length > 0 ? "ingresos" : "",
    summary.extraordinaryExpenses.length > 0 ? "gastos" : "",
  ].filter(Boolean);
  const without = apart.length > 0 ? `, sin los ${list(apart)} extraordinarios` : "";
  sheet.heading(
    `${capital(monthName(month))} frente a los ${history.length - 1} meses anteriores`,
    height + mm(18),
    `El último es este mes${without}`,
  );
  sheet.legend([
    ["Ingresos", INCOME],
    ["Gastos", OUTFLOW],
  ]);
  columnChart(
    sheet,
    history.map(({ label, income, outflow }) => ({ label, values: [income, outflow] })),
    [INCOME, OUTFLOW],
    { height },
  );
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** How many categories are shown of the ones that went up, and of the ones that went down. */
const MOST_UP = 4;
const MOST_DOWN = 2;
/** A subcategory that changed less than this explains nothing in a month. */
const WORTH = 10;
const NOTE_WIDTH = mm(57);

/** What spending went up or down by, against the average month, or the year before without one. */
function drawChanges(sheet: Sheet, summary: MonthSummary): void {
  const { year, month, categories, outflow, previous, average } = summary;
  const against = average ? "average" : previous ? "previous" : undefined;
  if (!against) return;
  const changed = categories
    .map((category) => ({ category, value: category.total - category[against] }))
    .filter(({ value }) => !isNothing(value))
    .sort((a, b) => b.value - a.value);
  const up = changed.filter(({ value }) => value > 0).slice(0, MOST_UP);
  const down = changed.filter(({ value }) => value < 0).slice(-MOST_DOWN);
  const shown = [...up, ...down];
  if (shown.length === 0) return;

  /** The subcategories behind the change, as many of the first two as fit. */
  const reason = ({ parts }: { parts: Compared[] }, value: number) => {
    const texts = parts
      .map((part) => ({ name: part.name, change: part.total - part[against] }))
      .filter(({ change }) => change * Math.sign(value) > WORTH)
      .sort((a, b) => Math.abs(b.change) - Math.abs(a.change))
      .slice(0, 2)
      .map(({ name, change }) => {
        const label = name === NO_SUBCATEGORY ? "Sin detallar" : name;
        return `${label} ${number(change, 0, true)}`;
      });
    const both = texts.join(" · ");
    return sheet.measure(both, 7.7) <= NOTE_WIDTH ? both : texts[0];
  };
  const rows: SignedRow[] = shown.map(({ category, value }) => ({
    name: category.name,
    value,
    note: reason(category, value),
  }));
  const base = against === "average" ? average!.outflow : previous!.outflow;
  const change = outflow - base;
  const rest = change - sum(shown.map(({ value }) => value));
  if (!isNothing(rest)) rows.push({ name: "Las demás categorías", value: rest });
  signedBars(
    sheet,
    against === "average" ? "Qué ha cambiado frente a un mes normal" : "Qué ha cambiado en los gastos",
    rows,
    {
      name:
        against === "average"
          ? "Gastos, frente a la media"
          : `Gastos, frente a ${columnOf(year - 1, month)}`,
      value: change,
    },
    { up: OUTFLOW, down: INCOME, note: "Al lado, lo que más pesa en cada una" },
  );
}

const DENSE = mm(4.6);
const figure = (title: string, width: number) => ({ title, width, align: "right" as const });

/** Each category with its subcategories, beside the year before and the average month. */
function drawCategories(sheet: Sheet, summary: MonthSummary): void {
  const { year, month, categories, outflow, previous, average, averageMonths } = summary;
  const row = (name: string, item: Compared) => [
    name,
    isNothing(item.total) ? "—" : euros(item.total),
    isNothing(item.total) ? "" : percent(item.total / outflow),
    ...(previous ? [isNothing(item.previous) ? "—" : euros(item.previous)] : []),
    ...(average ? [euros(item.average), euros(item.total - item.average, true)] : []),
  ];
  const rows: string[][] = [];
  const heads = new Set<number>();
  const nested = new Set<number>();
  for (const category of categories) {
    heads.add(rows.length);
    rows.push(row(category.name, category));
    for (const part of category.parts) {
      nested.add(rows.length);
      const name = part.name === NO_SUBCATEGORY ? "Sin detallar" : part.name;
      // The average of a subcategory says little: it stays with the category.
      rows.push(row(name, part).map((cell, index) => (index >= (previous ? 4 : 3) ? "" : cell)));
    }
  }
  const totals: Compared = {
    name: "Total",
    total: outflow,
    previous: previous?.outflow ?? 0,
    average: average?.outflow ?? 0,
  };
  block(
    sheet,
    "Gastos por categoría y subcategoría",
    {
      columns: [
        { title: "Categoría", width: 50 },
        figure(columnOf(year, month), 26),
        figure("Del total", 18),
        ...(previous ? [figure(columnOf(year - 1, month), 26)] : []),
        ...(average ? [figure(`Media ${averageMonths} meses`, 28), figure("Frente a la media", 30)] : []),
      ],
      rows,
      heads,
      nested,
      total: row("Total", totals),
      rowHeight: DENSE,
    },
    summary.extraordinaryExpenses.length > 0 ? "Sin los gastos extraordinarios" : undefined,
  );
}

/** Where the money came from, beside the year before and the average month. */
function drawSources(sheet: Sheet, summary: MonthSummary): void {
  const { year, month, sources, previous, average, averageMonths } = summary;
  if (sources.length === 0) return;
  const dash = (value: number) => (isNothing(value) ? "—" : euros(value));
  const add = (key: "total" | "previous" | "average") => sum(sources.map((row) => row[key]));
  const row = (name: string, now: number, before: number, usual: number) => [
    name,
    dash(now),
    ...(previous ? [dash(before)] : []),
    ...(average ? [dash(usual)] : []),
  ];
  block(
    sheet,
    "De dónde ha venido el dinero",
    {
      columns: [
        { title: "Ingresos", width: 70 },
        figure(columnOf(year, month), 30),
        ...(previous ? [figure(columnOf(year - 1, month), 30)] : []),
        ...(average ? [figure(`Media ${averageMonths} meses`, 30)] : []),
      ],
      rows: sources.map(({ name, total: now, previous: before, average: usual }) =>
        row(name, now, before, usual),
      ),
      total: row("Total", add("total"), add("previous"), add("average")),
      rowHeight: DENSE,
    },
    summary.extraordinaryIncome.length > 0 ? "Con los ingresos extraordinarios" : undefined,
  );
}
