import type { Account, ActivityDetails } from "@wealthfolio/addon-sdk";
import { addDays, localDay, yearEnd, yearOf, type Day } from "./dates";
import { returnOn } from "./evolution";
import { plain } from "./format";
import { amountsOf, mapLimited, readAccounts, readActivities, type ReportsHost } from "./host";
import { valueOn, type KnownValue } from "./loans";
import { groupOf, sum, type Contributor, type Settings } from "./settings";
import { follow, lastOperation, type Operation } from "./shares";
import { valuationOn } from "./wealth";

/** Money put in a product, or taken out of it when it is negative. */
interface Contribution {
  day: Day;
  amount: number;
  text: string;
  who: Contributor;
}

const MOVES = new Set(["DEPOSIT", "WITHDRAWAL", "TRANSFER_IN", "TRANSFER_OUT"]);
const LEAVES = new Set(["WITHDRAWAL", "TRANSFER_OUT"]);

/**
 * The contributions of the same kind say the same, except for their dates and
 * numbers: «Aportación de la empresa 2025» and «… 2026» are answered at once.
 */
const keyOf = (accountId: string, text: string) =>
  `${accountId} ${plain(text)
    .replace(/[^a-z\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim()}`;

/** What the text of a contribution says, until the user says something else. */
function guess(text: string): Contributor {
  if (/inicial/i.test(text)) return "before";
  return /promotor|empresa/i.test(text) ? "company" : "me";
}

function contributionOf(
  activity: ActivityDetails,
  settings: Settings,
): (Contribution & { key: string }) | undefined {
  const { activityType: type, accountId, assetId } = activity;
  if (!MOVES.has(type)) return undefined;
  const { net } = amountsOf(activity);
  // Some units that arrive from another product count for what they had cost.
  const size =
    net || (assetId ? Number(activity.quantity ?? 0) * Number(activity.unitPrice ?? 0) : 0);
  if (size === 0) return undefined;
  const text = activity.description || activity.comment || "Sin concepto";
  const key = keyOf(accountId, text);
  return {
    key,
    text,
    day: localDay(activity.date),
    amount: LEAVES.has(type) ? -size : size,
    who: settings.contributors[key] ?? guess(text),
  };
}

const pensionAccounts = (accounts: Account[], settings: Settings) =>
  accounts.filter((account) => groupOf(account, settings) === "Previsión");

/** The contributions that are answered together. */
export interface ContributionKind {
  key: string;
  account: string;
  /** The text of the last one. */
  text: string;
  count: number;
  amount: number;
  who: Contributor;
}

export async function readContributionKinds(
  host: ReportsHost,
  accounts: Account[],
  settings: Settings,
  now: Day,
): Promise<ContributionKind[]> {
  const ids = pensionAccounts(accounts, settings).map(({ id }) => id);
  const kinds = new Map<string, ContributionKind>();
  for (const activity of await readActivities(host, ids, { to: now })) {
    const contribution = contributionOf(activity, settings);
    if (!contribution || contribution.amount < 0) continue;
    const { key, text, amount, who } = contribution;
    const kind = kinds.get(key);
    kinds.set(key, {
      key,
      text,
      who,
      account: activity.accountName,
      count: (kind?.count ?? 0) + 1,
      amount: (kind?.amount ?? 0) + amount,
    });
  }
  return [...kinds.values()].sort(
    (a, b) => a.account.localeCompare(b.account, "es") || b.amount - a.amount,
  );
}

/** Who put each part of what there is. All of them together make its value. */
export interface Origin {
  before: number;
  company: number;
  me: number;
  earned: number;
  /** Negative. */
  taken: number;
}

export interface PensionYear {
  day: Day;
  value: number;
  /** The ones of that year. */
  moved: Origin;
  /** The ones until then. */
  until: Origin;
  /** What it won for each euro there was. Unknown when there was nothing. */
  yield?: number;
  /** The units there were, when it has them. */
  units?: number;
}

export interface Product {
  name: string;
  years: PensionYear[];
  /** The day of the last thing known: a price, or a movement when it has none. */
  last: Day;
  /** What a unit is worth, and what was paid for each one on average. */
  unit?: { price: KnownValue; paid: number };
}

