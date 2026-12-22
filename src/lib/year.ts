import type { SpendCategory } from "@wealthfolio/addon-sdk";
import {
  daysBetween,
  localDay,
  monthEnd,
  monthIndex,
  monthsUntil,
  yearBefore,
  yearEnd,
  yearOf,
  yearStart,
  type Day,
} from "./dates";
import { NO_CATEGORY, NO_SUBCATEGORY, splitCategory } from "./filters";
import { mapLimited, readAccounts, readActivities, type ReportsHost } from "./host";
import { readInvestments, type Investments } from "./investments";
import { isCash, sum, type Extraordinary, type Settings } from "./settings";
import {
  isWhole,
  readExpenses,
  readPeriod,
  readReport,
  readSourcesOf,
  total,
  type Expense,
  type Period,
} from "./spending";

export interface YearSummary {
  year: number;
  from: Day;
  to: Day;
  /** Without the extraordinary ones, like everything else here. */
  income: number;
  outflow: number;
  /** The same days of the year before, if the records go back to its beginning. */
  previous?: { income: number; outflow: number };
  /** The years `average` comes from: up to three before this one. None with fewer than two. */
  averageYears: number[];
  extraordinaryIncome: Extraordinary[];
  extraordinaryExpenses: LabelledExpense[];
  /** `saved` is the money that left the accounts in Spending without being spent, less what came back. */
  months: { income: number; outflow: number; saved: number }[];
  categories: CategoryYear[];
  /** With the extraordinary ones: their category is not known here. */
  sources: MonthlyAmounts[];
  /** The largest expenses, one by one. */
  largest: LabelledExpense[];
  /** Who got the most. */
  payees: PayeeYear[];
  /** The expenses that have no payee. */
  withoutPayee: { count: number; amount: number };
  /** Transfers that count as spending because they have neither category nor their other half. */
  unlinked: number[];
  investments: Investments;
}

export interface LabelledExpense extends Expense {
  /** «Alimentación / Supermercado». */
  category: string;
}

export interface PayeeYear {
  name: string;
  count: number;
  amount: number;
}

export interface MonthlyAmounts {
  name: string;
  months: number[];
  total: number;
}

export interface CategoryYear extends MonthlyAmounts {
  previous: number;
  average: number;
  /** Whether it has to be paid in any case, as the user said. */
  fixed: boolean;
  /** Its subcategories, if it has any with spending. */
  parts: (MonthlyAmounts & { previous: number })[];
}

export interface YearTotals {
  year: number;
  income: number;
  outflow: number;
  extraordinaryIncome: number;
  extraordinaryExpenses: number;
  /** Whether the records go back to its beginning. */
  whole: boolean;
  /** By the name of the top category, without the extraordinary ones. */
  categories: Map<string, number>;
  /** Where the income came from, by the name of its source, without the extraordinary ones. */
  sources: Map<string, number>;
}

/** Adds up amounts by name and month. */
class Monthly {
  private readonly rows = new Map<string, number[]>();

  add(name: string, month: number, amount: number): void {
    if (!this.rows.has(name)) this.rows.set(name, new Array<number>(12).fill(0));
    this.rows.get(name)![month] += amount;
  }

  of(name: string): number[] {
    return this.rows.get(name) ?? new Array<number>(12).fill(0);
  }

  /** The ones with something in some month, from most to least. */
  list(): MonthlyAmounts[] {
    return [...this.rows]
      .filter(([, months]) => months.some((amount) => Math.abs(amount) >= 0.005))
      .map(([name, months]) => ({ name, months, total: sum(months) }))
      .sort((a, b) => b.total - a.total);
  }
}

/** The path of each category: «Alimentación / Supermercado». */
export const pathsOf = (categories: SpendCategory[]) => {
  const paths = new Map(categories.map(({ categoryId, path }) => [categoryId, path]));
  return (categoryId: string | undefined) => paths.get(categoryId ?? "") ?? NO_CATEGORY;
};

/** The last day of a year that can be reported: today in the current one. */
export const lastDayOf = (year: number, now: Day): Day =>
  yearEnd(year) < now ? yearEnd(year) : now;

const AVERAGED = 3;
export const LARGEST = 10;

