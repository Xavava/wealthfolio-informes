import {
  MONTHS_SHORT,
  dayAndMonth,
  longDate,
  monthIndex,
  monthName,
  shortDate,
  type Day,
} from "../lib/dates";
import { cents, euros, maskNumbers, number, percent, quantity } from "../lib/format";
import type { Flow, Investments, Trade, Yield } from "../lib/investments";
import { sum } from "../lib/settings";
import { total } from "../lib/spending";
import { splitText } from "../lib/statement";
import {
  UNUSUAL,
  fixedByMonth,
  unusualMonths,
  type CategoryYear,
  type LabelledExpense,
  type MonthlyAmounts,
  type YearSummary,
} from "../lib/year";
import { NO_SUBCATEGORY } from "../lib/filters";
import { INCOME, OUTFLOW, columnChart, signedBars, type SignedRow } from "./charts";
import { block, days, footerFor, isNothing, list } from "./common";
import { LEFT, Sheet, mm, type Table } from "./sheet";

/** The figures of the year before are up to the same day while this one is not over. */
const isPartial = ({ year, to }: YearSummary) => to !== `${year}-12-31`;

export async function yearPdf(summary: YearSummary, now: Day): Promise<Uint8Array> {
  const { year, from, to, categories } = summary;
  const title = `Resumen anual ${year}`;
  const period = `del ${dayAndMonth(from)} al ${longDate(to)}`;
  const sheet = await Sheet.create(title, footerFor(now));

  sheet.startPage(title, `En qué se ha ido el dinero, ${period}`);
  drawFigures(sheet, summary);
  drawChart(sheet, summary);
  drawChanges(sheet, summary);
  drawSavings(sheet, { ...summary, saved: sum(summary.months.map(({ saved }) => saved)) }, "año");
  if (summary.investments.yields.length > 0) {
    const before = isPartial(summary) ? ` · ${year - 1}, hasta la misma fecha` : "";
    drawYields(sheet, summary.investments, String(year - 1), before);
  }

  if (categories.length > 0) {
    sheet.startPage(title, `En qué he gastado, ${period}`);
    drawCategories(sheet, summary);
    drawLargest(sheet, summary);
    drawPayees(sheet, summary);
    drawUsual(sheet, summary, title, period);
  }

  sheet.startPage(title, "Detalle por meses, en euros", true);
  drawMonths(sheet, summary);
  drawTrades(sheet, summary.investments);
  return sheet.save();
}

function drawFigures(sheet: Sheet, summary: YearSummary): void {
  const { year, income, outflow, previous } = summary;
  const ago = isPartial(summary) ? "hace un año" : `en ${year - 1}`;
  const compared = (value: number, before?: number) => {
    const change = before ? percent(value / before - 1, true) : "";
    return change && `${change} que ${ago}`;
  };
  const rate = (received: number, spent: number) =>
    received > 0 ? percent((received - spent) / received) : "";
  const now = rate(income, outflow);
  const before = previous && rate(previous.income, previous.outflow);
  const apart = { income: total(summary.extraordinaryIncome), outflow: total(summary.extraordinaryExpenses) };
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
      note: now && (before ? `${now}; antes, ${before}` : `${now} de los ingresos`),
    },
    ...(apart.income
      ? [{ label: "Ingresos extraordinarios", value: euros(apart.income), note }]
      : []),
    ...(apart.outflow
      ? [{ label: "Gastos extraordinarios", value: euros(apart.outflow), note }]
      : []),
  ]);
}

function drawChart(sheet: Sheet, { months, ...summary }: YearSummary): void {
  const height = mm(40);
  const apart = [
    summary.extraordinaryIncome.length > 0 ? "ingresos" : "",
    summary.extraordinaryExpenses.length > 0 ? "gastos" : "",
  ].filter(Boolean);
  const note = apart.length > 0 ? `Sin los ${list(apart)} extraordinarios` : undefined;
  sheet.heading("Ingresos y gastos por mes", height + mm(18), note);
  sheet.legend([
    ["Ingresos", INCOME],
    ["Gastos", OUTFLOW],
  ]);
  columnChart(
    sheet,
    months.map(({ income, outflow }, index) => ({
      label: MONTHS_SHORT[index],
      values: [income, outflow],
    })),
    [INCOME, OUTFLOW],
    { height },
  );
}

