import {
  INVESTED,
  causesOf,
  gainOf,
  readOwnTransfers,
  type Causes,
  type InvestedGroup,
} from "./causes";
import { addDays, daysBetween, monthEnd, yearEnd, yearOf, yearStart, type Day } from "./dates";
import { mapLimited, type ReportsHost } from "./host";
import { loanInterest, loanStart } from "./loans";
import { groupOf, sum } from "./settings";
import { total } from "./spending";
import {
  assetValue,
  readClosings,
  snapshot,
  type Asset,
  type Snapshot,
  type Wealth,
} from "./wealth";
import { readYears, type YearTotals } from "./year";

/** What happened to a loan in a year. */
export interface LoanYear {
  name: string;
  /** What was owed when the year began, and what was lent during it. */
  owed: number;
  lent: number;
  paid: number;
  /** The part of `paid` that was interest. Unknown when Wealthfolio does not work it out. */
  interest?: number;
  /** What was still owed at its end. */
  left: number;
}

/** What happened to the wealth in a year, and why. */
export interface YearChange {
  year: number;
  before: Snapshot;
  closing: Snapshot;
  totals: YearTotals;
  causes: Causes;
  gains: Record<InvestedGroup, number>;
  /** What each group won for each euro there was in it. Unknown when there was nothing. */
  returns: Record<InvestedGroup, number | undefined>;
  /** How many months the year has had: twelve, or fewer while it goes on. */
  months: number;
  /** The spending in the categories the user said have to be paid in any case. */
  fixed: number;
  loans: LoanYear[];
}

/** The wealth at the end of a month, in three parts that make it whole. */
export interface MonthEnd {
  day: Day;
  /** The accounts less the cards and the debts of nothing in particular. */
  money: number;
  invested: number;
  /** Houses, vehicles and the rest, less what is owed on them. */
  goods: number;
  total: number;
}

export interface Evolution {
  changes: YearChange[];
  /** From the end of the year before the first one until today. */
  months: MonthEnd[];
  /** The categories the user said have to be paid in any case. */
  fixed: string[];
}

interface Contribution {
  day: Day;
  amount: number;
}

/** The money that reached or left a group each day, whatever account it is in. */
async function readFlows(
  host: ReportsHost,
  { accounts, settings }: Wealth,
  group: InvestedGroup,
  range: { from: Day; to: Day },
): Promise<Contribution[]> {
  const holding = accounts.filter((account) => groupOf(account, settings) === group);
  const byDay = new Map<Day, number>();
  await mapLimited(holding, async ({ id }) => {
    const valuations = await host.portfolio.getHistoricalValuations(
      { type: "account", accountId: id },
      range.from,
      range.to,
    );
    let previous: number | undefined;
    for (const { valuationDate: day, netContributionBase } of valuations.sort((a, b) =>
      a.valuationDate.localeCompare(b.valuationDate),
    )) {
      const now = Number(netContributionBase);
      // An account that starts later starts from nothing.
      const change = now - (previous ?? (day === range.from ? now : 0));
      if (change !== 0) byDay.set(day, (byDay.get(day) ?? 0) + change);
      previous = now;
    }
  });
  return [...byDay].map(([day, amount]) => ({ day, amount }));
}

/**
 * What was won for each euro there was: what there was at the beginning and what
 * was added, each for the part of the period it was there. It is the modified Dietz
 * method, and gives the same as Wealthfolio's money-weighted return.
 */
export function returnOn(
  gain: number,
  start: number,
  flows: Contribution[],
  from: Day,
  to: Day,
): number | undefined {
  const days = daysBetween(from, to);
  const base =
    start +
    sum(
      flows
        .filter(({ day }) => day > from && day <= to)
        // What arrives counts from that morning, and what leaves until that night.
        .map(({ day, amount }) => (amount * (daysBetween(day, to) + (amount > 0 ? 1 : 0))) / days),
    );
  return base >= 1 ? gain / base : undefined;
}

export function monthEndOf(closing: Snapshot): MonthEnd {
  const { day, groups, loans, total: all } = closing;
  const goods = sum(
    (["Inmuebles", "Vehículo", "Otros bienes"] as const).map((group) => groups[group] - loans[group]),
  );
  const invested = sum(INVESTED.map((group) => groups[group]));
  return { day, money: all - goods - invested, invested, goods, total: all };
}

