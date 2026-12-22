import {
  MONTHS_SHORT,
  addDays,
  addMonths,
  monthEnd,
  monthStart,
  yearBefore,
  type Day,
} from "./dates";
import { NO_CATEGORY, NO_SUBCATEGORY, splitCategory } from "./filters";
import { readAccounts, type ReportsHost } from "./host";
import { readInvestments, type Investments } from "./investments";
import { sum, type Extraordinary, type Settings } from "./settings";
import { readExpenses, readPeriod, total, type Expense, type Period } from "./spending";
import { LARGEST, pathsOf, payeesOf, type LabelledExpense, type PayeeYear } from "./year";

/** What a month had, beside the same month of the year before and the average month. */
export interface Compared {
  name: string;
  total: number;
  previous: number;
  average: number;
}

export interface CategoryMonth extends Compared {
  /** Its subcategories, if it has any with spending. */
  parts: Compared[];
}

export interface MonthSummary {
  year: number;
  /** From 0 to 11. */
  month: number;
  from: Day;
  /** Today in the current month. */
  to: Day;
  /** Without the extraordinary ones, like everything else here. */
  income: number;
  outflow: number;
  /** The same days of the year before, if there are records of them. */
  previous?: { income: number; outflow: number };
  /** How many whole months before this one make the average: up to twelve, none with fewer than three. */
  averageMonths: number;
  average?: { income: number; outflow: number };
  /** The months of the average and this one, for the chart. */
  history: { label: string; income: number; outflow: number }[];
  extraordinaryIncome: Extraordinary[];
  extraordinaryExpenses: LabelledExpense[];
  categories: CategoryMonth[];
  /** With the extraordinary ones: their category is not known here. */
  sources: Compared[];
  largest: LabelledExpense[];
  payees: PayeeYear[];
  withoutPayee: { count: number; amount: number };
  unlinked: number[];
  /** What left the accounts in Spending without being spent, less what came back. */
  saved: number;
  investments: Investments;
}

const AVERAGED = 12;
const FEWEST = 3;

const monthKey = (day: Day) => day.slice(0, 7);

/** The month of the label: «nov», or «nov 25» at the ends of the chart. */
const labelOf = (key: string, withYear: boolean) => {
  const short = MONTHS_SHORT[Number(key.slice(5, 7)) - 1];
  return withYear ? `${short} ${key.slice(2, 4)}` : short;
};

/** Adds amounts by name, and by name and subcategory. */
function byCategory(period: Period | undefined, pathOf: (id: string) => string, since = "") {
  const whole = new Map<string, number>();
  const parts = new Map<string, Map<string, number>>();
  for (const { day, categoryId, amount } of period?.byCategory ?? []) {
    if (day < since) continue;
    const [name, part] = splitCategory(pathOf(categoryId));
    whole.set(name, (whole.get(name) ?? 0) + amount);
    if (!parts.has(name)) parts.set(name, new Map());
    const inside = parts.get(name)!;
    const key = part || NO_SUBCATEGORY;
    inside.set(key, (inside.get(key) ?? 0) + amount);
  }
  return { whole, parts };
}

const some = (amount: number) => Math.abs(amount) >= 0.005;