/** How many categories are shown of the ones that went up, and of the ones that went down. */
const MOST_UP = 4;
const MOST_DOWN = 2;
/** A subcategory that changed less than this explains nothing. */
const WORTH = 50;
const NOTE_WIDTH = mm(57);

function drawChanges(sheet: Sheet, summary: YearSummary): void {
  const { year, categories, outflow, previous } = summary;
  if (!previous) return;
  const changed = categories
    .map((category) => ({ category, value: category.total - category.previous }))
    .filter(({ value }) => !isNothing(value))
    .sort((a, b) => b.value - a.value);
  const up = changed.filter(({ value }) => value > 0).slice(0, MOST_UP);
  const down = changed.filter(({ value }) => value < 0).slice(-MOST_DOWN);
  const shown = [...up, ...down];
  if (shown.length === 0) return;

  /** The subcategories behind the change, as many of the first two as fit. */
  const reason = ({ parts }: CategoryYear, value: number) => {
    const texts = parts
      .map((part) => ({ name: part.name, change: part.total - part.previous }))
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
  const change = outflow - previous.outflow;
  const rest = change - sum(shown.map(({ value }) => value));
  if (!isNothing(rest)) rows.push({ name: "Las demás categorías", value: rest });
  signedBars(
    sheet,
    "Qué ha cambiado en los gastos",
    rows,
    {
      name: isPartial(summary) ? "Gastos, frente a hace un año" : `Gastos, frente a ${year - 1}`,
      value: change,
    },
    { up: OUTFLOW, down: INCOME, note: "Al lado, lo que más pesa en cada una" },
  );
}

/** Fixed and variable spending month by month, against the average and the unusual months. */
function drawUsual(sheet: Sheet, summary: YearSummary, title: string, period: string): void {
  const months = fixedByMonth(summary);
  const someFixed = months.some(({ fixed }) => fixed > 0.005);
  const averaged = summary.averageYears.length > 0;
  const unusual = unusualMonths(summary);
  if (!someFixed && !averaged && unusual.months.length === 0) return;
  sheet.startPage(title, `Mes a mes y frente a otros años, ${period}`);
  if (someFixed) drawFixedMonths(sheet, months);
  if (averaged) drawAgainstAverage(sheet, summary);
  if (unusual.months.length > 0) drawUnusual(sheet, summary, unusual);
}

function drawFixedMonths(sheet: Sheet, months: { fixed: number; variable: number }[]): void {
  const height = mm(36);
  const fixed = sum(months.map((month) => month.fixed));
  const variable = sum(months.map((month) => month.variable));
  sheet.heading("Fijos y variables mes a mes", height + mm(24), "Encima, la parte fija");
  sheet.legend([
    ["Fijos", INCOME],
    ["Variables", OUTFLOW],
  ]);
  columnChart(
    sheet,
    months.map((month, index) => {
      const spent = month.fixed + month.variable;
      return {
        label: MONTHS_SHORT[index],
        values: [month.fixed, month.variable],
        caption: spent > 0.005 ? percent(month.fixed / spent) : undefined,
      };
    }),
    [INCOME, OUTFLOW],
    { height, stacked: true },
  );
  const spent = fixed + variable;
  sheet.paragraph(
    `En total, ${euros(fixed)} fijos (${percent(fixed / spent)}) y ${euros(variable)} variables.`,
  );
  sheet.y -= mm(3);
}

const MOST_AGAINST = 5;

function drawAgainstAverage(sheet: Sheet, summary: YearSummary): void {
  const { categories, outflow, averageYears } = summary;
  const changed = categories
    .map((category) => ({ category, value: category.total - category.average }))
    .filter(({ value }) => Math.abs(value) >= WORTH)
    .sort((a, b) => b.value - a.value);
  const up = changed.filter(({ value }) => value > 0).slice(0, MOST_AGAINST);
  const down = changed.filter(({ value }) => value < 0).slice(-MOST_AGAINST);
  const shown = [...up, ...down];
  if (shown.length === 0) return;
  const rows: SignedRow[] = shown.map(({ category, value }) => ({
    name: category.name,
    value,
    note: `${number(category.total, 0)} € frente a ${number(category.average, 0)} €`,
  }));
  const average = sum(categories.map((category) => category.average));
  const change = outflow - average;
  const rest = change - sum(shown.map(({ value }) => value));
  if (!isNothing(rest)) rows.push({ name: "Las demás categorías", value: rest });
  const years = `${averageYears[0]} a ${averageYears.at(-1)}`;
  signedBars(
    sheet,
    "Qué ha subido y qué ha bajado frente a la media",
    rows,
    { name: `Gastos, frente a la media de ${years}`, value: change },
    {
      up: OUTFLOW,
      down: INCOME,
      note: isPartial(summary) ? `Media de ${years}, hasta el mismo día` : `Media de ${years}`,
    },
  );
}

function drawUnusual(
  sheet: Sheet,
  summary: YearSummary,
  { usual, months }: ReturnType<typeof unusualMonths>,
): void {
  const lastMonth = monthIndex(summary.to);
  const partial = (month: number) =>
    (month === lastMonth && isPartial(summary)) || (month === monthIndex(summary.from) && !summary.from.endsWith("-01-01"));
  const name = (month: number) => {
    const text = monthName(month);
    return text.charAt(0).toUpperCase() + text.slice(1);
  };
  block(
    sheet,
    "Los meses que se salen de lo normal",
    {
      columns: [
        { title: "Mes", width: 28 },
        { title: "Gastado", width: 24, align: "right" },
        { title: "Frente a lo normal", width: 30, align: "right" },
        { title: "", width: 4 },
        { title: "Qué lo explica", width: 94 },
      ],
      rows: months.map(({ month, spent, usual: expected, causes }) => [
        `${name(month)}${partial(month) ? "*" : ""}`,
        euros(spent),
        percent(spent / expected - 1, true),
        "",
        causes.map((cause) => `${cause.name} ${number(cause.change, 0, true)}`).join(" · "),
      ]),
      size: 8,
    },
    `Un mes normal: ${euros(usual)}`,
    mm(12),
  );
  const some = months.some(({ month }) => partial(month));
  sheet.paragraph(
    [
      `Los que se alejan más de un ${number(UNUSUAL * 100, 0)} % del gasto medio de un mes del año.`,
      "Qué lo explica: las categorías que más se apartan de lo que suelen gastar en un mes.",
      some ? "* Un mes con menos días se compara con la parte que le toca." : "",
    ]
      .filter(Boolean)
      .join(" "),
  );
  sheet.y -= mm(3);
}

const PLACES = {
  Acciones: "acciones",
  Letras: "Letras del Tesoro",
  Previsión: "previsión",
  Cuentas: "otras cuentas",
};

type Spent = Pick<
  YearSummary,
  "income" | "outflow" | "extraordinaryIncome" | "extraordinaryExpenses" | "investments"
>;

/** Where the money that was not spent has gone, down to what is left in the accounts. */
export function drawSavings(sheet: Sheet, summary: Spent & { saved: number }, what: string): void {
  const { income, outflow, saved: counted, investments } = summary;
  const { flows } = investments;
  const place = ({ group, name }: Flow) => (group ? PLACES[group] : name);
  // What Wealthfolio counts as saved and is not in any of the transfers.
  const other = sum(flows.map(({ amount }) => amount)) - counted;
  const rows: [string, number][] = [
    ["Ingresos extraordinarios", total(summary.extraordinaryIncome)],
    ["Gastos extraordinarios", -total(summary.extraordinaryExpenses)],
    ...[...flows]
      .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))
      .map((flow): [string, number] => [
        flow.amount > 0
          ? `A ${place(flow)}: lo llevado menos lo que ha vuelto`
          : `De ${place(flow)}: lo que ha vuelto menos lo llevado`,
        -flow.amount,
      ]),
    ["Otros traspasos", other],
  ];
  const used = rows.filter(([, amount]) => !isNothing(amount));
  if (used.length === 0) return;
  const saved = income - outflow;
  const left = saved + sum(used.map(([, amount]) => amount));
  block(sheet, "Adónde ha ido el ahorro", {
    columns: [
      { title: "", width: 130 },
      { title: "Importe", width: 46, align: "right" },
    ],
    rows: [
      [`Ahorro del ${what}`, euros(saved, true)],
      ...used.map(([name, amount]) => [name, euros(amount, true)]),
    ],
    total: [left < 0 ? "Lo que han bajado tus cuentas" : "Lo que han subido tus cuentas", euros(left, true)],
    rowHeight: mm(4.9),
  });
}