export async function readYear(
  host: ReportsHost,
  settings: Settings,
  year: number,
  now: Day,
): Promise<YearSummary> {
  const accounts = await readAccounts(host);
  const ids = accounts.map(({ id }) => id);
  const range = { from: yearStart(year), to: lastDayOf(year, now) };
  const before: { from: Day; to: Day }[] = [];
  for (let index = 0; index < AVERAGED; index += 1) {
    const { from, to } = before[index - 1] ?? range;
    before.push({ from: yearBefore(from), to: yearBefore(to) });
  }
  const [period, [previous, ...earlier], byMonth, categories, spending] = await Promise.all([
    readPeriod(host, settings, ids, range),
    mapLimited(before, (days) => readPeriod(host, settings, ids, days)),
    // Wealthfolio only gives the sources of the income for the whole period.
    mapLimited(monthsUntil(range.to), (month) => readReport(host, month), 3),
    host.spending.getCategories(),
    readExpenses(host, ids, range),
  ]);
  const investments = await readInvestments(
    host,
    settings,
    accounts,
    range,
    before[0],
    spending,
  );

  const months = Array.from({ length: 12 }, (_, month) => {
    const { saved = 0, fromSavings = 0 } = byMonth[month]?.current ?? {};
    return { income: 0, outflow: 0, saved: saved - fromSavings };
  });
  for (const { day, income, outflow } of period.byDay) {
    months[monthIndex(day)].income += income;
    months[monthIndex(day)].outflow += outflow;
  }

  const names = new Map(categories.map(({ categoryId, name }) => [categoryId, name]));
  const sources = new Monthly();
  byMonth.forEach(({ incomeBreakdown }, month) => {
    for (const { categoryId, amount } of incomeBreakdown) {
      sources.add(names.get(categoryId) ?? NO_CATEGORY, month, amount);
    }
  });

  const comparable = isWhole(previous) ? previous : undefined;
  const averaged = [previous, ...earlier].filter(isWhole);
  const pathOf = pathsOf(categories);
  const label = (expense: Expense): LabelledExpense => ({
    ...expense,
    category:
      expense.parts.length > 1 ? "Varias" : pathOf(expense.parts[0]?.categoryId),
  });
  const apart = new Set(period.extraordinaryExpenses.map(({ id }) => id));
  const usual = spending.expenses.filter(({ id }) => !apart.has(id));
  const nameless = usual.filter(({ payee }) => !payee);

  return {
    year,
    ...range,
    income: period.income,
    outflow: period.outflow,
    previous: comparable && { income: comparable.income, outflow: comparable.outflow },
    averageYears: averaged.length < 2 ? [] : averaged.map(({ from }) => yearOf(from)).sort(),
    extraordinaryIncome: period.extraordinaryIncome,
    extraordinaryExpenses: period.extraordinaryExpenses.map(label),
    months,
    categories: categoriesOf(settings, pathOf, period, comparable, averaged),
    sources: sources.list(),
    largest: [...usual]
      .sort((a, b) => b.amount - a.amount)
      .slice(0, LARGEST)
      .filter(({ amount }) => amount > 0)
      .map(label),
    payees: payeesOf(usual).slice(0, LARGEST),
    withoutPayee: { count: nameless.length, amount: total(nameless) },
    unlinked: usual
      .filter(({ unlinked, parts }) => unlinked && parts.length === 0)
      .map(({ amount }) => amount),
    investments,
  };
}

