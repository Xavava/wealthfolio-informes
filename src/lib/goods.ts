import type { SpendCategory } from "@wealthfolio/addon-sdk";
import { addDays, daysBetween, yearBefore, yearEnd, yearOf, yearStart, type Day } from "./dates";
import { NO_CATEGORY, splitCategory } from "./filters";
import { readAccounts, readFirstYear, type ReportsHost } from "./host";
import { sum, type Costs, type Settings } from "./settings";
import { expenseCategories, readExpenses, type Expense } from "./spending";
import { loanYear, type LoanYear } from "./evolution";
import { loanInterest, valueOn } from "./loans";
import {
  goodsOn,
  groupOfAsset,
  isHome,
  readAssets,
  type Asset,
  type Good,
  type WealthGroup,
} from "./wealth";

/** The categories of Wealthfolio, which keep their id when renamed, and the usual names of others. */
const HOME =
  /^cat_housing|^cat_bills_(phone|internet)|vivienda|hogar|comunidad|energ[ií]a|\bagua\b|\bluz\b|impuestos municipales|\bibi\b/i;
const VEHICLE =
  /^cat_vehicle|^cat_transport_(gas|parking|maintenance|insurance)|autom[oó]vil|veh[ií]culo|\bcoche\b|gasolin|aparcamiento|peaje/i;

/** Houses and vehicles, which are the ones that go on costing money. */
const isCostly = ({ group }: { group: WealthGroup }): boolean =>
  ["Inmuebles", "Vehículo"].includes(group);

export type NamedGood = Pick<Good, "id" | "name"> & { group: WealthGroup };

export async function listGoods(host: ReportsHost): Promise<NamedGood[]> {
  const all = await host.alternativeAssets.getAll();
  return all
    .map((holding) => ({ id: holding.id, name: holding.name, group: groupOfAsset(holding) }))
    .filter(isCostly)
    .sort((a, b) => a.name.localeCompare(b.name, "es"));
}

/**
 * Which expenses belong to each house and vehicle. Until the user says it, the usual
 * ones of a home go to the one where they live, and the ones of a car to the only one.
 */
export function costsOf(
  goods: NamedGood[],
  categories: SpendCategory[],
  settings: Settings,
): Record<string, Costs> {
  if (Object.keys(settings.costs).length > 0) return settings.costs;
  const only = (group: WealthGroup) => {
    const all = goods.filter((good) => good.group === group);
    return all.length === 1 ? all[0] : undefined;
  };
  const like = (pattern: RegExp): Costs => ({
    categories: expenseCategories(categories)
      .filter(({ categoryId, path }) => pattern.test(categoryId) || pattern.test(path))
      .map(({ categoryId }) => categoryId),
    payees: [],
  });
  const home = goods.find(isHome) ?? only("Inmuebles");
  const vehicle = only("Vehículo");
  const costs: Record<string, Costs> = {};
  if (vehicle) costs[vehicle.id] = like(VEHICLE);
  const taken = vehicle ? costs[vehicle.id].categories : [];
  if (home) {
    const { categories: ids, payees } = like(HOME);
    costs[home.id] = { categories: ids.filter((id) => !taken.includes(id)), payees };
  }
  return costs;
}

export interface CostRow {
  name: string;
  /** One for each year. */
  years: number[];
  /** What it comes to in a month, the average of the last twelve. */
  monthly: number;
}

export interface GoodCosts {
  good: Good;
  years: number[];
  rows: CostRow[];
  monthly: number;
  /** Since it was bought, when the records go back that far. */
  since?: { spent: number; months: number };
  /** All that was spent on it, from the first expense there is. */
  spent: number;
  spentFrom: Day;
}

/** What a good was worth at the end of each year, and its loans. */
export interface GoodHistory {
  good: Good;
  /** From the end of the year before, or from its price the year it was bought. */
  years: { year: number; start: number; end: number }[];
  loans: (LoanYear & { year: number })[];
  /** All the interest paid on its loans; unknown without loans or when Wealthfolio does not work it out. */
  interest?: number;
}

export interface GoodsReport {
  now: Day;
  goods: Good[];
  costs: GoodCosts[];
  history: GoodHistory[];
  /** The expenses left out because the user set them apart, such as the down payment of a car. */
  apart: Expense[];
}

const MOST_YEARS = 10;
const MONTH = 365.25 / 12;

