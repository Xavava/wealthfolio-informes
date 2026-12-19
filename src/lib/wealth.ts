import type { Account, AlternativeAssetHolding, Holding } from "@wealthfolio/addon-sdk";
import { addDays, localDay, yearEnd, yearOf, type Day } from "./dates";
import {
  cashEffect,
  mapLimited,
  readAccounts,
  readActivities,
  requireEuros,
  type ReportsHost,
} from "./host";
import { loanBalance, valueOn, type KnownValue } from "./loans";
import { groupOf, isCard, isCash, sum, type AccountGroup, type Settings } from "./settings";

/** In the order they are drawn: each one keeps its colour in every report. */
export const WEALTH_GROUPS = [
  "Inmuebles",
  "Cuentas",
  "Acciones",
  "Letras",
  "Vehículo",
  "Previsión",
  "Otros bienes",
] as const;
export type AssetGroup = (typeof WEALTH_GROUPS)[number];
export type WealthGroup = AssetGroup | "Deudas";

export interface Snapshot {
  day: Day;
  groups: Record<WealthGroup, number>;
  /** Everything owned, before taking away the debts. */
  assets: number;
  total: number;
}

interface Asset {
  holding: AlternativeAssetHolding;
  group: WealthGroup;
  known: KnownValue[];
}

/** What has to be read once to know the wealth on any day. */
export interface Wealth {
  accounts: Account[];
  settings: Settings;
  now: Day;
  assets: Asset[];
  /** Each card's movements: Wealthfolio keeps no daily value an add-on could ask for. */
  cards: Map<string, KnownValue[]>;
  /** What each investment account holds today. */
  holdings: Map<string, Holding[]>;
}

const ASSET_GROUPS: Record<string, WealthGroup> = {
  property: "Inmuebles",
  vehicle: "Vehículo",
  liability: "Deudas",
};

const isNothing = (value: number) => Math.abs(value) < 0.005;

const isCashHolding = (holding: Holding) => String(holding.holdingType).toLowerCase() === "cash";

const holdingName = (holding: Holding) =>
  holding.instrument?.name || holding.instrument?.symbol || "Una inversión";

function marketValue(holding: Holding): number {
  if (holding.marketValue.base == null) {
    throw new Error(`Falta la cotización de «${holdingName(holding)}».`);
  }
  return Number(holding.marketValue.base);
}

export async function readWealth(
  host: ReportsHost,
  settings: Settings,
  now: Day,
): Promise<Wealth> {
  const accounts = await readAccounts(host);
  const cards = new Map<string, KnownValue[]>(
    accounts.filter(isCard).map((account) => [account.id, []]),
  );
  const investing = accounts.filter((account) => !isCard(account) && !isCash(account));
  const [alternatives, cardActivities, held] = await Promise.all([
    host.alternativeAssets.getAll(),
    readActivities(host, [...cards.keys()], { to: now }),
    mapLimited(investing, (account) =>
      host.portfolio.getHoldings({ type: "account", accountId: account.id }),
    ),
  ]);
  requireEuros(alternatives);

  for (const activity of cardActivities) {
    cards
      .get(activity.accountId)
      ?.push({ day: localDay(activity.date), value: cashEffect(activity, true) });
  }
  const assets = await mapLimited(alternatives, async (holding): Promise<Asset> => {
    const quotes = await host.quotes.getHistory(holding.id);
    const known = quotes
      .map(({ timestamp, close }) => ({ day: timestamp.slice(0, 10), value: Math.abs(Number(close)) }))
      .sort((a, b) => a.day.localeCompare(b.day));
    return { holding, group: ASSET_GROUPS[holding.kind.toLowerCase()] ?? "Otros bienes", known };
  });

  return {
    accounts,
    settings,
    now,
    assets,
    cards,
    holdings: new Map(investing.map(({ id }, index) => [id, held[index]])),
  };
}

/** Wealthfolio values each account every day; this reaches back if it has yet to do the last ones. */
const VALUATION_WINDOW = 31;

async function valuationOn(host: ReportsHost, accountId: string, day: Day) {
  const valuations = await host.portfolio.getHistoricalValuations(
    { type: "account", accountId },
    addDays(day, -VALUATION_WINDOW),
    day,
  );
  return valuations.sort((a, b) => a.valuationDate.localeCompare(b.valuationDate)).at(-1);
}

/** The cash in an account at the end of a day. */
export async function cashOn(host: ReportsHost, accountId: string, day: Day): Promise<number> {
  return Number((await valuationOn(host, accountId, day))?.cashBalanceBase ?? 0);
}

/** What an account was worth at the end of a day. What is owed on a card is negative. */
async function accountValue(
  host: ReportsHost,
  { cards, holdings, now }: Wealth,
  { id }: Account,
  day: Day,
): Promise<number> {
  const card = cards.get(id);
  if (card) return sum(card.filter((move) => move.day <= day).map(({ value }) => value));
  const held = holdings.get(id);
  if (held && day === now) return sum(held.map(marketValue));
  return Number((await valuationOn(host, id, day))?.totalValueBase ?? 0);
}

function assetValue({ holding, group, known }: Asset, day: Day, now: Day): number {
  if (group !== "Deudas") return valueOn(known, day)?.value ?? 0;
  if (day === now) return -Math.abs(Number(holding.marketValue));
  return -loanBalance(holding.metadata, known, day);
}

