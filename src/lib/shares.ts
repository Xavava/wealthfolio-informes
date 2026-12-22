import type { Account, ActivityDetails } from "@wealthfolio/addon-sdk";
import { daysBetween, localDay, yearEnd, yearOf, type Day } from "./dates";
import {
  amountsOf,
  mapLimited,
  readAccounts,
  readActivities,
  requireEuros,
  type ReportsHost,
} from "./host";
import { valueOn, type KnownValue } from "./loans";
import { groupOf, isCash, sum, type Settings } from "./settings";
import { sectorOf } from "./wealth";

/** A movement that changes how many shares there are, or what they have cost. */
export interface Operation {
  day: Day;
  what:
    | "Compra"
    | "Venta"
    | "Acciones gratuitas"
    | "Dividendo en acciones"
    | "Devolución de capital"
    | "División de acciones"
    | "Comisión o impuesto"
    | "Cambia de cuenta"
    | "Llegan de fuera"
    | "Salen fuera";
  account: string;
  /** Negative when they leave. */
  units: number;
  price: number;
  /** Commissions and taxes, already in `cash`. */
  charges: number;
  /** What it added to the money, or took from it. */
  cash: number;
  /** The units there were after it. */
  left: number;
  /** What had been paid until then, less what had come from selling. */
  put: number;
  /** What the ones there were after it had cost. */
  cost: number;
  /** How many shares of now is one of then: 2 before one was divided into two. */
  split: number;
}

/** What a share paid in a year. `inKind` came in more shares, and the rest in money. */
export interface DividendYear {
  year: number;
  count: number;
  gross: number;
  fee: number;
  tax: number;
  net: number;
  inKind: number;
}

export interface CashFlow {
  day: Day;
  amount: number;
  /** Dividends, capital given back, commissions: money it gave or took, not money put in it. */
  income?: boolean;
}

/** What the movements of one investment say, before knowing what it is worth. */
export interface History {
  units: number;
  /** What the ones there are now have cost, the first ones bought being the first ones sold. */
  cost: number;
  /** What was won or lost with the ones sold. */
  sold: number;
  returned: number;
  /** Commissions and taxes by what they were charged for. */
  charges: { trading: number; dividends: number; other: number; taxes: number };
  /** The ones that are in no other movement, so they have to be taken away from what was won. */
  apart: number;
  operations: Operation[];
  dividends: DividendYear[];
  flows: CashFlow[];
}

const IN_KIND = new Set(["DRIP", "DIVIDEND_IN_KIND", "STAKING_REWARD"]);
const NONE = 1e-9;

/**
 * Follows one investment through all the accounts, from its oldest movement.
 * `inside` has the transfers between two of those accounts, which change nothing.
 */