const DENSE = mm(4.6);

/** The categories by whether they have to be paid in any case, compared with other years. */
function drawCategories(sheet: Sheet, summary: YearSummary): void {
  const { year, categories, outflow, previous, averageYears } = summary;
  const averaged = averageYears.length > 0;
  const figure = (title: string, width: number) => ({ title, width, align: "right" as const });
  const row = (name: string, items: { total: number; previous: number; average: number }[]) => {
    const add = (key: "total" | "previous" | "average") => sum(items.map((item) => item[key]));
    const [spent, before, average] = [add("total"), add("previous"), add("average")];
    return [
      name,
      euros(spent),
      percent(spent / outflow),
      ...(previous ? [euros(before)] : []),
      ...(averaged ? [euros(average), euros(spent - average, true)] : []),
    ];
  };
  const rows: string[][] = [];
  const heads = new Set<number>();
  const nested = new Set<number>();
  for (const [name, fixed] of [["Gastos fijos", true], ["Gastos variables", false]] as const) {
    const group = categories.filter((category) => category.fixed === fixed);
    if (group.length === 0) continue;
    heads.add(rows.length);
    rows.push(row(name, group));
    for (const category of group) {
      nested.add(rows.length);
      rows.push(row(category.name, [category]));
    }
  }
  const until = `${isPartial(summary) ? `Todos los años, hasta el ${shortDate(summary.to).slice(0, 5)}. ` : ""}`;
  block(
    sheet,
    "Gastos fijos y variables",
    {
      columns: [
        { title: "Categoría", width: 46 },
        figure(String(year), 28),
        figure("Del total", 20),
        ...(previous ? [figure(String(year - 1), 28)] : []),
        ...(averaged
          ? [
              figure(`Media ${averageYears[0]}–${averageYears.at(-1)}`, 30),
              figure("Frente a la media", 30),
            ]
          : []),
      ],
      rows,
      heads,
      nested,
      total: row("Total", categories),
      rowHeight: DENSE,
    },
    `${until}Cuáles son fijos se elige en los Ajustes`,
  );
}

