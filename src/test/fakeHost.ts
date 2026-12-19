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
    assetSymbol: "",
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
  things: AlternativeAssetHolding[];
  quotes: Record<string, Record<string, number>>;
  categories: SpendCategory[];
  spending: Spent[];
  saved: Saved[];
  /** The payee and the categories of the movements in accounts with Spending. */
  details: Record<string, { payee?: string; categoryIds?: string[]; split?: boolean }>;
}

export const category = (categoryId: string, path: string): SpendCategory =>
  ({ categoryId, path, name: path.split(" / ").at(-1) }) as SpendCategory;

export function fakeHost(partial: Partial<World>): ReportsHost {
  const world: World = {
    accounts: [],
    activities: [],
    pairs: [],
    holdings: {},
    valuations: {},
    things: [],
    quotes: {},
    categories: [],
    spending: [],
    saved: [],
    details: {},
    ...partial,
  };
  const inRange = (day: string, from?: string, to?: string) =>
    (!from || day >= from) && (!to || day <= to);

  return {
    accounts: { getAll: async () => world.accounts },
    portfolio: {
      getHoldings: async (scope) => {
        const { accountId } = scope as { accountId: string };
        return (world.holdings[accountId] ?? []).map((item) => ({ ...item, lots: null }));
      },
      getHolding: async (accountId, assetId) =>
        world.holdings[accountId]?.find(({ instrument }) => instrument?.id === assetId) ?? null,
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
          })) as never;
      },
    },
    alternativeAssets: { getAll: async () => world.things },
    quotes: {
      getHistory: async (assetId) =>
        Object.entries(world.quotes[assetId] ?? {}).map(([day, close]) => ({
          timestamp: `${day}T00:00:00Z`,
          close,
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
          .map(({ id }) => {
            const { payee, categoryIds = [], split } = world.details[id];
            const assigned = categoryIds.map((categoryId) => ({ categoryId }));
            return {
              id,
              payee: payee ? { id: payee, name: payee } : null,
              assignments: split ? [] : assigned,
              splits: split ? assigned : [],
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