function categoriesOf(
  settings: Settings,
  pathOf: (categoryId: string) => string,
  period: Period,
  previous: Period | undefined,
  averaged: Period[],
): CategoryYear[] {
  const byPath = ({ byCategory }: Period) => {
    const whole = new Monthly();
    const parts = new Map<string, Monthly>();
    for (const { day, categoryId, amount } of byCategory) {
      const [name, part] = splitCategory(pathOf(categoryId));
      if (!parts.has(name)) parts.set(name, new Monthly());
      whole.add(name, monthIndex(day), amount);
      parts.get(name)!.add(part || NO_SUBCATEGORY, monthIndex(day), amount);
    }
    return { whole, parts };
  };
  const now = byPath(period);
  const last = previous && byPath(previous);
  const all = averaged.map(byPath);
  const names = new Set([...now.parts.keys(), ...[last, ...all].flatMap((each) => [...(each?.parts.keys() ?? [])])]);
  return [...names]
    .map((name) => {
      const months = now.whole.of(name);
      const before = last?.parts.get(name);
      const list = now.parts.get(name)?.list() ?? [];
      const listed = new Set(list.map((part) => part.name));
      // The ones with nothing this year tell what is no longer spent.
      for (const part of before?.list() ?? []) {
        if (!listed.has(part.name)) {
          list.push({ name: part.name, months: new Array<number>(12).fill(0), total: 0 });
        }
      }
      const divided = list.some((part) => part.name !== NO_SUBCATEGORY);
      return {
        name,
        months,
        total: sum(months),
        previous: sum(last?.whole.of(name) ?? []),
        average: all.length ? sum(all.map(({ whole }) => sum(whole.of(name)))) / all.length : 0,
        fixed: settings.fixed.includes(name),
        parts: divided
          ? list.map((part) => ({ ...part, previous: sum(before?.of(part.name) ?? []) }))
          : [],
      };
    })
    .filter(({ total: spent, previous: before, average }) =>
      [spent, before, average].some((amount) => Math.abs(amount) >= 0.005),
    )
    .sort((a, b) => b.total - a.total);
}

export function payeesOf(expenses: Expense[]): PayeeYear[] {
  const rows = new Map<string, PayeeYear>();
  for (const { payee, amount } of expenses) {
    if (!payee) continue;
    const row = rows.get(payee) ?? { name: payee, count: 0, amount: 0 };
    row.count += 1;
    row.amount += amount;
    rows.set(payee, row);
  }
  return [...rows.values()].filter(({ amount }) => amount > 0).sort((a, b) => b.amount - a.amount);
}

/** Income and spending of every year since `firstYear`. */
export async function readYears(
  host: ReportsHost,
  settings: Settings,
  accountIds: string[],
  firstYear: number,
  now: Day,
): Promise<YearTotals[]> {
  const all = await host.spending.getCategories();
  const pathOf = pathsOf(all);
  const names = new Map(all.map(({ categoryId, name }) => [categoryId, name]));
  const nameOf = (categoryId: string | undefined) => names.get(categoryId ?? "") ?? NO_CATEGORY;
  const years = Array.from({ length: yearOf(now) - firstYear + 1 }, (_, index) => firstYear + index);
  const [periods, sourceOf] = await Promise.all([
    mapLimited(
      years,
      (year) =>
        readPeriod(host, settings, accountIds, { from: yearStart(year), to: lastDayOf(year, now) }),
      3,
    ),
    readSourcesOf(host, accountIds, settings.extraordinary),
  ]);
  return periods.map((period, index) => {
    const categories = new Map<string, number>();
    for (const { categoryId, amount } of period.byCategory) {
      const [name] = splitCategory(pathOf(categoryId));
      categories.set(name, (categories.get(name) ?? 0) + amount);
    }
    const sources = new Map<string, number>();
    const add = (name: string, amount: number) =>
      sources.set(name, (sources.get(name) ?? 0) + amount);
    for (const { categoryId, amount } of period.sources) add(nameOf(categoryId), amount);
    for (const { id, amount } of period.extraordinaryIncome) add(nameOf(sourceOf.get(id)), -amount);
    return {
      year: years[index],
      income: period.income,
      outflow: period.outflow,
      extraordinaryIncome: total(period.extraordinaryIncome),
      extraordinaryExpenses: total(period.extraordinaryExpenses),
      whole: isWhole(period),
      categories,
      sources,
    };
  });
}

export interface LargeMovement extends Extraordinary {
  description: string;
  detail: string;
}

const LARGE = 1000;
const MOST = 20;

const largest = (movements: LargeMovement[]): LargeMovement[] =>
  movements
    .filter(({ amount }) => amount >= LARGE)
    .sort((a, b) => b.amount - a.amount)
    .slice(0, MOST);

/**
 * The year's largest incomes and expenses, for the user to say which are
 * extraordinary. Only the incomes Wealthfolio counts that day: a deposit in an
 * account left out of Spending would otherwise be taken away from a total it is not in.
 * A salary is never extraordinary.
 */
