import type { Account, ActivityDetails, CashActivity, HostAPI } from "@wealthfolio/addon-sdk";
import { dayEnd, dayStart, localDay, today, yearOf, type Day } from "./dates";

/** The only functions of Wealthfolio the reports use: all of them just read. */
export interface ReportsHost {
  accounts: Pick<HostAPI["accounts"], "getAll">;
  portfolio: Pick<HostAPI["portfolio"], "getHoldings" | "getHolding" | "getHistoricalValuations">;
  alternativeAssets: Pick<HostAPI["alternativeAssets"], "getAll">;
  quotes: Pick<HostAPI["quotes"], "getHistory">;
  spending: Pick<HostAPI["spending"], "getReport" | "getCategories" | "searchCashActivities">;
  activities: Pick<HostAPI["activities"], "search" | "getTransferPair">;
}

const PAGE_SIZE = 500;

/** Runs `work` for every item, a few at a time, and keeps the order. */
export async function mapLimited<T, R>(
  items: readonly T[],
  work: (item: T) => Promise<R>,
  limit = 8,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** Adding up different currencies would give a wrong figure without any warning. */
export function requireEuros(items: { name: string; currency: string }[]): void {
  const other = items.find(({ currency }) => currency !== "EUR");
  if (other) {
    throw new Error(`«${other.name}» está en ${other.currency} y los informes solo admiten euros.`);
  }
}

export async function readAccounts(host: ReportsHost): Promise<Account[]> {
  const accounts = await host.accounts.getAll();
  requireEuros(accounts);
  return accounts;
}

/** Every posted movement of some accounts between two days, oldest first. */
export async function readActivities(
  host: ReportsHost,
  accountIds: string[],
  range: { from?: Day; to?: Day } = {},
  activityTypes: string[] = [],
): Promise<ActivityDetails[]> {
  if (accountIds.length === 0) return [];
  const byId = new Map<string, ActivityDetails>();
  for (let page = 0; ; page += 1) {
    const { data, meta } = await host.activities.search(
      page,
      PAGE_SIZE,
      { accountIds, activityTypes, dateFrom: range.from, dateTo: range.to },
      "",
      { id: "date", desc: false },
    );
    for (const activity of data) byId.set(activity.id, activity);
    if (data.length === PAGE_SIZE) continue;
    if (byId.size !== meta.totalRowCount) {
      throw new Error("Los movimientos han cambiado mientras se leían. Vuelve a intentarlo.");
    }
    return [...byId.values()].filter(({ status }) => !status || status === "POSTED");
  }
}

/**
 * The payee and the categories Wealthfolio has for each movement. Only accounts
 * included in Spending have them: the movements of the rest are left out.
 */
export async function readDetails(
  host: ReportsHost,
  accountIds: string[],
  { from, to }: { from: Day; to: Day },
): Promise<Map<string, CashActivity>> {
  const byId = new Map<string, CashActivity>();
  if (accountIds.length === 0) return byId;
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { items } = await host.spending.searchCashActivities({
      accountIds,
      startDate: dayStart(from),
      endDate: dayEnd(to),
      sortBy: "date",
      sortDir: "asc",
      offset,
      limit: PAGE_SIZE,
    });
    for (const item of items) byId.set(item.id, item);
    if (items.length < PAGE_SIZE) return byId;
  }
}

/** Whether Wealthfolio counts an account in Spending, given that it has movements in those days. */
export async function isInSpending(
  host: ReportsHost,
  accountId: string,
  { from, to }: { from: Day; to: Day },
): Promise<boolean> {
  const { items } = await host.spending.searchCashActivities({
    accountIds: [accountId],
    startDate: dayStart(from),
    endDate: dayEnd(to),
    sortBy: "date",
    sortDir: "asc",
    offset: 0,
    limit: 1,
  });
  return items.length > 0;
}

/** The year of the first movement there is. */
export async function readFirstYear(host: ReportsHost, accounts: Account[]): Promise<number> {
  const accountIds = accounts.map(({ id }) => id);
  const { data } = await host.activities.search(0, 1, { accountIds, activityTypes: [] }, "", {
    id: "date",
    desc: false,
  });
  return yearOf(data[0] ? localDay(data[0].date) : today());
}

/** Commissions and taxes charged on their own are just that: they have no gross amount. */
export function amountsOf(activity: ActivityDetails) {
  const { activityType: type } = activity;
  const net = Math.abs(Number(activity.amount ?? 0));
  const fee = type === "FEE" ? net : Number(activity.fee ?? 0);
  const tax = type === "TAX" ? net : Number(activity.tax ?? 0);
  const charge = type === "FEE" || type === "TAX";
  const gross = charge ? 0 : type === "BUY" ? net - fee - tax : net + fee + tax;
  return { net, fee, tax, gross };
}

const NO_CASH = new Set(["DRIP", "DIVIDEND_IN_KIND", "STAKING_REWARD"]);
const ADDS = new Set(["DEPOSIT", "TRANSFER_IN", "DIVIDEND", "INTEREST", "CREDIT", "SELL"]);
const TAKES = new Set(["WITHDRAWAL", "TRANSFER_OUT", "BUY", "FEE", "TAX"]);

/** What a movement adds to the account's cash, or takes from it. */
export function cashEffect(activity: ActivityDetails, card: boolean): number {
  const amount = Number(activity.amount ?? 0);
  if (activity.subtype && NO_CASH.has(activity.subtype)) return 0;
  // A card charges interest instead of paying it.
  if (card && activity.activityType === "INTEREST") return -amount;
  if (ADDS.has(activity.activityType)) return amount;
  return TAKES.has(activity.activityType) ? -amount : 0;
}
