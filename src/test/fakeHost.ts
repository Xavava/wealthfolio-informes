import type {
  Account,
  ActivityDetails,
  AlternativeAssetHolding,
  Holding,
  SpendCategory,
} from "@wealthfolio/addon-sdk";
import { localDay } from "../lib/dates";
import { cashEffect, type ReportsHost } from "../lib/host";

/**
 * A stand-in for Wealthfolio 3.14.0 with everything in memory. It works out the
 * daily cash of each account from its movements, like Wealthfolio does, and the
 * spending report from the amounts given to it. Every name and figure is invented.
 */

export function account(id: string, name: string, accountType: string, extra = {}): Account {
  return { id, name, accountType, currency: "EUR", isActive: true, ...extra } as unknown as Account;
}

let created = 0;

export function activity(
  accountId: string,
  activityType: string,
  date: string,
  amount: number,
  extra: Partial<ActivityDetails> = {},
): ActivityDetails {
  created += 1;
  return {
    id: `movement-${created}`,
    accountId,
    accountName: accountId,
    activityType,
    status: "POSTED",
    date: new Date(date).toISOString(),
    amount: String(amount),
    quantity: null,
    unitPrice: null,
    fee: null,
    tax: null,
    assetId: "",
    assetSymbol: "",
    currency: "EUR",
    ...extra,
  } as unknown as ActivityDetails;
}

export function holding(name: string, quantity: number, price: number, extra = {}): Holding {
  return {
    id: name,
    holdingType: "security",
    instrument: { id: name, name },
    quantity,
    price,
    marketValue: { local: quantity * price, base: quantity * price },
    costBasis: null,
    ...extra,
  } as unknown as Holding;
}

export function thing(
  id: string,
  kind: string,
  marketValue: number,
  extra: Partial<AlternativeAssetHolding> = {},
): AlternativeAssetHolding {
  return {
    id,
    kind,
    name: id,
    currency: "EUR",
    marketValue: String(marketValue),
    ...extra,
  } as unknown as AlternativeAssetHolding;
}

/** An expense, or an income without `expense`, already sorted out in a category. */
export interface Spent {
  day: string;
  categoryId: string;
  amount: number;
  income?: boolean;
}

/** Money that left the accounts in Spending without being spent; negative when it came back. */
export interface Saved {
  day: string;
  amount: number;
}

export interface World {
  accounts: Account[];
  activities: ActivityDetails[];
  /** Movements linked as transfers, the one that sends first. */
  pairs: [string, string][];
  holdings: Record<string, Holding[]>;
  /** What each investment account was worth at the end of a day. */
  valuations: Record<string, Record<string, number>>;
  /** The money put in each account until the end of a day. */
  contributions: Record<string, Record<string, number>>;
  things: AlternativeAssetHolding[];
  quotes: Record<string, Record<string, number>>;
  categories: SpendCategory[];
  spending: Spent[];
  saved: Saved[];
  /** The payee and the categories of the movements in accounts with Spending. */
  details: Record<string, Detail>;
}

export interface Detail {
  payee?: string;
  categoryIds?: string[];
  /** Shared out among its categories, in equal parts. */
  split?: boolean;
  /** What it counts as spending; negative for a refund. */
  spent?: number;
  unlinked?: boolean;
}

export const category = (
  categoryId: string,
  path: string,
  taxonomyId = "spending_categories",
): SpendCategory =>
  ({ categoryId, path, taxonomyId, name: path.split(" / ").at(-1) }) as SpendCategory;

