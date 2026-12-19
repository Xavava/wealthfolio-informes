import type { SpendCategory, SpendingReport } from "@wealthfolio/addon-sdk";
import {
  dayEnd,
  dayStart,
  localDay,
  monthIndex,
  yearBefore,
  yearEnd,
  yearOf,
  yearStart,
  type Day,
} from "./dates";
import { NO_CATEGORY } from "./filters";
import { readAccounts, readActivities, type ReportsHost } from "./host";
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
  months: { income: number; outflow: number }[];
  categories: { name: string; months: number[]; total: number; previous: number }[];
  /** With the extraordinary ones: their category is not known here. */
  sources: { name: string; amount: number }[];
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

/** The top category of each one: «Alimentación» for «Alimentación / Supermercado». */
const rootNames = (categories: SpendCategory[]) =>
  new Map(categories.map(({ categoryId, path }) => [categoryId, path.split(" / ")[0]]));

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
  const [current, previous, categories] = await Promise.all([
    report(host, from, to),
    report(host, previousFrom, previousTo),
    host.spending.getCategories(),
  ]);
  const extraordinary = extraordinaryIn(settings, from, to);

  const months = Array.from({ length: 12 }, () => ({ income: 0, outflow: 0 }));
  for (const { date, income, outflow } of current.byDay) {
    months[monthIndex(date)].income += income;
    months[monthIndex(date)].outflow += outflow;
  }
  for (const { day, amount } of extraordinary) months[monthIndex(day)].income -= amount;

  const roots = rootNames(categories);
  const rows = new Map<string, { months: number[]; previous: number }>();
  const row = (categoryId: string) => {
    const name = roots.get(categoryId) ?? NO_CATEGORY;
    if (!rows.has(name)) rows.set(name, { months: new Array<number>(12).fill(0), previous: 0 });
    return rows.get(name)!;
  };
  for (const { date, categoryId, amount } of expenses(current)) {
    row(categoryId).months[monthIndex(date)] += amount;
  }
  for (const { categoryId, amount } of expenses(previous)) row(categoryId).previous += amount;

  const names = new Map(categories.map(({ categoryId, name }) => [categoryId, name]));
  const sources = new Map<string, number>();
  for (const { categoryId, amount } of current.incomeBreakdown) {
    const name = names.get(categoryId) ?? NO_CATEGORY;
    sources.set(name, (sources.get(name) ?? 0) + amount);
  }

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
    categories: [...rows]
      .map(([name, values]) => ({ name, ...values, total: sum(values.months) }))
      .filter((category) => category.total !== 0 || category.previous !== 0)
      .sort((a, b) => b.total - a.total),
    sources: [...sources]
      .map(([name, amount]) => ({ name, amount }))
      .sort((a, b) => b.amount - a.amount),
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