export function expensesTable(expenses: LabelledExpense[]): Table {
  return {
    columns: [
      { title: "Fecha", width: 24 },
      { title: "A quién", width: 60 },
      { title: "Categoría", width: 64 },
      { title: "Importe", width: 30, align: "right" },
    ],
    rows: expenses.map(({ day, payee, text, category, amount }) => [
      shortDate(day),
      payee || splitText(maskNumbers(text))[0],
      category,
      euros(amount),
    ]),
    rowHeight: DENSE,
  };
}

type Largest = Pick<YearSummary, "largest" | "extraordinaryExpenses" | "outflow">;

export function drawLargest(sheet: Sheet, summary: Largest): void {
  const { largest, extraordinaryExpenses, outflow } = summary;
  if (extraordinaryExpenses.length > 0) {
    block(
      sheet,
      "Gastos extraordinarios",
      expensesTable(extraordinaryExpenses),
      "No están en lo demás",
    );
  }
  if (largest.length === 0) return;
  block(
    sheet,
    largest.length === 1 ? "El gasto mayor" : `Los ${largest.length} gastos mayores`,
    expensesTable(largest),
    `Suman el ${percent(total(largest) / outflow)} del gasto`,
  );
}

type Payees = Pick<YearSummary, "payees" | "withoutPayee" | "outflow" | "unlinked">;

