import type { Account, AlternativeAssetHolding, Holding } from "@wealthfolio/addon-sdk";
import { causesOf, readOwnTransfers, type Causes } from "./causes";
import { addDays, localDay, yearBefore, yearEnd, yearOf, yearStart, type Day } from "./dates";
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
  ACCOUNT_GROUPS,
  groupOf,
  isCard,
  isCash,
  pendingReleases,
  sum,
  type AccountGroup,
  type Settings,
} from "./settings";
import { readPeriod, total } from "./spending";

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
  /** The money put in each group of investments until that day, less what was taken out. */
  contributed: Record<AccountGroup, number>;
  /** What is owed on the loans of each group's things, such as a mortgage. Never negative. */
  loans: Record<AssetGroup, number>;
  /** Everything owned, before taking away the debts. */
  assets: number;
  total: number;
}

export interface Asset {
  holding: AlternativeAssetHolding;
  group: WealthGroup;
  known: KnownValue[];
  /** For a loan, the group of the thing it paid for, if Wealthfolio knows it. */
  linked?: AssetGroup;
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

export const groupOfAsset = ({ kind }: AlternativeAssetHolding): WealthGroup =>
  ASSET_GROUPS[kind.toLowerCase()] ?? "Otros bienes";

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

/** Houses, vehicles, loans and the other things with a value written down, with their past. */
export async function readAssets(host: ReportsHost): Promise<Asset[]> {
  const alternatives = await host.alternativeAssets.getAll();
  requireEuros(alternatives);
  return mapLimited(alternatives, async (holding): Promise<Asset> => {
    const quotes = await host.quotes.getHistory(holding.id);
    const known = quotes
      .map(({ timestamp, close }) => ({ day: timestamp.slice(0, 10), value: Math.abs(Number(close)) }))
      .sort((a, b) => a.day.localeCompare(b.day));
    const linked = alternatives.find(({ id }) => id === holding.linkedAssetId);
    return {
      holding,
      group: groupOfAsset(holding),
      known,
      linked: linked && (groupOfAsset(linked) as AssetGroup),
    };
  });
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
  const [assets, cardActivities, held] = await Promise.all([
    readAssets(host),
    readActivities(host, [...cards.keys()], { to: now }),
    mapLimited(investing, (account) =>
      host.portfolio.getHoldings({ type: "account", accountId: account.id }),
    ),
  ]);

  for (const activity of cardActivities) {
    cards
      .get(activity.accountId)
      ?.push({ day: localDay(activity.date), value: cashEffect(activity, true) });
  }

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

export async function valuationOn(host: ReportsHost, accountId: string, day: Day) {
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

/** What an account was worth at the end of a day, and the money put in it until then. */
async function accountValue(
  host: ReportsHost,
  { cards, holdings, now }: Wealth,
  { id }: Account,
  day: Day,
): Promise<{ value: number; contributed: number }> {
  const card = cards.get(id);
  // What is owed on a card is negative.
  if (card) {
    const value = sum(card.filter((move) => move.day <= day).map((move) => move.value));
    return { value, contributed: 0 };
  }
  const valuation = await valuationOn(host, id, day);
  const held = day === now ? holdings.get(id) : undefined;
  return {
    value: held ? sum(held.map(marketValue)) : Number(valuation?.totalValueBase ?? 0),
    contributed: Number(valuation?.netContributionBase ?? 0),
  };
}

/** What a thing is worth on a day; what is owed is negative. */
export function assetValue({ holding, group, known }: Asset, day: Day, now: Day): number {
  if (group !== "Deudas") return valueOn(known, day)?.value ?? 0;
  if (day === now) return -Math.abs(Number(holding.marketValue));
  return -loanBalance(holding.metadata, known, day);
}

const zeros = <K extends string>(keys: readonly K[]) =>
  Object.fromEntries(keys.map((key) => [key, 0])) as Record<K, number>;

export async function snapshot(host: ReportsHost, wealth: Wealth, day: Day): Promise<Snapshot> {
  const groups: Record<WealthGroup, number> = { ...zeros(WEALTH_GROUPS), Deudas: 0 };
  const contributed = zeros(ACCOUNT_GROUPS);
  const loans = zeros(WEALTH_GROUPS);
  const values = await mapLimited(wealth.accounts, (account) =>
    accountValue(host, wealth, account, day),
  );
  wealth.accounts.forEach((account, index) => {
    const group = groupOf(account, wealth.settings);
    groups[group] += values[index].value;
    if (group !== "Deudas") contributed[group] += values[index].contributed;
  });
  for (const asset of wealth.assets) {
    const value = assetValue(asset, day, wealth.now);
    groups[asset.group] += value;
    if (asset.linked) loans[asset.linked] -= value;
  }
  const assets = sum(WEALTH_GROUPS.map((group) => groups[group]));
  return { day, groups, contributed, loans, assets, total: assets + groups.Deudas };
}

/** The end of the year before `firstYear` and of each one since, and today for the current one. */
export async function readClosings(
  host: ReportsHost,
  wealth: Wealth,
  firstYear: number,
): Promise<Snapshot[]> {
  const result: Snapshot[] = [];
  for (let year = firstYear - 1; year < yearOf(wealth.now); year += 1) {
    result.push(await snapshot(host, wealth, yearEnd(year)));
  }
  return [...result, await snapshot(host, wealth, wealth.now)];
}

export interface Position {
  name: string;
  value: number;
  /** Cash has no asset, quantity or price. */
  asset?: string;
  quantity?: number;
  price?: number;
  cost?: number;
  /** In Spanish, when Wealthfolio has one. */
  sector?: string;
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
  id: string;
  group: AssetGroup;
  name: string;
  day: Day;
  value: number;
  bought?: Day;
  price?: number;
}

export interface FinancialState {
  now: Snapshot;
  lastYear: Snapshot;
  /** The same day of last year, to compare each group with. */
  yearAgo: Snapshot;
  /** Why the wealth has changed since the end of last year. */
  causes: Causes;
  /** The days of this year's extraordinary incomes and expenses. */
  extraordinaryDays: Day[];
  /** What is spent in a month, the average of the last twelve. */
  monthlyExpenses: number;
  /** The home the user lives in, less what is owed on it. */
  home?: number;
  /** The names of what is owed. */
  debts: string[];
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

/** Wealthfolio uses the names of the GICS, in English. */
const SECTORS: Record<string, string> = {
  "Communication Services": "Comunicaciones",
  "Consumer Discretionary": "Consumo",
  "Consumer Staples": "Consumo básico",
  Energy: "Energía",
  Financials: "Finanzas",
  "Health Care": "Sanidad",
  Industrials: "Industria",
  "Information Technology": "Tecnología",
  Materials: "Materiales",
  "Real Estate": "Inmobiliario",
  Utilities: "Servicios públicos",
};

export function sectorOf(holding: Holding): string | undefined {
  const sectors = holding.instrument?.classifications?.sectors ?? [];
  if (sectors.length > 1) return "Varios";
  const name = sectors[0]?.topLevelCategory.name;
  return name && (SECTORS[name] ?? name);
}

/** What each thing is worth on a day, from most to least. */
export const goodsOn = (assets: Asset[], day: Day): Good[] =>
  assets
    .flatMap(({ holding, group, known }): Good[] => {
      const latest = valueOn(known, day);
      if (group === "Deudas" || !latest || isNothing(latest.value)) return [];
      return [
        {
          id: holding.id,
          group,
          name: holding.name,
          day: latest.day,
          value: latest.value,
          bought: holding.purchaseDate?.slice(0, 10),
          price: holding.purchasePrice == null ? undefined : Number(holding.purchasePrice),
        },
      ];
    })
    .sort((a, b) => b.value - a.value);

/** Nothing in Wealthfolio says which one it is, other than its name: «Vivienda habitual». */
export const isHome = ({ group, name }: { group: WealthGroup; name: string }): boolean =>
  group === "Inmuebles" && /habitual/i.test(name);

function homeOf({ assets, now }: Wealth): number | undefined {
  const home = assets.find(
    ({ group, holding }) => isHome({ group, name: holding.name }),
  );
  if (!home) return undefined;
  const loans = assets.filter(({ holding }) => holding.linkedAssetId === home.holding.id);
  return sum([home, ...loans].map((asset) => assetValue(asset, now, now)));
}

export async function readFinancialState(
  host: ReportsHost,
  wealth: Wealth,
): Promise<FinancialState> {
  const { accounts, settings, now } = wealth;
  const ids = accounts.map(({ id }) => id);
  const [current, lastYear, yearAgo, thisYear, lastMonths, own] = await Promise.all([
    snapshot(host, wealth, now),
    snapshot(host, wealth, yearEnd(yearOf(now) - 1)),
    snapshot(host, wealth, yearBefore(now)),
    readPeriod(host, settings, ids, { from: yearStart(yearOf(now)), to: now }),
    readPeriod(host, settings, ids, { from: addDays(yearBefore(now), 1), to: now }),
    readOwnTransfers(host, accounts, settings, { from: yearStart(yearOf(now)), to: now }),
  ]);
  const inGroup = (group: AccountGroup) =>
    accounts.filter((account) => groupOf(account, settings) === group);

  /** Shares and funds one by one, and a cash account as a single line with its name. */
  const positionsOf = async (group: AccountGroup): Promise<Position[]> => {
    const positions: Position[] = [];
    for (const account of inGroup(group)) {
      const held = wealth.holdings.get(account.id);
      if (!held) {
        const { value, contributed } = await accountValue(host, wealth, account, now);
        // What was put in a savings insurance is its cost; money in an account has none.
        const cost = group === "Previsión" ? { cost: contributed } : {};
        positions.push({ name: account.name, value, ...cost });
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
                sector: sectorOf(holding),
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
    yearAgo,
    causes: causesOf(lastYear, current, {
      income: thisYear.income,
      outflow: thisYear.outflow,
      extraordinaryIncome: total(thisYear.extraordinaryIncome),
      extraordinaryExpenses: total(thisYear.extraordinaryExpenses),
      own: total(own),
    }),
    extraordinaryDays: [...thisYear.extraordinaryIncome, ...thisYear.extraordinaryExpenses]
      .map(({ day }) => day)
      .sort(),
    monthlyExpenses: lastMonths.outflow / 12,
    home: homeOf(wealth),
    debts: [
      ...accounts.filter(
        ({ id }) => !isNothing(sum((wealth.cards.get(id) ?? []).map(({ value }) => value))),
      ),
      ...wealth.assets
        .filter((asset) => asset.group === "Deudas" && !isNothing(assetValue(asset, now, now)))
        .map(({ holding }) => holding),
    ].map(({ name }) => name),
    cash: await positionsOf("Cuentas"),
    shares,
    locked: split(shares).filter(({ day }) => day),
    bills: split(await positionsOf("Letras")),
    pensions: await positionsOf("Previsión"),
    goods: goodsOn(wealth.assets, now),
  };
}
