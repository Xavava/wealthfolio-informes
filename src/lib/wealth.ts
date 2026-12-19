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
import {
  groupOf,
  isCard,
  isCash,
  pendingReleases,
  sum,
  type AccountGroup,
  type Settings,
} from "./settings";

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
  /** Cash has no asset, quantity, price or cost. */
  asset?: string;
  quantity?: number;
  price?: number;
  cost?: number;
}

/** Part of an investment, and the day it has to wait for. */
export interface Part {
  name: string;
  /** Unknown when the user has not written it down. */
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
  /** The part of the shares that cannot be sold yet. */
  locked: Part[];
  bills: Part[];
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

/** The parts of a position with a day still to come, and what is left without one. */
function splitByDay(position: Position, settings: Settings, now: Day): Part[] {
  const { name, asset, quantity, value } = position;
  if (!quantity) return [{ name, value }];
  let left = quantity;
  const part = (units: number, day?: Day) => ({
    name,
    day,
    quantity: units,
    value: (value * units) / quantity,
  });
  const dated = pendingReleases(settings, now).flatMap((release) => {
    // Some may have been sold since the user wrote it down.
    const units = release.asset === asset ? Math.min(release.quantity, left) : 0;
    left -= units;
    return units > 0 ? part(units, release.day) : [];
  });
  return left > 1e-6 ? [...dated, part(left)] : dated;
}

const byDay = (a: Part, b: Part) => (a.day ?? "9").localeCompare(b.day ?? "9");

/** What can have a day in the settings, with the units there are in all the accounts. */
export async function readUnits(
  host: ReportsHost,
  accounts: Account[],
  settings: Settings,
): Promise<{ asset: string; name: string; quantity: number }[]> {
  const held = await mapLimited(
    accounts.filter(
      (account) => !isCash(account) && ["Acciones", "Letras"].includes(groupOf(account, settings)),
    ),
    (account) => host.portfolio.getHoldings({ type: "account", accountId: account.id }),
  );
  const units = new Map<string, { asset: string; name: string; quantity: number }>();
  for (const holding of held.flat()) {
    const quantity = Number(holding.quantity);
    if (isCashHolding(holding) || !holding.instrument || !(quantity > 0)) continue;
    const { id } = holding.instrument;
    units.set(id, {
      asset: id,
      name: holdingName(holding),
      quantity: quantity + (units.get(id)?.quantity ?? 0),
    });
  }
  return [...units.values()].sort((a, b) => a.name.localeCompare(b.name, "es"));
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
                asset: holding.instrument?.id,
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

  const shares = await positionsOf("Acciones");
  const split = (positions: Position[]) =>
    positions.flatMap((position) => splitByDay(position, settings, now)).sort(byDay);

  return {
    now: current,
    lastYear,
    cash: await positionsOf("Cuentas"),
    shares,
    locked: split(shares).filter(({ day }) => day),
    bills: split(await positionsOf("Letras")),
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