export function drawPayees(sheet: Sheet, summary: Payees): void {
  const { payees, withoutPayee, outflow, unlinked } = summary;
  if (payees.length > 0) {
    const others = outflow - total(payees) - withoutPayee.amount;
    const row = (name: string, count: string, amount: number) => [
      name,
      count,
      euros(amount),
      percent(amount / outflow),
    ];
    block(sheet, "Dónde he gastado más", {
      columns: [
        { title: "Beneficiario", width: 84 },
        { title: "Movimientos", width: 30, align: "right" },
        { title: "Importe", width: 34, align: "right" },
        { title: "Del total", width: 24, align: "right" },
      ],
      rows: [
        ...payees.map(({ name, count, amount }) => row(name, String(count), amount)),
        ...(isNothing(others) ? [] : [row("Los demás", "", others)]),
        ...(withoutPayee.count > 0
          ? [row("Sin beneficiario", String(withoutPayee.count), withoutPayee.amount)]
          : []),
      ],
      total: ["Total", "", euros(outflow), ""],
      rowHeight: DENSE,
    });
  }
  if (unlinked.length > 0) {
    const what =
      unlinked.length === 1
        ? `un traspaso de ${euros(unlinked[0])} que cuenta como gasto hasta que se vincule`
        : `${unlinked.length} traspasos (${list(unlinked.map((amount) => euros(amount)))}) que cuentan como gasto hasta que se vinculen`;
    sheet.paragraph(`Sin categoría: hay ${what} con la otra cuenta.`);
  }
}

/**
 * What the investments have paid: Wealthfolio leaves it out of the income.
 * `earlier` names the column of the period before; `before` adds to the note.
 */
export function drawYields(
  sheet: Sheet,
  investments: Investments,
  earlier: string,
  before: string,
): void {
  const { yields, soldShares } = investments;
  const figure = { width: 20, align: "right" as const };
  const add = (value: (row: Yield) => number) => euros(sum(yields.map(value)));
  const ifAny = (value: number) => (value ? euros(value) : "");
  block(
    sheet,
    "Lo que han dado las inversiones",
    {
      columns: [
        { title: "", width: 60 },
        { title: "", width: 18 },
        { title: "Bruto", ...figure },
        { title: "Comisiones", ...figure },
        { title: "Impuestos", ...figure },
        { title: "Neto", ...figure },
        { title: earlier, ...figure },
      ],
      rows: yields.map(({ name, kind, gross, fee, tax, net, previous }) => [
        name,
        kind,
        ifAny(gross),
        ifAny(fee),
        ifAny(tax),
        euros(net),
        euros(previous),
      ]),
      total: [
        "Total",
        "",
        add((row) => row.gross),
        add((row) => row.fee),
        add((row) => row.tax),
        add((row) => row.net),
        add((row) => row.previous),
      ],
      rowHeight: mm(4.7),
    },
    `No está en los ingresos ni en el ahorro${before}`,
  );
  if (soldShares) sheet.paragraph("No incluye lo ganado o perdido al vender acciones.");
}

/** A name, the twelve months and the total. */
function monthlyTable(
  first: string,
  rows: string[][],
  total: string[],
  rest: Partial<Table> = {},
): Table {
  return {
    columns: [
      { title: first, width: 48 },
      ...MONTHS_SHORT.map((month) => ({ title: month, width: 16.4, align: "right" as const })),
      { title: "Total", width: 20, align: "right" },
    ],
    rows,
    total,
    size: 7.6,
    rowHeight: mm(4.4),
    ...rest,
  };
}