/** The last day of every month from the end of `firstYear - 1` until today, which ends the list. */
export function monthEnds(firstYear: number, now: Day): Day[] {
  const days = [yearEnd(firstYear - 1)];
  for (let year = firstYear; year <= yearOf(now); year += 1) {
    for (let month = 0; month < 12; month += 1) {
      const day = monthEnd(year, month);
      if (day >= now) return [...days, now];
      days.push(day);
    }
  }
  return [...days, now];
}

/** The months a year has had until `day`: twelve when it is over. */
export const monthsIn = (year: number, day: Day): number =>
  (12 * (daysBetween(yearStart(year), day) + 1)) /
  (daysBetween(yearStart(year), yearEnd(year)) + 1);

/** What was owed on a loan, lent, paid and left between two days; nothing if it was not there. */
export function loanYear(asset: Asset, from: Day, to: Day, now: Day): LoanYear | undefined {
  const { metadata, name } = asset.holding;
  const start = loanStart(metadata, asset.known);
  const lent = start && start.day > from && start.day <= to ? start.value : 0;
  const owed = -assetValue(asset, from, now);
  const left = -assetValue(asset, to, now);
  if (owed + lent < 0.005 && left < 0.005) return undefined;
  const interest = loanInterest(metadata, asset.known, from, to);
  return { name, owed, lent, left, interest, paid: owed + lent - left + (interest ?? 0) };
}

/** What was owed on each loan, lent, paid and left in a year. */
function loansIn({ assets, now }: Wealth, from: Day, to: Day): LoanYear[] {
  return assets
    .filter(({ group }) => group === "Deudas")
    .flatMap((asset) => loanYear(asset, from, to, now) ?? []);
}

export async function readEvolution(
  host: ReportsHost,
  wealth: Wealth,
  firstYear: number,
): Promise<Evolution> {
  const { accounts, settings, now } = wealth;
  const ids = accounts.map(({ id }) => id);
  const closings = await readClosings(host, wealth, firstYear);
  const flowRange = { from: addDays(yearStart(firstYear), -1), to: now };
  const known = new Map(closings.map((closing) => [closing.day, closing]));
  const [years, own, flows, others] = await Promise.all([
    readYears(host, settings, ids, firstYear, now),
    readOwnTransfers(host, accounts, settings, { from: yearStart(firstYear), to: now }),
    Promise.all(INVESTED.map((group) => readFlows(host, wealth, group, flowRange))),
    mapLimited(
      monthEnds(firstYear, now).filter((day) => !known.has(day)),
      (day) => snapshot(host, wealth, day),
      2,
    ),
  ]);
  for (const other of others) known.set(other.day, other);
  const flowsOf = Object.fromEntries(INVESTED.map((group, index) => [group, flows[index]])) as Record<
    InvestedGroup,
    Contribution[]
  >;

  const changes = closings.slice(1).map((closing, index): YearChange => {
    const before = closings[index];
    const year = yearOf(closing.day);
    const totals = years[index];
    const gains = {
      Acciones: gainOf("Acciones", before, closing),
      Letras: gainOf("Letras", before, closing),
      Previsión: gainOf("Previsión", before, closing),
    };
    const returnOf = (group: InvestedGroup) =>
      returnOn(gains[group], before.groups[group], flowsOf[group], before.day, closing.day);
    return {
      year,
      before,
      closing,
      totals,
      causes: causesOf(before, closing, {
        ...totals,
        own: total(own.filter(({ day }) => yearOf(day) === year)),
      }),
      gains,
      returns: {
        Acciones: returnOf("Acciones"),
        Letras: returnOf("Letras"),
        Previsión: returnOf("Previsión"),
      },
      months: monthsIn(year, closing.day),
      fixed: sum(settings.fixed.map((name) => totals.categories.get(name) ?? 0)),
      loans: loansIn(wealth, before.day, closing.day),
    };
  });
  return {
    changes,
    months: [...known.values()].sort((a, b) => a.day.localeCompare(b.day)).map(monthEndOf),
    fixed: settings.fixed,
  };
}