export async function readMonth(
  host: ReportsHost,
  settings: Settings,
  year: number,
  month: number,
  now: Day,
): Promise<MonthSummary> {
  const accounts = await readAccounts(host);
  const ids = accounts.map(({ id }) => id);
  const from = monthStart(year, month);
  const end = monthEnd(year, month);
  const range = { from, to: end < now ? end : now };
  const before = { from: yearBefore(range.from), to: yearBefore(range.to) };
  const window = { from: addMonths(from, -AVERAGED), to: addDays(from, -1) };
  const [period, previous, past, categories, spending] = await Promise.all([
    readPeriod(host, settings, ids, range),
    readPeriod(host, settings, ids, before),
    readPeriod(host, settings, ids, window),
    host.spending.getCategories(),
    readExpenses(host, ids, range),
  ]);
  const investments = await readInvestments(host, settings, accounts, range, before, spending);

  // The average only takes the months from the first one with spending: the records may begin later.
  const months = new Map<string, { income: number; outflow: number }>();
  for (let key = window.from; key < from; key = addMonths(key, 1)) {
    months.set(monthKey(key), { income: 0, outflow: 0 });
  }
  for (const { day, income, outflow } of past.byDay) {
    const values = months.get(monthKey(day));
    if (!values) continue;
    values.income += income;
    values.outflow += outflow;
  }
  const keys = [...months.keys()];
  const first = keys.findIndex((key) => months.get(key)!.outflow > 0);
  const counted = first < 0 ? [] : keys.slice(first);
  const averageMonths = counted.length >= FEWEST ? counted.length : 0;
  const since = averageMonths ? `${counted[0]}-01` : "9999";
  const share = (amount: number) => (averageMonths ? amount / averageMonths : 0);
  const kept = past.byDay.filter(({ day }) => day >= since);

  const comparable = previous.byDay.some(({ outflow }) => outflow > 0) ? previous : undefined;
  const pathOf = pathsOf(categories);
  const current = byCategory(period, pathOf);
  const last = byCategory(comparable, pathOf);
  const all = byCategory(past, pathOf, since);
  const names = new Set([...current.whole.keys(), ...last.whole.keys(), ...all.whole.keys()]);
  const compared = (name: string, at: (of: ReturnType<typeof byCategory>) => number | undefined) => ({
    name,
    total: at(current) ?? 0,
    previous: at(last) ?? 0,
    average: share(at(all) ?? 0),
  });
  const categoryRows = [...names]
    .map((name): CategoryMonth => {
      const subs = new Set(
        [current, last, all].flatMap((of) => [...(of.parts.get(name)?.keys() ?? [])]),
      );
      const parts = [...subs]
        .map((part) => compared(part, (of) => of.parts.get(name)?.get(part)))
        .filter((part) => some(part.total) || some(part.previous))
        .sort((a, b) => b.total - a.total || b.previous - a.previous);
      const divided = parts.some((part) => part.name !== NO_SUBCATEGORY);
      return { ...compared(name, (of) => of.whole.get(name)), parts: divided ? parts : [] };
    })
    .filter((row) => some(row.total) || some(row.previous) || some(row.average))
    .sort((a, b) => b.total - a.total || b.average - a.average);

  const sourceNames = new Map(categories.map(({ categoryId, name }) => [categoryId, name]));
  const sources = new Map<string, Compared>();
  const addSources = (of: Period | undefined, key: "total" | "previous" | "average", factor = 1) => {
    for (const { categoryId, amount } of of?.sources ?? []) {
      const name = sourceNames.get(categoryId) ?? NO_CATEGORY;
      const row = sources.get(name) ?? { name, total: 0, previous: 0, average: 0 };
      row[key] += amount * factor;
      sources.set(name, row);
    }
  };
  addSources(period, "total");
  addSources(comparable, "previous");
  if (averageMonths) addSources(past, "average", 1 / averageMonths);

  const label = (expense: Expense): LabelledExpense => ({
    ...expense,
    category: expense.parts.length > 1 ? "Varias" : pathOf(expense.parts[0]?.categoryId),
  });
  const apart = new Set(period.extraordinaryExpenses.map(({ id }) => id));
  const usual = spending.expenses.filter(({ id }) => !apart.has(id));
  const nameless = usual.filter(({ payee }) => !payee);
  const shown = averageMonths ? counted : [];

  return {
    year,
    month,
    ...range,
    income: period.income,
    outflow: period.outflow,
    previous: comparable && { income: comparable.income, outflow: comparable.outflow },
    averageMonths,
    average: averageMonths
      ? {
          income: share(sum(kept.map(({ income }) => income))),
          outflow: share(sum(kept.map(({ outflow }) => outflow))),
        }
      : undefined,
    history: [
      ...shown.map((key, index) => ({ label: labelOf(key, index === 0), ...months.get(key)! })),
      { label: labelOf(monthKey(from), shown.length > 0), income: period.income, outflow: period.outflow },
    ],
    extraordinaryIncome: period.extraordinaryIncome,
    extraordinaryExpenses: period.extraordinaryExpenses.map(label),
    categories: categoryRows,
    sources: [...sources.values()]
      .filter((row) => some(row.total) || some(row.previous) || some(row.average))
      .sort((a, b) => b.total - a.total || b.average - a.average),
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
    saved: period.saved,
    investments,
  };
}
