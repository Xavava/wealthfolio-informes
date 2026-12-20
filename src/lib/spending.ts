import type { SpendCategory, SpendingReport } from "@wealthfolio/addon-sdk";
import { dayEnd, dayStart, localDay, monthIndex, type Day } from "./dates";
import { mapLimited, readDetails, type ReportsHost } from "./host";
import { extraordinaryIn, sum, type Extraordinary, type Settings } from "./settings";

const SPENDING = "spending_categories";
/** Wealthfolio's own category for the salary: it stays the same when it is renamed. */
const SALARY = "cat_income_salary";

/** A movement Wealthfolio counts as spending. A refund has a negative amount. */
export interface Expense {
  id: string;
  accountId: string;
  type: string;
  day: Day;
  amount: number;
  /** Empty when Wealthfolio has none. */
  payee: string;
  text: string;
  /** One for each category it is shared out among, or none without a category. */
  parts: { categoryId: string; amount: number }[];
  /** A transfer that does not have its other half yet. */
  unlinked: boolean;
}

interface Range {
  from: Day;
  to: Day;
}

/** The movements of the accounts in Spending, and which of them are expenses or salaries. */
export async function readExpenses(
  host: ReportsHost,
  accountIds: string[],
  range: Range,
): Promise<{
  expenses: Expense[];
  salaries: Set<string>;
  ids: Set<string>;
  accounts: Set<string>;
}> {
  const items = [...(await readDetails(host, accountIds, range)).values()];
  const expenses = items.flatMap((item): Expense[] => {
    const amount = item.visibleSpendingAmount ?? 0;
    if (Math.abs(amount) < 0.005) return [];
    const splits = item.splits.filter(({ taxonomyId }) => taxonomyId === SPENDING);
    const [assigned] = item.assignments.filter(({ taxonomyId }) => taxonomyId === SPENDING);
    const sign = Math.sign(amount);
    return [
      {
        id: item.id,
        accountId: item.accountId,
        type: item.activityTypeOverride || item.activityType,
        day: localDay(item.activityDate),
        amount,
        payee: item.payee?.name ?? "",
        text: item.description || item.notes || "",
        parts: splits.length
          ? splits.map((part) => ({
              categoryId: part.categoryId,
              amount: sign * Math.abs(Number(part.amount)),
            }))
          : assigned
            ? [{ categoryId: assigned.categoryId, amount }]
            : [],
        unlinked: item.transferLinkStatus === "unlinked",
      },
    ];
  });
  return {
    expenses,
    salaries: new Set(
      items
        .filter(({ assignments, splits }) =>
          [...assignments, ...splits].some(({ categoryId }) => categoryId === SALARY),
        )
        .map(({ id }) => id),
    ),
    ids: new Set(items.map(({ id }) => id)),
    accounts: new Set(items.map(({ accountId }) => accountId)),
  };
}

/**
 * The expenses the user set apart in those days, as they are now in Wealthfolio:
 * their category may have changed since. One that is gone is not in its report either.
 */
async function readSetApart(
  host: ReportsHost,
  accountIds: string[],
  marked: Extraordinary[],
): Promise<Expense[]> {
  const days = [...new Set(marked.map(({ day }) => day))];
  const read = await mapLimited(days, (day) =>
    readExpenses(host, accountIds, { from: day, to: day }),
  );
  const ids = new Set(marked.map(({ id }) => id));
  return read.flatMap(({ expenses }) => expenses).filter(({ id }) => ids.has(id));
}

/** What Wealthfolio's report says of some days, with the extraordinary set apart. */
export interface Period {
  from: Day;
  to: Day;
  income: number;
  outflow: number;
  extraordinaryIncome: Extraordinary[];
  extraordinaryExpenses: Expense[];
  byDay: { day: Day; income: number; outflow: number }[];
  /** An unknown category is none. */
  byCategory: { day: Day; categoryId: string; amount: number }[];
}

export async function readReport(
  host: ReportsHost,
  { from, to }: Range,
): Promise<SpendingReport> {
  const result = await host.spending.getReport({ startDate: dayStart(from), endDate: dayEnd(to) });
  if (result.baseCurrency !== "EUR") {
    throw new Error("Los informes solo admiten euros como moneda principal.");
  }
  return result;
}

export async function readPeriod(
  host: ReportsHost,
  settings: Settings,
  accountIds: string[],
  range: Range,
): Promise<Period> {
  const { from, to } = range;
  const incomes = extraordinaryIn(settings.extraordinary, from, to);
  const [report, expenses] = await Promise.all([
    readReport(host, range),
    readSetApart(host, accountIds, extraordinaryIn(settings.extraordinaryExpenses, from, to)),
  ]);
  return {
    from,
    to,
    income: report.current.income - total(incomes),
    outflow: report.current.outflow - total(expenses),
    extraordinaryIncome: incomes,
    extraordinaryExpenses: expenses,
    byDay: [
      ...report.byDay.map(({ date, income, outflow }) => ({ day: date, income, outflow })),
      ...incomes.map(({ day, amount }) => ({ day, income: -amount, outflow: 0 })),
      ...expenses.map(({ day, amount }) => ({ day, income: 0, outflow: -amount })),
    ],
    byCategory: [
      ...report.byDayByCategory
        .filter(({ taxonomyId }) => taxonomyId === SPENDING)
        .map(({ date, categoryId, amount }) => ({ day: date, categoryId, amount })),
      ...expenses.flatMap(({ day, amount, parts }) =>
        (parts.length ? parts : [{ categoryId: "", amount }]).map((part) => ({
          day,
          categoryId: part.categoryId,
          amount: -part.amount,
        })),
      ),
    ],
  };
}

export const total = (items: { amount: number }[]): number =>
  sum(items.map(({ amount }) => amount));

/**
 * Whether the records go back to the beginning of that year. Comparing with a year
 * that starts in November would say nothing.
 */
export const isWhole = ({ byDay }: Period): boolean =>
  byDay.some(({ day, outflow }) => monthIndex(day) === 0 && outflow > 0);

/** The names of the top categories of the expenses, in alphabetical order. */
export const expenseCategories = (categories: SpendCategory[]): string[] =>
  categories
    .filter(({ taxonomyId, path }) => taxonomyId === SPENDING && !path.includes(" / "))
    .map(({ name }) => name)
    .sort((a, b) => a.localeCompare(b, "es"));
