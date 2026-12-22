import type { SpendCategory, SpendingReport } from "@wealthfolio/addon-sdk";
import { dayEnd, dayStart, localDay, monthIndex, type Day } from "./dates";
import { splitCategory } from "./filters";
import { mapLimited, readDetails, type ReportsHost } from "./host";
import { extraordinaryIn, sum, type Extraordinary, type Settings } from "./settings";

const SPENDING = "spending_categories";
const INCOME = "income_sources";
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
  payeeId: string;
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
        payeeId: item.payee?.id ?? "",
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

/** Who has been paid in those days, in alphabetical order, and how many times. */
export async function readPayees(
  host: ReportsHost,
  accountIds: string[],
  range: Range,
): Promise<{ id: string; name: string; count: number }[]> {
  const { expenses } = await readExpenses(host, accountIds, range);
  const payees = new Map<string, { id: string; name: string; count: number }>();
  for (const { payeeId: id, payee: name } of expenses) {
    if (id) payees.set(id, { id, name, count: (payees.get(id)?.count ?? 0) + 1 });
  }
  return [...payees.values()].sort((a, b) => a.name.localeCompare(b.name, "es"));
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

/**
 * The source of each income the user set apart, by its id, as Wealthfolio has it
 * now. One without a source, or that is gone, is not there.
 */
export async function readSourcesOf(
  host: ReportsHost,
  accountIds: string[],
  marked: Extraordinary[],
): Promise<Map<string, string>> {
  const days = [...new Set(marked.map(({ day }) => day))];
  const read = await mapLimited(days, (day) => readDetails(host, accountIds, { from: day, to: day }));
  const ids = new Set(marked.map(({ id }) => id));
  const sources = new Map<string, string>();
  for (const item of read.flatMap((details) => [...details.values()])) {
    const [source] = [...item.splits, ...item.assignments].filter(
      ({ taxonomyId }) => taxonomyId === INCOME,
    );
    if (ids.has(item.id) && source) sources.set(item.id, source.categoryId);
  }
  return sources;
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
  /** Where the income came from, with the extraordinary: their category is not known here. */
  sources: { categoryId: string; amount: number }[];
  /** What left the accounts in Spending without being spent, less what came back. */
  saved: number;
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
    sources: report.incomeBreakdown.map(({ categoryId, amount }) => ({ categoryId, amount })),
    saved: (report.current.saved ?? 0) - (report.current.fromSavings ?? 0),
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

/** The categories of the expenses, each one after the one it hangs from. */
export const expenseCategories = (categories: SpendCategory[]): SpendCategory[] =>
  categories
    .filter(({ taxonomyId }) => taxonomyId === SPENDING)
    .sort((a, b) => {
      const [[root, rest], [otherRoot, otherRest]] = [a, b].map(({ path }) => splitCategory(path));
      return root.localeCompare(otherRoot, "es") || rest.localeCompare(otherRest, "es");
    });

export const isTop = ({ path }: SpendCategory): boolean => !path.includes(" / ");