export async function readLarge(
  host: ReportsHost,
  year: number,
  now: Day,
): Promise<{ incomes: LargeMovement[]; expenses: LargeMovement[] }> {
  const range = { from: yearStart(year), to: lastDayOf(year, now) };
  const accounts = await readAccounts(host);
  const ids = accounts.map(({ id }) => id);
  const [deposits, { byDay }, { expenses, salaries }, categories] = await Promise.all([
    readActivities(host, accounts.filter(isCash).map(({ id }) => id), range, ["DEPOSIT"]),
    readReport(host, range),
    readExpenses(host, ids, range),
    host.spending.getCategories(),
  ]);
  const incomeOn = new Map(byDay.map(({ date, income }) => [date, income]));
  const pathOf = pathsOf(categories);
  return {
    incomes: largest(
      deposits
        .filter(({ id }) => !salaries.has(id))
        .map((activity) => ({
          id: activity.id,
          day: localDay(activity.date),
          amount: Number(activity.amount ?? 0),
          description: activity.description || activity.comment || "Ingreso",
          detail: activity.accountName,
        }))
        .filter(({ day, amount }) => amount <= (incomeOn.get(day) ?? 0) + 0.005),
    ),
    expenses: largest(
      expenses.map(({ id, day, amount, payee, text, parts }) => ({
        id,
        day,
        amount,
        description: payee || text || "Gasto",
        detail: parts.length > 1 ? "Varias" : pathOf(parts[0]?.categoryId),
      })),
    ),
  };
}

/** What was spent each month in the categories that have to be paid in any case, and in the rest. */
export function fixedByMonth({ categories }: Pick<YearSummary, "categories">): {
  fixed: number;
  variable: number;
}[] {
  return Array.from({ length: 12 }, (_, month) => {
    const of = (fixed: boolean) =>
      sum(categories.filter((category) => category.fixed === fixed).map(({ months }) => months[month]));
    return { fixed: of(true), variable: of(false) };
  });
}

export interface UnusualMonth {
  month: number;
  spent: number;
  /** What it would be in a usual month of the year, for the days it has. */
  usual: number;
  /** The categories that are furthest from their own usual month, in the same direction. */
  causes: { name: string; change: number }[];
}

/** A month is unusual when it is this much above or below the usual one. */
export const UNUSUAL = 0.3;
const MOST_CAUSES = 3;
/** With fewer, there is no usual month to speak of. */
const FEWEST_MONTHS = 4;

/** The share of each month inside the period: the first and the last may have fewer days. */
function monthShares(from: Day, to: Day): number[] {
  const year = yearOf(from);
  return Array.from({ length: 12 }, (_, month) => {
    const first = `${year}-${String(month + 1).padStart(2, "0")}-01`;
    const last = monthEnd(year, month);
    const start = from > first ? from : first;
    const end = to < last ? to : last;
    if (start > end) return 0;
    return (daysBetween(start, end) + 1) / (daysBetween(first, last) + 1);
  });
}

/** The months that are far from the usual one of the year, and the categories behind each. */
export function unusualMonths(
  summary: Pick<YearSummary, "from" | "to" | "categories">,
): { usual: number; months: UnusualMonth[] } {
  const shares = monthShares(summary.from, summary.to);
  const counted = sum(shares);
  const spentIn = (month: number) => sum(summary.categories.map(({ months }) => months[month]));
  const usual = counted > 0 ? sum(shares.map((_, month) => spentIn(month))) / counted : 0;
  if (counted < FEWEST_MONTHS || usual <= 0) return { usual, months: [] };
  const months = shares.flatMap((share, month): UnusualMonth[] => {
    if (share <= 0) return [];
    const spent = spentIn(month);
    const expected = usual * share;
    const ratio = spent / expected - 1;
    if (Math.abs(ratio) < UNUSUAL) return [];
    const direction = Math.sign(ratio);
    const causes = summary.categories
      .map(({ name, months: amounts, total }) => ({
        name,
        change: amounts[month] - (total / counted) * share,
      }))
      .filter(({ change }) => change * direction > 0.5)
      .sort((a, b) => (b.change - a.change) * direction)
      .slice(0, MOST_CAUSES);
    return [{ month, spent, usual: expected, causes }];
  });
  return { usual, months };
}