function drawMonths(sheet: Sheet, summary: YearSummary): void {
  const { months, income, outflow, to, investments } = summary;
  const monthlyRow = ({ name, months: amounts, total }: MonthlyAmounts) => [
    name,
    ...amounts.map(cents),
    cents(total),
  ];
  const outflows = months.map((month) => month.outflow);

  const rows: string[][] = [];
  const heads = new Set<number>();
  const nested = new Set<number>();
  for (const category of summary.categories) {
    if (category.months.every((amount) => cents(amount) === cents(0))) continue;
    heads.add(rows.length);
    rows.push(monthlyRow(category));
    for (const part of category.parts) {
      // It may be here only for what was spent in it the year before.
      if (part.months.every((amount) => cents(amount) === cents(0))) continue;
      nested.add(rows.length);
      rows.push(monthlyRow(part));
    }
  }
  const spent = monthlyTable(
    "Categoría",
    rows,
    ["Total", ...outflows.map(cents), cents(outflow)],
    { heads, nested },
  );
  // It takes more than one page: it only needs room to start.
  const without = summary.extraordinaryExpenses.length > 0;
  sheet.heading(
    "Gastos por categoría y subcategoría",
    mm(20),
    without ? "Sin los gastos extraordinarios" : undefined,
  );
  sheet.table(spent);

  const byMonth = (items: { day: Day; amount: number }[]) => {
    const amounts = new Array<number>(12).fill(0);
    for (const { day, amount } of items) amounts[monthIndex(day)] += amount;
    return amounts;
  };
  const extraordinary = byMonth(summary.extraordinaryIncome);
  const set = summary.extraordinaryIncome.length > 0;
  if (summary.sources.length > 0) {
    const all = months.map((month, index) => month.income + extraordinary[index]);
    block(
      sheet,
      "De dónde ha venido el dinero",
      monthlyTable("Ingresos", summary.sources.map(monthlyRow), [
        "Total",
        ...all.map(cents),
        cents(sum(all)),
      ]),
      set
        ? `Con los ingresos extraordinarios: ${days(summary.extraordinaryIncome.map(({ day }) => day))}`
        : undefined,
    );
  }

  const reached = monthIndex(to);
  const row = (name: string, amounts: number[]) => [
    name,
    ...amounts.map((amount, index) => (index > reached ? "" : cents(amount))),
    cents(sum(amounts)),
  ];
  const saved = months.map((month) => month.income - month.outflow);
  const incomes = row(set ? "Ingresos habituales" : "Ingresos", months.map((month) => month.income));
  const expenses = row("Gastos", outflows);
  const { put, back } = investments;
  // What Wealthfolio counts as saved and did not go to the investments, such as a shared account.
  const elsewhere = months.map((month, index) => put[index] - back[index] - month.saved);
  const moves: [string, number[]][] = [
    ["Ingresos extraordinarios", extraordinary],
    ["Gastos extraordinarios", byMonth(summary.extraordinaryExpenses).map((amount) => -amount)],
    ["Llevado a inversiones", put.map((amount) => -amount)],
    ["Vuelto de inversiones", back],
    ["Traspasos con otras cuentas", elsewhere],
  ];
  const used = moves.filter(([, amounts]) => amounts.some((amount) => Math.abs(amount) >= 0.005));
  const left = months.map((_, index) =>
    sum([saved[index], ...used.map(([, amounts]) => amounts[index])]),
  );
  block(
    sheet,
    "Ahorro de cada mes",
    used.length === 0
      ? monthlyTable("", [incomes, expenses], row("Ahorro", saved))
      : monthlyTable(
          "",
          [incomes, expenses, row("Ahorro", saved), ...used.map((move) => row(...move))],
          row("Queda en las cuentas", left),
          { heads: new Set([2]) },
        ),
  );
}

export function drawTrades(sheet: Sheet, { trades }: Investments): void {
  if (trades.length === 0) return;
  const figure = { width: 30, align: "right" as const };
  const ifAny = (value: number, format: (value: number) => string) => (value ? format(value) : "");
  const add = (value: (trade: Trade) => number) => ifAny(sum(trades.map(value)), euros);
  block(sheet, "Compras y ventas de inversiones", {
    columns: [
      { title: "Valor", width: 58 },
      { title: "Títulos comprados", ...figure },
      { title: "Compras", ...figure },
      { title: "Títulos vendidos", ...figure },
      { title: "Ventas", ...figure },
    ],
    rows: trades.map(({ name, unitsBought, bought, unitsSold, sold }) => [
      name,
      ifAny(unitsBought, quantity),
      ifAny(bought, euros),
      ifAny(unitsSold, quantity),
      ifAny(sold, euros),
    ]),
    total: ["Total", "", add(({ bought }) => bought), "", add(({ sold }) => sold)],
    width: mm(178),
  });
}