export function follow(activities: ActivityDetails[], inside: ReadonlySet<string>): History {
  const lots: { units: number; cost: number }[] = [];
  const charges = { trading: 0, dividends: 0, other: 0, taxes: 0 };
  const operations: Operation[] = [];
  const years = new Map<number, DividendYear>();
  const flows: CashFlow[] = [];
  let sold = 0;
  let returned = 0;
  let apart = 0;
  let put = 0;

  const unitsNow = () => sum(lots.map(({ units }) => units));
  const costNow = () => sum(lots.map(({ cost }) => cost));
  const add = (units: number, cost: number) => {
    if (units > 0) lots.push({ units, cost });
  };
  /** Takes the oldest ones, and says what they had cost. */
  const take = (wanted: number): number => {
    let left = wanted;
    let cost = 0;
    while (left > NONE && lots.length > 0) {
      const [lot] = lots;
      const part = Math.min(1, left / lot.units);
      cost += lot.cost * part;
      left -= lot.units * part;
      if (part === 1) lots.shift();
      else Object.assign(lot, { units: lot.units * (1 - part), cost: lot.cost * (1 - part) });
    }
    return cost;
  };

  for (const activity of activities) {
    const { activityType: type, subtype } = activity;
    const { net, fee, tax, gross } = amountsOf(activity);
    const units = Math.abs(Number(activity.quantity ?? 0));
    const price = Number(activity.unitPrice ?? 0);
    const day = localDay(activity.date);
    const record = (what: Operation["what"], change: Partial<Operation> = {}) =>
      operations.push({
        day,
        what,
        account: activity.accountName,
        units: 0,
        price: 0,
        charges: 0,
        cash: 0,
        split: 1,
        ...change,
        left: unitsNow(),
        put,
        cost: costNow(),
      });
    const dividend = (values: Partial<DividendYear>) => {
      const year = yearOf(day);
      const row = years.get(year) ?? {
        year,
        count: 0,
        gross: 0,
        fee: 0,
        tax: 0,
        net: 0,
        inKind: 0,
      };
      row.count += 1;
      for (const key of ["gross", "fee", "tax", "net", "inKind"] as const)
        row[key] += values[key] ?? 0;
      years.set(year, row);
    };

    if (type === "BUY") {
      add(units, net);
      put += net;
      charges.trading += fee + tax;
      flows.push({ day, amount: -net });
      const what = net === 0 ? "Acciones gratuitas" : "Compra";
      record(what, { units, price, charges: fee + tax, cash: -net });
    } else if (type === "SELL") {
      sold += net - take(units);
      put -= net;
      charges.trading += fee + tax;
      flows.push({ day, amount: net });
      record("Venta", { units: -units, price, charges: fee + tax, cash: net });
    } else if (subtype && IN_KIND.has(subtype)) {
      add(units, net);
      dividend({ inKind: net });
      record("Dividendo en acciones", { units, price });
    } else if (type === "DIVIDEND" && subtype === "RETURN_OF_CAPITAL" && lots.length > 0) {
      // Wealthfolio takes it away from what they cost, shared out among all of them.
      const all = unitsNow();
      for (const lot of lots) lot.cost -= (net * lot.units) / all;
      returned += net;
      flows.push({ day, amount: net, income: true });
      record("Devolución de capital", { cash: net });
    } else if (type === "DIVIDEND" || type === "INTEREST") {
      charges.dividends += fee;
      charges.taxes += tax;
      flows.push({ day, amount: net, income: true });
      dividend({ gross, fee, tax, net });
    } else if (type === "FEE" || type === "TAX") {
      if (type === "FEE") charges.other += net;
      else charges.taxes += net;
      apart += net;
      flows.push({ day, amount: -net, income: true });
      record("Comisión o impuesto", { charges: net, cash: -net });
    } else if (type === "SPLIT" && net > 0) {
      const before = unitsNow();
      for (const lot of lots) lot.units *= net;
      for (const operation of operations) operation.split *= net;
      record("División de acciones", { units: unitsNow() - before });
    } else if (type === "TRANSFER_IN" && inside.has(activity.id)) {
      record("Cambia de cuenta");
    } else if (type === "TRANSFER_IN") {
      // They count as if they had been bought that day for what they had cost.
      const cost = net || units * price;
      add(units, cost);
      put += cost;
      flows.push({ day, amount: -cost });
      record("Llegan de fuera", { units, price });
    } else if (type === "TRANSFER_OUT" && !inside.has(activity.id)) {
      const cost = take(units);
      put -= cost;
      flows.push({ day, amount: cost });
      record("Salen fuera", { units: -units });
    }
  }
  return {
    units: unitsNow(),
    cost: costNow(),
    sold,
    returned,
    charges,
    apart,
    operations,
    dividends: [...years.values()].sort((a, b) => a.year - b.year),
    flows,
  };
}

/**
 * The yearly return that makes all the money put in and taken out come to nothing,
 * counting the days each amount was there. Unknown when there is none.
 */
