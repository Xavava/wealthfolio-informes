import { causesOf, gainOf, readOwnTransfers, type Causes, type InvestedGroup } from "./causes";
import { addDays, daysBetween, yearOf, yearStart, type Day } from "./dates";
import { mapLimited, type ReportsHost } from "./host";
import { groupOf, sum } from "./settings";
import { total } from "./spending";
import { readClosings, type Snapshot, type Wealth } from "./wealth";
import { readYears, type YearTotals } from "./year";

/** What happened to the wealth in a year, and why. */
export interface YearChange {
  year: number;
  before: Snapshot;
  closing: Snapshot;
  totals: YearTotals;
  causes: Causes;
  gains: Record<InvestedGroup, number>;
  /** What the shares won for each euro there was in them. Unknown when there were none. */
  shareReturn?: number;
}

interface Contribution {
  day: Day;
  amount: number;
}

/** The money that reached or left the shares each day, whatever account they are in. */
async function readShareFlows(
  host: ReportsHost,
  { accounts, settings }: Wealth,
  range: { from: Day; to: Day },
): Promise<Contribution[]> {
  const holding = accounts.filter((account) => groupOf(account, settings) === "Acciones");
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

export async function readEvolution(
  host: ReportsHost,
  wealth: Wealth,
  firstYear: number,
): Promise<YearChange[]> {
  const { accounts, settings, now } = wealth;
  const ids = accounts.map(({ id }) => id);
  const closings = await readClosings(host, wealth, firstYear);
  const [years, own, flows] = await Promise.all([
    readYears(host, settings, ids, firstYear, now),
    readOwnTransfers(host, accounts, settings, { from: yearStart(firstYear), to: now }),
    readShareFlows(host, wealth, { from: addDays(yearStart(firstYear), -1), to: now }),
  ]);
  return closings.slice(1).map((closing, index) => {
    const before = closings[index];
    const year = yearOf(closing.day);
    const totals = years[index];
    const gains = {
      Acciones: gainOf("Acciones", before, closing),
      Letras: gainOf("Letras", before, closing),
      Previsión: gainOf("Previsión", before, closing),
    };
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
      shareReturn: returnOn(gains.Acciones, before.groups.Acciones, flows, before.day, closing.day),
    };
  });
}