export async function snapshot(host: ReportsHost, wealth: Wealth, day: Day): Promise<Snapshot> {
  const groups = Object.fromEntries(
    [...WEALTH_GROUPS, "Deudas"].map((group) => [group, 0]),
  ) as Record<WealthGroup, number>;
  const values = await mapLimited(wealth.accounts, (account) =>
    accountValue(host, wealth, account, day),
  );
  wealth.accounts.forEach((account, index) => {
    groups[groupOf(account, wealth.settings)] += values[index];
  });
  for (const asset of wealth.assets) groups[asset.group] += assetValue(asset, day, wealth.now);
  const assets = sum(WEALTH_GROUPS.map((group) => groups[group]));
  return { day, groups, assets, total: assets + groups.Deudas };
}

/** The end of each year since `firstYear`, and today for the current one. */
export async function readClosings(
  host: ReportsHost,
  wealth: Wealth,
  firstYear: number,
): Promise<Snapshot[]> {
  const result: Snapshot[] = [];
  for (let year = firstYear; year < yearOf(wealth.now); year += 1) {
    result.push(await snapshot(host, wealth, yearEnd(year)));
  }
  return [...result, await snapshot(host, wealth, wealth.now)];
}

export interface Position {
  name: string;
  value: number;
  /** Cash has no quantity, price or cost. */
  quantity?: number;
  price?: number;
  cost?: number;
}

/** Letras bought together. */
export interface Bills {
  /** Unknown when Wealthfolio does not know the purchases. */
  day?: Day;
  quantity?: number;
  value: number;
}

/** A house, a car or any other thing with a value written down by the user. */
export interface Good {
  name: string;
  day: Day;
  value: number;
  bought?: Day;
  price?: number;
}

export interface FinancialState {
  now: Snapshot;
  lastYear: Snapshot;
  cash: Position[];
  shares: Position[];
  bills: Bills[];
  pensions: Position[];
  goods: Good[];
}

/** The same share held in two accounts is a single position. */
function merge(positions: Position[]): Position[] {
  const byName = new Map<string, Position>();
  const add = (a?: number, b?: number) => (a == null || b == null ? undefined : a + b);
  for (const position of positions) {
    const same = byName.get(position.name);
    byName.set(
      position.name,
      same
        ? {
            ...same,
            value: same.value + position.value,
            quantity: add(same.quantity, position.quantity),
            cost: add(same.cost, position.cost),
          }
        : position,
    );
  }
  return [...byName.values()].sort((a, b) => b.value - a.value);
}

export async function readFinancialState(
  host: ReportsHost,
  wealth: Wealth,
): Promise<FinancialState> {
  const { accounts, settings, now } = wealth;
  const current = await snapshot(host, wealth, now);
  const lastYear = await snapshot(host, wealth, yearEnd(yearOf(now) - 1));
  const inGroup = (group: AccountGroup) =>
    accounts.filter((account) => groupOf(account, settings) === group);

  /** Shares and funds one by one, and a cash account as a single line with its name. */
  const positionsOf = async (group: AccountGroup): Promise<Position[]> => {
    const positions: Position[] = [];
    for (const account of inGroup(group)) {
      const held = wealth.holdings.get(account.id);
      if (!held) {
        const value = await accountValue(host, wealth, account, now);
        positions.push({ name: account.name, value });
        continue;
      }
      for (const holding of held) {
        const value = marketValue(holding);
        positions.push(
          isCashHolding(holding)
            ? { name: `Efectivo en ${account.name}`, value }
            : {
                name: holdingName(holding),
                value,
                quantity: Number(holding.quantity),
                price: holding.price == null ? undefined : Number(holding.price),
                cost:
                  holding.costBasis?.base == null ? undefined : Number(holding.costBasis.base),
              },
        );
      }
    }
    return merge(positions.filter(({ value }) => !isNothing(value)));
  };

  const bills: Bills[] = [];
  for (const account of inGroup("Letras")) {
    const held = wealth.holdings.get(account.id);
    if (!held) bills.push({ value: await accountValue(host, wealth, account, now) });
    for (const holding of held ?? []) {
      const value = marketValue(holding);
      const quantity = isCashHolding(holding) ? undefined : Number(holding.quantity);
      const lots =
        quantity && holding.instrument
          ? ((await host.portfolio.getHolding(account.id, holding.instrument.id))?.lots ?? [])
          : [];
      // Only when the purchases still held make up the whole position.
      if (quantity && isNothing(sum(lots.map((lot) => Number(lot.quantity))) - quantity)) {
        for (const lot of lots) {
          const part = Number(lot.quantity);
          bills.push({
            day: localDay(lot.acquisitionDate),
            quantity: part,
            value: (value * part) / quantity,
          });
        }
      } else {
        bills.push({ quantity, value });
      }
    }
  }

  return {
    now: current,
    lastYear,
    cash: await positionsOf("Cuentas"),
    shares: await positionsOf("Acciones"),
    bills: bills
      .filter(({ value }) => !isNothing(value))
      .sort((a, b) => (a.day ?? "").localeCompare(b.day ?? "")),
    pensions: await positionsOf("Previsión"),
    goods: wealth.assets
      .filter(({ group }) => group !== "Deudas")
      .flatMap(({ holding, known }) => {
        const latest = valueOn(known, now);
        if (!latest || isNothing(latest.value)) return [];
        return {
          name: holding.name,
          day: latest.day,
          value: latest.value,
          bought: holding.purchaseDate?.slice(0, 10),
          price: holding.purchasePrice == null ? undefined : Number(holding.purchasePrice),
        };
      })
      .sort((a, b) => b.value - a.value),
  };
}