export function yearlyReturn(flows: CashFlow[]): number | undefined {
  const first = flows.map(({ day }) => day).sort()[0];
  const terms = flows.map(({ day, amount }) => [daysBetween(first, day) / 365.25, amount]);
  const left = (rate: number) => sum(terms.map(([years, amount]) => amount / (1 + rate) ** years));
  let low = -0.99;
  let high = 50;
  if (!(left(low) * left(high) < 0)) return undefined;
  const sign = Math.sign(left(low));
  for (let step = 0; step < 100; step += 1) {
    const middle = (low + high) / 2;
    if (Math.sign(left(middle)) === sign) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

/** The movements of each investment in the accounts of «Acciones», whatever account it was in. */
async function readByAsset(
  host: ReportsHost,
  accounts: Account[],
  settings: Settings,
  now: Day,
): Promise<Map<string, ActivityDetails[]>> {
  const ids = shareAccounts(accounts, settings).map(({ id }) => id);
  const byAsset = new Map<string, ActivityDetails[]>();
  for (const activity of await readActivities(host, ids, { to: now })) {
    const { assetId } = activity;
    if (assetId) byAsset.set(assetId, [...(byAsset.get(assetId) ?? []), activity]);
  }
  return byAsset;
}

const shareAccounts = (accounts: Account[], settings: Settings) =>
  accounts.filter((account) => !isCash(account) && groupOf(account, settings) === "Acciones");

const nameOf = (activities: ActivityDetails[]): string => {
  const { assetName, assetSymbol } = activities.at(-1)!;
  return assetName || assetSymbol || "Una inversión";
};

/** An investment the report can have, and whether there is any left. */
export interface ListedShare {
  asset: string;
  name: string;
  held: boolean;
}

/** The ones there are first, and then the ones that were sold. */
const listOf = (byAsset: Map<string, ActivityDetails[]>): ListedShare[] =>
  [...byAsset]
    .map(([asset, activities]) => ({
      asset,
      name: nameOf(activities),
      // A transfer between two accounts leaves the same units, linked or not.
      held: follow(activities, new Set()).units > NONE,
    }))
    .sort((a, b) => Number(b.held) - Number(a.held) || a.name.localeCompare(b.name, "es"));

export const listShares = async (
  host: ReportsHost,
  accounts: Account[],
  settings: Settings,
  now: Day,
): Promise<ListedShare[]> => listOf(await readByAsset(host, accounts, settings, now));

export interface Share extends Omit<History, "flows"> {
  asset: string;
  name: string;
  since: Day;
  /** Where they have been, in order. */
  accounts: string[];
  price: KnownValue;
  value: number;
  /** What the ones there are now have gone up since they were bought. */
  rise: number;
  /** Without commissions nor taxes. */
  paid: number;
  inKind: number;
  total: number;
  /** For each year, on average. */
  yearly?: number;
  /** Every price there was while having them, in units of now. */
  prices: KnownValue[];
  /** In Spanish, when Wealthfolio has one. */
  sector?: string;
  years: ShareYear[];
}

/** What a share did in a year: from the end of the one before, or from when it was bought. */
export interface ShareYear {
  year: number;
  /** What they were worth at its start and at its end, or today for this one. */
  start: number;
  end: number;
  /** What they rose or fell, with what they paid, less commissions and taxes: adds up to `total`. */
  gain: number;
  /** Unknown when most were bought that year: with so little time, it soars. */
  rate?: number;
  /** In money and in shares, before commissions and taxes. */
  dividends: number;
  /** What the ones there were at its end had cost. */
  cost: number;
}

type Figures = Pick<
  Share,
  | "cost"
  | "value"
  | "rise"
  | "paid"
  | "inKind"
  | "sold"
  | "returned"
  | "apart"
  | "total"
  | "yearly"
  | "charges"
>;

export interface SharesReport {
  now: Day;
  shares: Share[];
  total: Figures;
  closings: { day: Day; value: number; put: number }[];
  /** The ones the user left out. */
  without: string[];
  /** The ones whose movements do not give the units there are, so their figures may be wrong. */
  doubtful: string[];
}

/** What the shares have won, one by one. `chosen` has the ids of the ones to show. */
export async function readShares(
  host: ReportsHost,
  settings: Settings,
  now: Day,
  chosen?: ReadonlySet<string>,
): Promise<SharesReport> {
  const accounts = await readAccounts(host);
  const byAsset = await readByAsset(host, accounts, settings, now);
  const listed = listOf(byAsset);
  const wanted = listed.filter(({ asset, held }) => (chosen ? chosen.has(asset) : held));
  if (wanted.length === 0) {
    throw new Error(
      chosen
        ? "Elige al menos un valor."
        : "No hay ninguna acción en las cuentas del grupo «Acciones». El grupo de cada cuenta se elige en los Ajustes.",
    );
  }

  const ofShares = new Set(shareAccounts(accounts, settings).map(({ id }) => id));
  const [read, held] = await Promise.all([
    mapLimited(wanted, async ({ asset, name }) => {
      const activities = byAsset.get(asset)!;
      requireEuros(activities.map(({ currency }) => ({ name, currency })));
      const transfers = activities.filter(({ activityType }) =>
        activityType.startsWith("TRANSFER"),
      );
      const pairs = await mapLimited(transfers, ({ id }) => host.activities.getTransferPair(id));
      const inside = new Set(
        pairs.flatMap((pair) =>
          pair &&
          ofShares.has(pair.transferOut.accountId) &&
          ofShares.has(pair.transferIn.accountId)
            ? [pair.transferOut.id, pair.transferIn.id]
            : [],
        ),
      );
      return readShare(host, asset, name, activities, inside, now);
    }),
    mapLimited([...ofShares], (accountId) =>
      host.portfolio.getHoldings({ type: "account", accountId }),
    ),
  ]);
  for (const holding of held.flat()) {
    const sector = sectorOf(holding);
    const share = read.find(({ share: { asset } }) => asset === holding.instrument?.id);
    if (share && sector) share.share.sector = sector;
  }

  const units = new Map<string, number>();
  for (const { instrument, quantity } of held.flat()) {
    if (instrument) units.set(instrument.id, (units.get(instrument.id) ?? 0) + Number(quantity));
  }
  const shares = read
    .map(({ share }) => share)
    .sort((a, b) => b.value - a.value || b.total - a.total);
  return {
    now,
    shares,
    total: addUp(
      shares,
      read.flatMap(({ flows }) => flows),
    ),
    closings: closingsOf(shares, now),
    without: listed.filter((item) => item.held && !wanted.includes(item)).map(({ name }) => name),
    doubtful: shares
      .filter((share) => Math.abs(share.units - (units.get(share.asset) ?? 0)) > 1e-4)
      .map(({ name }) => name),
  };
}

async function readShare(
  host: ReportsHost,
  asset: string,
  name: string,
  activities: ActivityDetails[],
  inside: ReadonlySet<string>,
  now: Day,
): Promise<{ share: Share; flows: CashFlow[] }> {
  const history = follow(activities, inside);
  // The market's prices are already in units of now; the ones the user writes down are not.
  if (activities.at(-1)!.assetQuoteMode === "MANUAL") {
    for (const operation of history.operations) operation.split = 1;
  }
  const quotes = await host.quotes.getHistory(asset);
  requireEuros(quotes.map(({ currency }) => ({ name, currency })));
  const known = quotes
    .map(({ timestamp, close }) => ({ day: timestamp.slice(0, 10), value: Number(close) }))
    .filter(({ day }) => day <= now)
    .sort((a, b) => a.day.localeCompare(b.day));
  const price = known.at(-1);
  if (!price) throw new Error(`Falta la cotización de «${name}».`);

  const since = localDay(activities[0].date);
  const before = valueOn(known, since);
  const [first] = history.operations;
  const prices = known.filter(({ day }) => day >= since);
  // Wealthfolio may not know the price of the first days: until then, what was paid.
  if (prices[0]?.day !== since) {
    prices.unshift({
      day: since,
      value: before?.value ?? (first ? first.price / first.split : price.value),
    });
  }

  const { units, cost, dividends } = history;
  const value = units * price.value;
  const paid = sum(dividends.map(({ net }) => net));
  const inKind = sum(dividends.map((year) => year.inKind));
  const flows = [...history.flows, { day: now, amount: value }];
  const share = {
    ...history,
    asset,
    name,
    since,
    accounts: [...new Set(history.operations.map(({ account }) => account))],
    price,
    prices,
    value,
    rise: value - cost,
    paid,
    inKind,
    total: value - cost + history.sold + paid + inKind - history.apart,
    yearly: yearlyReturn(flows),
  };
  return { share: { ...share, years: yearsOf(share, history.flows, now) }, flows };
}

/** With less than this at the start of a year, compared with its end, its return says little. */
const SETTLED = 0.25;

function yearsOf(
  share: Omit<Share, "years">,
  flows: CashFlow[],
  now: Day,
): ShareYear[] {
  const { operations, prices, dividends, since } = share;
  const worth = (day: Day) => {
    const last = lastOperation(operations, day);
    return last ? last.left * last.split * (valueOn(prices, day)?.value ?? 0) : 0;
  };
  const years: ShareYear[] = [];
  for (let year = yearOf(since); year <= yearOf(now); year += 1) {
    const from = yearEnd(year - 1);
    const to = year === yearOf(now) ? now : yearEnd(year);
    const inside = flows.filter(({ day }) => day > from && day <= to);
    const [start, end] = [worth(from), worth(to)];
    const span = daysBetween(from, to);
    // Money put in counts for the days it was there; what was taken out, for the days it was not.
    const base =
      start -
      sum(
        inside
          .filter(({ income }) => !income)
          .map(({ day, amount }) => (amount * daysBetween(day, to)) / span),
      );
    const gain = end - start + sum(inside.map(({ amount }) => amount));
    const paid = dividends.find((row) => row.year === year);
    const settled = start >= SETTLED * Math.max(start, end) && base >= 1;
    if (isNothingAt(start) && isNothingAt(end) && inside.length === 0) continue;
    years.push({
      year,
      start,
      end,
      gain,
      rate: settled ? gain / base : undefined,
      dividends: paid ? paid.gross + paid.inKind : 0,
      cost: lastOperation(operations, to)?.cost ?? 0,
    });
  }
  return years;
}

const isNothingAt = (value: number) => Math.abs(value) < 0.005;

function addUp(shares: Share[], flows: CashFlow[]): Figures {
  const all = (value: (share: Share) => number) => sum(shares.map(value));
  return {
    cost: all(({ cost }) => cost),
    value: all(({ value }) => value),
    rise: all(({ rise }) => rise),
    paid: all(({ paid }) => paid),
    inKind: all(({ inKind }) => inKind),
    sold: all(({ sold }) => sold),
    returned: all(({ returned }) => returned),
    apart: all(({ apart }) => apart),
    total: all(({ total }) => total),
    charges: {
      trading: all(({ charges }) => charges.trading),
      dividends: all(({ charges }) => charges.dividends),
      other: all(({ charges }) => charges.other),
      taxes: all(({ charges }) => charges.taxes),
    },
    yearly: yearlyReturn(flows),
  };
}

/** The last operation until a day, which says what there was then. */
export const lastOperation = (operations: Operation[], day: Day): Operation | undefined =>
  operations.filter((operation) => operation.day <= day).at(-1);

function closingsOf(shares: Share[], now: Day): SharesReport["closings"] {
  const first = Math.min(...shares.map(({ since }) => yearOf(since)));
  const days = Array.from({ length: yearOf(now) - first }, (_, index) => yearEnd(first + index));
  return [...days, now].map((day) => {
    const then = shares.map(({ operations, prices }) => {
      const last = lastOperation(operations, day);
      if (!last) return { value: 0, put: 0 };
      const price = valueOn(prices, day)?.value ?? 0;
      return { value: last.left * last.split * price, put: last.put };
    });
    return {
      day,
      value: sum(then.map(({ value }) => value)),
      put: sum(then.map(({ put }) => put)),
    };
  });
}
