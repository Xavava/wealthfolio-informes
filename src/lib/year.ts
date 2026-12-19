import type { SpendingReport } from "@wealthfolio/addon-sdk";
import {
  dayEnd,
  dayStart,
  localDay,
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
import { extraordinaryIn, isCash, sum, type Extraordinary, type Settings } from "./settings";

export interface YearSummary {
  year: number;
  from: Day;
  to: Day;
  /** Without the extraordinary ones, like everything else here. */
  income: number;
  outflow: number;
  previousIncome: number;
  previousOutflow: number;
  extraordinary: Extraordinary[];
  /** `saved` is the money that left the accounts in Spending without being spent, less what came back. */
  months: { income: number; outflow: number; saved: number }[];
  categories: CategoryYear[];
  /** With the extraordinary ones: their category is not known here. */
  sources: MonthlyAmounts[];
  investments: Investments;
}

export interface MonthlyAmounts {
  name: string;
  months: number[];
  total: number;
}

export interface CategoryYear extends MonthlyAmounts {
  previous: number;
  /** Its subcategories, if it has any with spending. */
  parts: MonthlyAmounts[];
}

export interface YearTotals {
  year: number;
  income: number;
  outflow: number;
  extraordinary: number;
}

async function report(host: ReportsHost, from: Day, to: Day): Promise<SpendingReport> {
  const result = await host.spending.getReport({ startDate: dayStart(from), endDate: dayEnd(to) });
  if (result.baseCurrency !== "EUR") {
    throw new Error("Los informes solo admiten euros como moneda principal.");
  }
  return result;
}

const total = (items: { amount: number }[]) => sum(items.map(({ amount }) => amount));

/** Adds up amounts by name and month. */
class Monthly {
  private readonly rows = new Map<string, number[]>();

  add(name: string, month: number, amount: number): void {
    if (!this.rows.has(name)) this.rows.set(name, new Array<number>(12).fill(0));
    this.rows.get(name)![month] += amount;
  }

  /** The ones with something in some month, from most to least. */
  list(): MonthlyAmounts[] {
    return [...this.rows]
      .filter(([, months]) => months.some((amount) => Math.abs(amount) >= 0.005))
      .map(([name, months]) => ({ name, months, total: sum(months) }))
      .sort((a, b) => b.total - a.total);
  }
}

const expenses = (result: SpendingReport) =>
  result.byDayByCategory.filter(({ taxonomyId }) => taxonomyId === "spending_categories");

/** The last day of a year that can be reported: today in the current one. */
export const lastDayOf = (year: number, now: Day): Day =>
  yearEnd(year) < now ? yearEnd(year) : now;

export async function readYear(
  host: ReportsHost,
  settings: Settings,
  year: number,
  now: Day,
): Promise<YearSummary> {
  const [from, to] = [yearStart(year), lastDayOf(year, now)];
  const [previousFrom, previousTo] = [yearBefore(from), yearBefore(to)];
  const [current, previous, byMonth, categories, investments] = await Promise.all([
    report(host, from, to),
    report(host, previousFrom, previousTo),
    // Wealthfolio only gives the sources of the income for the whole period.
    mapLimited(monthsUntil(to), (month) => report(host, month.from, month.to), 3),
    host.spending.getCategories(),
    readInvestments(
      host,
      settings,
      { from, to },
      { from: previousFrom, to: previousTo },
    ),
  ]);
  const extraordinary = extraordinaryIn(settings, from, to);

  const months = Array.from({ length: 12 }, (_, month) => {
    const { saved = 0, fromSavings = 0 } = byMonth[month]?.current ?? {};
    return { income: 0, outflow: 0, saved: saved - fromSavings };
  });
  for (const { date, income, outflow } of current.byDay) {
    months[monthIndex(date)].income += income;
    months[monthIndex(date)].outflow += outflow;
  }
  for (const { day, amount } of extraordinary) months[monthIndex(day)].income -= amount;

  const paths = new Map(categories.map(({ categoryId, path }) => [categoryId, path]));
  const split = (categoryId: string) => splitCategory(paths.get(categoryId) ?? NO_CATEGORY);
  const roots = new Map<string, { whole: Monthly; parts: Monthly; previous: number }>();
  const rootOf = (name: string) => {
    if (!roots.has(name)) {
      roots.set(name, { whole: new Monthly(), parts: new Monthly(), previous: 0 });
    }
    return roots.get(name)!;
  };
  for (const { date, categoryId, amount } of expenses(current)) {
    const [name, part] = split(categoryId);
    const { whole, parts } = rootOf(name);
    whole.add(name, monthIndex(date), amount);
    parts.add(part || NO_SUBCATEGORY, monthIndex(date), amount);
  }
  for (const { categoryId, amount } of expenses(previous)) {
    rootOf(split(categoryId)[0]).previous += amount;
  }

  const names = new Map(categories.map(({ categoryId, name }) => [categoryId, name]));
  const sources = new Monthly();
  byMonth.forEach(({ incomeBreakdown }, month) => {
    for (const { categoryId, amount } of incomeBreakdown) {
      sources.add(names.get(categoryId) ?? NO_CATEGORY, month, amount);
    }
  });

  return {
    year,
    from,
    to,
    income: current.current.income - total(extraordinary),
    outflow: current.current.outflow,
    previousIncome:
      previous.current.income - total(extraordinaryIn(settings, previousFrom, previousTo)),
    previousOutflow: previous.current.outflow,
    extraordinary,
    months,
    categories: [...roots]
      .map(([name, { whole, parts, previous: before }]) => {
        const [row = { name, months: new Array<number>(12).fill(0), total: 0 }] = whole.list();
        const list = parts.list();
        const divided = list.some((part) => part.name !== NO_SUBCATEGORY);
        return { ...row, previous: before, parts: divided ? list : [] };
      })
      .filter((category) => category.total !== 0 || category.previous !== 0)
      .sort((a, b) => b.total - a.total),
    sources: sources.list(),
    investments,
  };
}

/** Income and spending of every year since `firstYear`, leaving out the empty ones. */
export async function readYears(
  host: ReportsHost,
  settings: Settings,
  firstYear: number,
  now: Day,
): Promise<YearTotals[]> {
  const result: YearTotals[] = [];
  for (let year = firstYear; year <= yearOf(now); year += 1) {
    const [from, to] = [yearStart(year), lastDayOf(year, now)];
    const { income, outflow } = (await report(host, from, to)).current;
    if (income === 0 && outflow === 0) continue;
    const extraordinary = total(extraordinaryIn(settings, from, to));
    result.push({ year, income: income - extraordinary, outflow, extraordinary });
  }
  return result;
}

export interface LargeIncome extends Extraordinary {
  description: string;
  accountName: string;
}

const LARGE = 1000;
const MOST = 20;

/**
 * The year's largest incomes, for the user to say which are extraordinary. Only the
 * ones Wealthfolio counts as income that day: a deposit in an account left out of
 * Spending would otherwise be taken away from a total it is not in.
 */
export async function readLargeIncomes(
  host: ReportsHost,
  year: number,
  now: Day,
): Promise<LargeIncome[]> {
  const [from, to] = [yearStart(year), lastDayOf(year, now)];
  const accounts = (await readAccounts(host)).filter(isCash);
  const ids = accounts.map(({ id }) => id);
  const [activities, { byDay }] = await Promise.all([
    readActivities(host, ids, { from, to }, ["DEPOSIT"]),
    report(host, from, to),
  ]);
  const incomeOn = new Map(byDay.map(({ date, income }) => [date, income]));
  return activities
    .map((activity) => ({
      id: activity.id,
      day: localDay(activity.date),
      amount: Number(activity.amount ?? 0),
      description: activity.description || activity.comment || "Ingreso",
      accountName: activity.accountName,
    }))
    .filter(({ day, amount }) => amount >= LARGE && amount <= (incomeOn.get(day) ?? 0) + 0.005)
    .sort((a, b) => b.amount - a.amount)
    .slice(0, MOST);
}
