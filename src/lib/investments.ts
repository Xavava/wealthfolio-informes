import type { Account, ActivityDetails } from "@wealthfolio/addon-sdk";
import { addDays, localDay, monthIndex, type Day } from "./dates";
import {
  amountsOf,
  isInSpending,
  mapLimited,
  readAccounts,
  readActivities,
  type ReportsHost,
} from "./host";
import { groupOf, isCash, type Settings } from "./settings";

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

const isInvestment = (account: Account, settings: Settings): boolean =>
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

/** The money that goes from the accounts in Spending to the investments, and back. */
async function readFlows(
  host: ReportsHost,
  accounts: Account[],
  investing: Account[],
  range: Range,
): Promise<Pick<Investments, "put" | "back">> {
  const transfers = await readActivities(
    host,
    investing.map(({ id }) => id),
    { from: addDays(range.from, -MARGIN), to: addDays(range.to, MARGIN) },
    ["TRANSFER_IN", "TRANSFER_OUT"],
  );
  const isInvesting = new Set(investing.map(({ id }) => id));
  const pairs = await mapLimited(transfers, ({ id }) => host.activities.getTransferPair(id));
  const halves = pairs
    .flatMap((pair) =>
      pair
        ? [
            { ...pair.transferOut, leaves: true },
            { ...pair.transferIn, leaves: false },
          ]
        : [],
    )
    .filter(({ accountId }) => !isInvesting.has(accountId));

  const known = new Set(accounts.map(({ id }) => id));
  const others = [...new Set(halves.map(({ accountId }) => accountId))].filter((id) =>
    known.has(id),
  );
  // Wealthfolio only follows the money of these, and the report has to agree with it.
  const followed = await mapLimited(others, (id) => isInSpending(host, id, range));
  const included = new Set(others.filter((_, index) => followed[index]));

  const put = new Array<number>(12).fill(0);
  const back = new Array<number>(12).fill(0);
  for (const { accountId, leaves, activityDate, amount } of halves) {
    const day = localDay(activityDate);
    if (!included.has(accountId) || day < range.from || day > range.to) continue;
    (leaves ? put : back)[monthIndex(day)] += Number(amount ?? 0);
  }
  return { put, back };
}

export async function readInvestments(
  host: ReportsHost,
  settings: Settings,
  range: Range,
  before: Range,
): Promise<Investments> {
  const accounts = await readAccounts(host);
  const investing = accounts.filter((account) => isInvestment(account, settings));
  const ids = investing.map(({ id }) => id);
  const [current, previous, flows] = await Promise.all([
    readActivities(host, ids, range),
    readActivities(host, ids, before),
    readFlows(host, accounts, investing, range),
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