export interface PensionReport {
  now: Day;
  products: Product[];
}

export const NOTHING: Origin = { before: 0, company: 0, me: 0, earned: 0, taken: 0 };
export const originKeys = Object.keys(NOTHING) as (keyof Origin)[];

export const addOrigins = (origins: Origin[]): Origin =>
  Object.fromEntries(
    originKeys.map((key) => [key, sum(origins.map((origin) => origin[key]))]),
  ) as unknown as Origin;

async function readUnits(host: ReportsHost, activities: ActivityDetails[], now: Day) {
  const assets = new Set(activities.map(({ assetId }) => assetId).filter(Boolean));
  if (assets.size !== 1) return undefined;
  const [asset] = assets;
  const { operations } = follow(
    activities.filter(({ assetId }) => assetId === asset),
    new Set(),
  );
  const price = (await host.quotes.getHistory(asset))
    .map(({ timestamp, close }) => ({ day: timestamp.slice(0, 10), value: Number(close) }))
    .filter(({ day }) => day <= now)
    .sort((a, b) => a.day.localeCompare(b.day))
    .at(-1);
  return price && { operations, price };
}

function unitPaid(operations: Operation[]): number {
  const bought = operations.filter(({ cash }) => cash < 0);
  return -sum(bought.map(({ cash }) => cash)) / sum(bought.map(({ units }) => units));
}

async function readProduct(
  host: ReportsHost,
  settings: Settings,
  { id, name }: Account,
  now: Day,
): Promise<Product | undefined> {
  const activities = await readActivities(host, [id], { to: now });
  if (activities.length === 0) return undefined;
  const contributions = activities.flatMap((item) => contributionOf(item, settings) ?? []);
  const held = await readUnits(host, activities, now);
  const first = localDay(activities[0].date);
  const days = Array.from({ length: yearOf(now) - yearOf(first) }, (_, index) =>
    yearEnd(yearOf(first) + index),
  );
  const values = await mapLimited([...days, now], async (day) => ({
    day,
    value: Number((await valuationOn(host, id, day))?.totalValueBase ?? 0),
  }));

  const years: PensionYear[] = [];
  for (const { day, value } of values) {
    const before = years.at(-1);
    const since = before?.day ?? "";
    const flows = contributions.filter((item) => item.day > since && item.day <= day);
    const put = (who: Contributor) =>
      sum(flows.filter((item) => item.amount > 0 && item.who === who).map(({ amount }) => amount));
    const start = before?.value ?? 0;
    const earned = value - start - sum(flows.map(({ amount }) => amount));
    const moved: Origin = {
      before: put("before"),
      company: put("company"),
      me: put("me"),
      earned,
      taken: sum(flows.filter(({ amount }) => amount < 0).map(({ amount }) => amount)),
    };
    // A product that starts in the middle of the year is measured from that day.
    const from = start > 0 ? since : flows.length > 0 ? addDays(flows[0].day, -1) : since;
    years.push({
      day,
      value,
      moved,
      until: addOrigins([before?.until ?? NOTHING, moved]),
      yield: from && from < day ? returnOn(earned, start, flows, from, day) : undefined,
      units: held && (lastOperation(held.operations, day)?.left ?? 0),
    });
  }
  return {
    name,
    years,
    last: held?.price.day ?? localDay(activities.at(-1)!.date),
    unit: held && { price: held.price, paid: unitPaid(held.operations) },
  };
}

export async function readPension(
  host: ReportsHost,
  settings: Settings,
  now: Day,
): Promise<PensionReport> {
  const accounts = pensionAccounts(await readAccounts(host), settings);
  const products = (
    await mapLimited(accounts, (account) => readProduct(host, settings, account, now))
  ).filter((product) => product !== undefined);
  if (products.length === 0) {
    throw new Error(
      "No hay ningún movimiento en las cuentas del grupo «Previsión». El grupo de cada cuenta se elige en los Ajustes.",
    );
  }
  return {
    now,
    products: products.sort((a, b) => b.years.at(-1)!.value - a.years.at(-1)!.value),
  };
}