export async function readGoods(
  host: ReportsHost,
  settings: Settings,
  now: Day,
): Promise<GoodsReport> {
  const assets = await readAssets(host);
  const goods = goodsOn(assets, now).filter(isCostly);
  if (goods.length === 0) throw new Error("No hay ninguna vivienda ni vehículo en Wealthfolio.");
  const accounts = await readAccounts(host);
  const [categories, firstYear] = await Promise.all([
    host.spending.getCategories(),
    readFirstYear(host, accounts),
  ]);
  const { expenses } = await readExpenses(
    host,
    accounts.map(({ id }) => id),
    { from: yearStart(firstYear), to: now },
  );
  const marked = new Set(settings.extraordinaryExpenses.map(({ id }) => id));
  const usual = expenses.filter(({ id }) => !marked.has(id));
  const costs = costsOf(goods, categories, settings);
  const names = new Map(
    categories.map(({ categoryId, path }) => {
      const [root, rest] = splitCategory(path);
      return [categoryId, rest || root];
    }),
  );
  const ofGood = sorter(costs);
  const firstDay = expenses.map(({ day }) => day).sort()[0];
  return {
    now,
    goods,
    costs: goods.flatMap((good) => {
      const own = costOf(good, ofGood(usual, good.id), names, firstDay, now);
      return own ? [own] : [];
    }),
    history: goods.map((good) => historyOf(good, assets, now)),
    apart: goods.flatMap((good) =>
      ofGood(
        expenses.filter(({ id }) => marked.has(id)),
        good.id,
      ).map(({ expense }) => expense),
    ),
  };
}

interface Cost {
  expense: Expense;
  categoryId: string;
  amount: number;
}

/** A payee says more than a category: with both, the expense goes where its payee does. */
function sorter(costs: Record<string, Costs>) {
  const byPayee = new Map<string, string>();
  const byCategory = new Map<string, string>();
  for (const [id, { categories, payees }] of Object.entries(costs)) {
    for (const category of categories) byCategory.set(category, id);
    for (const payee of payees) byPayee.set(payee, id);
  }
  return (expenses: Expense[], good: string): Cost[] =>
    expenses.flatMap((expense) => {
      const { amount, parts, payeeId } = expense;
      const all = parts.length > 0 ? parts : [{ categoryId: "", amount }];
      return all
        .filter(({ categoryId }) => (byPayee.get(payeeId) ?? byCategory.get(categoryId)) === good)
        .map((part) => ({ expense, ...part }));
    });
}

function costOf(
  good: Good,
  costs: Cost[],
  names: Map<string, string>,
  firstDay: Day,
  now: Day,
): GoodCosts | undefined {
  const { bought } = good;
  const own = costs.filter(({ expense }) => !bought || expense.day >= bought);
  if (own.length === 0) return undefined;
  const start = bought && bought > firstDay ? bought : firstDay;
  const first = Math.min(...own.map(({ expense }) => yearOf(expense.day)));
  const year = Math.max(first, yearOf(now) - MOST_YEARS + 1);
  const years = Array.from({ length: yearOf(now) - year + 1 }, (_, index) => year + index);
  const twelve = addDays(yearBefore(now), 1);
  const recent = start > twelve ? start : twelve;
  const months = recent === twelve ? 12 : Math.max(1, (daysBetween(recent, now) + 1) / MONTH);

  const rows = new Map<string, CostRow>();
  for (const { expense, categoryId, amount } of own) {
    const name = names.get(categoryId) ?? NO_CATEGORY;
    const row = rows.get(name) ?? { name, years: years.map(() => 0), monthly: 0 };
    const index = yearOf(expense.day) - year;
    if (index >= 0) row.years[index] += amount;
    if (expense.day >= recent) row.monthly += amount / months;
    rows.set(name, row);
  }
  const list = [...rows.values()]
    .filter(({ years: amounts }) => amounts.some((amount) => Math.abs(amount) >= 0.5))
    .sort((a, b) => sum(b.years) - sum(a.years));
  return {
    good,
    years,
    rows: list,
    monthly: sum(list.map(({ monthly }) => monthly)),
    spent: sum(own.map(({ amount }) => amount)),
    spentFrom: own.map(({ expense }) => expense.day).sort()[0],
    since:
      bought && bought >= firstDay
        ? {
            spent: sum(own.map(({ amount }) => amount)),
            months: Math.max(1, daysBetween(bought, now) / MONTH),
          }
        : undefined,
  };
}

function historyOf(good: Good, assets: Asset[], now: Day): GoodHistory {
  const own = assets.find(({ holding }) => holding.id === good.id);
  const known = own?.known ?? [];
  const first = good.bought ?? known[0]?.day ?? now;
  const worth = (day: Day) => valueOn(known, day)?.value;
  const years: GoodHistory["years"] = [];
  const loans: GoodHistory["loans"] = [];
  const linked = assets.filter(({ holding }) => holding.linkedAssetId === good.id);
  for (let year = yearOf(first); year <= yearOf(now); year += 1) {
    const from = yearEnd(year - 1);
    const to = year === yearOf(now) ? now : yearEnd(year);
    const start = worth(from) ?? (year === yearOf(first) ? good.price : undefined);
    const end = worth(to);
    if (start != null && end != null) years.push({ year, start, end });
    for (const loan of linked) {
      const row = loanYear(loan, from, to, now);
      if (row) loans.push({ ...row, year });
    }
  }
  const interests = linked.map((loan) =>
    loanInterest(loan.holding.metadata, loan.known, addDays(first, -1), now),
  );
  return {
    good,
    years,
    loans,
    interest:
      linked.length > 0 && interests.every((value) => value != null)
        ? sum(interests as number[])
        : undefined,
  };
}
