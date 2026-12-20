import type { Account } from "@wealthfolio/addon-sdk";
import { localDay, type Day } from "./dates";
import type { ReportsHost } from "./host";
import { isInvestment, readPairs, type Range } from "./investments";
import { sum, type AccountGroup, type Settings } from "./settings";
import type { AssetGroup, Snapshot } from "./wealth";

/** Why the wealth changed between two days. Together they make the whole change. */
export interface Causes {
  /** Income less spending, without the extraordinary ones. */
  saved: number;
  extraordinaryIncome: number;
  /** Negative. */
  extraordinaryExpenses: number;
  /** What the investments won or lost, with dividends and interest. */
  investments: number;
  /** What reached the investments without going through the user's accounts. */
  outside: number;
  /** The change in value of the things of each group, less what is owed on their loans. */
  property: number;
  vehicle: number;
  goods: number;
  /** Accounts Wealthfolio leaves out of Spending, and transfers between two years. */
  rest: number;
}

/** The groups that are an investment, and not money in an account. */
export const INVESTED = ["Acciones", "Letras", "Previsión"] as const satisfies AccountGroup[];
export type InvestedGroup = (typeof INVESTED)[number];

/** What a group of investments won between two days: what it grew without money being put in. */
export const gainOf = (group: InvestedGroup, before: Snapshot, after: Snapshot): number =>
  after.groups[group] -
  before.groups[group] -
  (after.contributed[group] - before.contributed[group]);

export interface Moved {
  income: number;
  outflow: number;
  extraordinaryIncome: number;
  extraordinaryExpenses: number;
  /** The money that went from the user's accounts to the investments, less what came back. */
  own: number;
}

export function causesOf(before: Snapshot, after: Snapshot, moved: Moved): Causes {
  const put = sum(INVESTED.map((group) => after.contributed[group] - before.contributed[group]));
  const thing = (group: AssetGroup) =>
    after.groups[group] - after.loans[group] - (before.groups[group] - before.loans[group]);
  const known = {
    saved: moved.income - moved.outflow,
    extraordinaryIncome: moved.extraordinaryIncome,
    extraordinaryExpenses: -moved.extraordinaryExpenses,
    investments: sum(INVESTED.map((group) => gainOf(group, before, after))),
    outside: put - moved.own,
    property: thing("Inmuebles"),
    vehicle: thing("Vehículo"),
    goods: thing("Otros bienes"),
  };
  return { ...known, rest: after.total - before.total - sum(Object.values(known)) };
}

/**
 * The transfers between the investments and the rest of the user's accounts, on the
 * day they reach or leave the investments. Positive when the money went to them.
 */
export async function readOwnTransfers(
  host: ReportsHost,
  accounts: Account[],
  settings: Settings,
  range: Range,
): Promise<{ day: Day; amount: number }[]> {
  const investing = new Set(
    accounts.filter((account) => isInvestment(account, settings)).map(({ id }) => id),
  );
  const pairs = await readPairs(host, [...investing], range);
  return pairs.flatMap(({ transferOut, transferIn }) => {
    const [leaves, arrives] = [transferOut, transferIn].map(({ accountId }) =>
      investing.has(accountId),
    );
    if (leaves === arrives) return [];
    const half = arrives ? transferIn : transferOut;
    return [
      {
        day: localDay(half.activityDate),
        amount: (arrives ? 1 : -1) * Number(half.amount ?? 0),
      },
    ];
  });
}
