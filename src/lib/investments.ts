import type { Account, ActivityDetails } from "@wealthfolio/addon-sdk";
import { addDays, localDay, monthIndex, type Day } from "./dates";
import { amountsOf, mapLimited, readActivities, type ReportsHost } from "./host";
import { groupOf, isCash, type AccountGroup, type Settings } from "./settings";

export interface Range {
  from: Day;
  to: Day;
}

/** What an investment has paid, or what it has cost to buy and sell. */
export interface Yield {
  name: string;
  kind: "Dividendos" | "Intereses" | "Comisiones";
  gross: number;
  fee: number;
  tax: number;
  net: number;
  /** The net amount in the year before. */
  previous: number;
}

export interface Trade {
  name: string;
  unitsBought: number;
  bought: number;
  unitsSold: number;
  sold: number;
}

export interface Investments {
  yields: Yield[];
  trades: Trade[];
  /** Whether some shares were sold: what was won or lost with them is not in `yields`. */
  soldShares: boolean;
  /** By month, the money that went from the accounts in Spending to investments. */
  put: number[];
  /** And what came back. */
  back: number[];
  /** All of it by where it went, also to accounts out of Spending. Negative when it came back. */
  flows: Flow[];
}

export interface Flow {
  /** A group of investments, or the name of another account. */
  group?: AccountGroup;
  name: string;
  amount: number;
}

const ORDER: Yield["kind"][] = ["Dividendos", "Intereses", "Comisiones"];
const KIND_OF: Record<string, Yield["kind"]> = {
  DIVIDEND: "Dividendos",
  INTEREST: "Intereses",
  BUY: "Comisiones",
  SELL: "Comisiones",
  FEE: "Comisiones",
  TAX: "Comisiones",
};

export const isInvestment = (account: Account, settings: Settings): boolean =>
  !["Cuentas", "Deudas"].includes(groupOf(account, settings));

const nameOf = ({ assetName, assetSymbol, accountName }: ActivityDetails): string =>
  assetName || assetSymbol || accountName;

function readYields(current: ActivityDetails[], previous: ActivityDetails[]): Yield[] {
  const rows = new Map<string, Yield>();
  const row = (activity: ActivityDetails, kind: Yield["kind"]) => {
    // What it costs to trade goes in one row: it is little money in many movements.
    const name = kind === "Comisiones" ? "Compras y ventas" : nameOf(activity);
    const key = `${kind} ${name}`;
    if (!rows.has(key)) {
      rows.set(key, { name, kind, gross: 0, fee: 0, tax: 0, net: 0, previous: 0 });
    }
    return rows.get(key)!;
  };
  const netOf = (activity: ActivityDetails, kind: Yield["kind"]) => {
    const { net, fee, tax } = amountsOf(activity);
    return kind === "Comisiones" ? -(fee + tax) : net;
  };
  for (const activity of current) {
    const kind = KIND_OF[activity.activityType];
    if (!kind) continue;
    const { gross, fee, tax } = amountsOf(activity);
    const values = row(activity, kind);
    if (kind !== "Comisiones") values.gross += gross;
    values.fee += fee;
    values.tax += tax;
    values.net += netOf(activity, kind);
  }
  for (const activity of previous) {
    const kind = KIND_OF[activity.activityType];
    if (kind) row(activity, kind).previous += netOf(activity, kind);
  }
  return [...rows.values()]
    .filter(({ net, previous: before }) => net !== 0 || before !== 0)
    .sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || b.net - a.net);
}

function readTrades(activities: ActivityDetails[]): Trade[] {
  const rows = new Map<string, Trade>();
  for (const activity of activities) {
    const { activityType: type } = activity;
    if (type !== "BUY" && type !== "SELL") continue;
    const name = nameOf(activity);
    const trade = rows.get(name) ?? { name, unitsBought: 0, bought: 0, unitsSold: 0, sold: 0 };
    const units = Number(activity.quantity ?? 0);
    const { net } = amountsOf(activity);
    if (type === "BUY") {
      trade.unitsBought += units;
      trade.bought += net;
    } else {
      trade.unitsSold += units;
      trade.sold += net;
    }
    rows.set(name, trade);
  }
  return [...rows.values()].sort((a, b) => b.bought + b.sold - (a.bought + a.sold));
}

/** The halves of a transfer may have different dates: these days more are read on each side. */
const MARGIN = 10;

/** The two halves of each transfer of some accounts that is linked. */
export async function readPairs(host: ReportsHost, accountIds: string[], range: Range) {
  const transfers = await readActivities(host, accountIds, range, ["TRANSFER_IN", "TRANSFER_OUT"]);
  const pairs = await mapLimited(transfers, ({ id }) => host.activities.getTransferPair(id));
  // A transfer between two of these accounts is read twice.
  const once = new Map(pairs.flatMap((pair) => (pair ? [[pair.transferOut.id, pair]] : [])));
  return [...once.values()];
}

/**
 * The money that goes from the accounts in Spending to the rest, and back.
 * `followed` has the movements of the accounts in Spending in those days: Wealthfolio
 * only counts those, and the report has to agree with it.
 */
async function readFlows(
  host: ReportsHost,
  settings: Settings,
  accounts: Account[],
  range: Range,
  followed: ReadonlySet<string>,
): Promise<Pick<Investments, "put" | "back" | "flows">> {
  const byId = new Map(accounts.map((account) => [account.id, account]));
  const pairs = await readPairs(host, [...byId.keys()], {
    from: addDays(range.from, -MARGIN),
    to: addDays(range.to, MARGIN),
  });
  const put = new Array<number>(12).fill(0);
  const back = new Array<number>(12).fill(0);
  const flows = new Map<string, Flow>();
  for (const { transferOut, transferIn } of pairs) {
    const [half, other, sign] = followed.has(transferOut.id)
      ? [transferOut, transferIn, 1]
      : [transferIn, transferOut, -1];
    const account = byId.get(other.accountId);
    if (!account || !followed.has(half.id)) continue;
    const amount = Number(half.amount ?? 0);
    const invested = isInvestment(account, settings);
    if (invested) (sign > 0 ? put : back)[monthIndex(localDay(half.activityDate))] += amount;
    const group = invested ? (groupOf(account, settings) as AccountGroup) : undefined;
    const name = group ?? account.name;
    const flow = flows.get(name) ?? { group, name, amount: 0 };
    flow.amount += sign * amount;
    flows.set(name, flow);
  }
  return {
    put,
    back,
    flows: [...flows.values()].filter(({ amount }) => Math.abs(amount) >= 0.005),
  };
}

export async function readInvestments(
  host: ReportsHost,
  settings: Settings,
  accounts: Account[],
  range: Range,
  before: Range,
  spending: { ids: ReadonlySet<string>; accounts: ReadonlySet<string> },
): Promise<Investments> {
  const investing = accounts.filter((account) => isInvestment(account, settings));
  const ids = investing.map(({ id }) => id);
  const outside = accounts.filter(({ id }) => !spending.accounts.has(id));
  const [current, previous, flows] = await Promise.all([
    readActivities(host, ids, range),
    readActivities(host, ids, before),
    readFlows(host, settings, outside, range, spending.ids),
  ]);
  const shares = new Set(
    investing
      .filter((account) => !isCash(account) && groupOf(account, settings) === "Acciones")
      .map(({ id }) => id),
  );
  return {
    yields: readYields(current, previous),
    trades: readTrades(current),
    soldShares: current.some(
      ({ activityType, accountId }) => activityType === "SELL" && shares.has(accountId),
    ),
    ...flows,
  };
}