export function fakeHost(partial: Partial<World>): ReportsHost {
  const world: World = {
    accounts: [],
    activities: [],
    pairs: [],
    holdings: {},
    valuations: {},
    contributions: {},
    things: [],
    quotes: {},
    categories: [],
    spending: [],
    saved: [],
    details: {},
    ...partial,
  };
  const latest = (values: Record<string, number> = {}, until: string) =>
    Object.keys(values)
      .filter((day) => day <= until)
      .sort()
      .map((day) => values[day])
      .at(-1) ?? 0;
  const inRange = (day: string, from?: string, to?: string) =>
    (!from || day >= from) && (!to || day <= to);

  return {
    accounts: { getAll: async () => world.accounts },
    portfolio: {
      getHoldings: async (scope) => {
        const { accountId } = scope as { accountId: string };
        return world.holdings[accountId] ?? [];
      },
      getHistoricalValuations: async (scope, from, to) => {
        const { accountId } = scope as { accountId: string };
        const cash = world.activities
          .filter((item) => item.accountId === accountId && localDay(item.date) <= to!)
          .reduce((total, item) => total + cashEffect(item, false), 0);
        const known = Object.entries(world.valuations[accountId] ?? { [to!]: cash });
        return known
          .filter(([day]) => inRange(day, from, to))
          .map(([valuationDate, totalValueBase]) => ({
            valuationDate,
            totalValueBase,
            cashBalanceBase: cash,
            netContributionBase: latest(world.contributions[accountId], valuationDate),
          })) as never;
      },
    },
    alternativeAssets: { getAll: async () => world.things },
    quotes: {
      getHistory: async (assetId) =>
        Object.entries(world.quotes[assetId] ?? {}).map(([day, close]) => ({
          timestamp: `${day}T00:00:00Z`,
          close,
          currency: "EUR",
        })) as never,
    },
    spending: {
      getCategories: async () => world.categories,
      searchCashActivities: async ({ accountIds, startDate, endDate, offset = 0, limit = 50 }) => {
        const items = world.activities
          .filter(
            ({ id, accountId, date }) =>
              world.details[id] &&
              accountIds!.includes(accountId) &&
              inRange(localDay(date), localDay(startDate!), localDay(endDate!)),
          )
          .map(({ date, ...item }) => {
            const { payee, categoryIds = [], split, spent = 0, unlinked } = world.details[item.id];
            const assigned = categoryIds.map((categoryId) => ({
              categoryId,
              taxonomyId:
                world.categories.find((item) => item.categoryId === categoryId)?.taxonomyId ??
                "spending_categories",
              amount: String(Math.abs(spent) / categoryIds.length),
            }));
            return {
              ...item,
              activityDate: date,
              payee: payee ? { id: payee, name: payee } : null,
              assignments: split ? [] : assigned,
              splits: split ? assigned : [],
              visibleSpendingAmount: spent,
              transferLinkStatus: unlinked ? "unlinked" : null,
            };
          });
        return { items: items.slice(offset, offset + limit), totalCount: items.length } as never;
      },
      getReport: async ({ startDate, endDate }) => {
        const [from, to] = [localDay(startDate), localDay(endDate)];
        const items = world.spending.filter(({ day }) => inRange(day, from, to));
        const add = (income: boolean, list = items) =>
          list
            .filter((item) => Boolean(item.income) === income)
            .reduce((total, { amount }) => total + amount, 0);
        const days = [...new Set(items.map(({ day }) => day))];
        const moved = world.saved.filter(({ day }) => inRange(day, from, to));
        const [saved, fromSavings] = [1, -1].map((sign) =>
          moved.reduce((total, { amount }) => total + Math.max(0, sign * amount), 0),
        );
        return {
          baseCurrency: "EUR",
          current: { income: add(true), outflow: add(false), saved, fromSavings },
          byDay: days.map((date) => {
            const list = items.filter(({ day }) => day === date);
            return { date, income: add(true, list), outflow: add(false, list) };
          }),
          byDayByCategory: items
            .filter(({ income }) => !income)
            .map(({ day, categoryId, amount }) => ({
              date: day,
              taxonomyId: "spending_categories",
              categoryId,
              amount,
            })),
          incomeBreakdown: items
            .filter(({ income }) => income)
            .map(({ categoryId, amount }) => ({ categoryId, amount })),
        } as never;
      },
    },
    activities: {
      search: async (page, pageSize, filters) => {
        const ids = filters.accountIds as string[];
        const types = filters.activityTypes as string[];
        const found = world.activities
          .filter(
            (item) =>
              ids.includes(item.accountId) &&
              (types.length === 0 || types.includes(item.activityType)) &&
              inRange(localDay(item.date), filters.dateFrom, filters.dateTo),
          )
          .sort((a, b) => a.date.localeCompare(b.date));
        return {
          data: found.slice(page * pageSize, (page + 1) * pageSize),
          meta: { totalRowCount: found.length },
        };
      },
      getTransferPair: async (id) => {
        const pair = world.pairs.find((ids) => ids.includes(id));
        if (!pair) return null;
        // Here the movements come as they are stored, with their date in another field.
        const [transferOut, transferIn] = pair.map((half) => {
          const { date, ...item } = world.activities.find(({ id: other }) => other === half)!;
          return { ...item, activityDate: date };
        });
        return { transferOut, transferIn } as never;
      },
    },
  };
}
