import type { Account, ActivityDetails, CashActivity } from "@wealthfolio/addon-sdk";
import { addDays, localDay, type Day } from "./dates";
import { maskNumbers } from "./format";
import {
  cashEffect,
  mapLimited,
  readAccounts,
  readActivities,
  readDetails,
  type ReportsHost,
} from "./host";
import { isCard, isCash, sum } from "./settings";
import { cashOn } from "./wealth";

/** The kinds of movement to choose from: how one is called, and how they are called together. */
export const KINDS = {
  Ingreso: "Ingresos",
  Pago: "Pagos",
  "Traspaso interno": "Traspasos entre mis cuentas",
  Traspaso: "Otros traspasos",
  Devolución: "Devoluciones",
  Compra: "Compras",
  Venta: "Ventas",
  Dividendo: "Dividendos",
  Interés: "Intereses",
  Comisión: "Comisiones",
  Impuesto: "Impuestos",
  Otro: "Otros",
} as const;
export type Kind = keyof typeof KINDS;

const KIND_OF: Record<string, Kind> = {
  DEPOSIT: "Ingreso",
  WITHDRAWAL: "Pago",
  TRANSFER_IN: "Traspaso",
  TRANSFER_OUT: "Traspaso",
  CREDIT: "Devolución",
  BUY: "Compra",
  SELL: "Venta",
  DIVIDEND: "Dividendo",
  INTEREST: "Interés",
  FEE: "Comisión",
  TAX: "Impuesto",
};

export interface Move {
  day: Day;
  /** 14:05 */
  time: string;
  account: Account;
  kind: Kind;
  concept: string;
  /** The rest of the bank's text. */
  detail: string;
  payee: string;
  /** With their path: «Alimentación / Supermercado». */
  categories: string[];
  /** What the user wrote about it. */
  note: string;
  /** What it adds to the account's cash, or takes from it. */
  amount: number;
  /** The account's cash after it. */
  balance: number;
  /** Only with shares and the like. */
  asset: string;
  quantity: number;
  price: number;
  gross: number;
  fee: number;
  tax: number;
}

export interface AccountStatement {
  account: Account;
  /** Every movement of the period, whatever is shown of them. */
  moves: Move[];
  opening: number;
  closing: number;
  /** What the movements lack to reach the closing balance Wealthfolio has. */
  gap: number;
}

export interface Statement {
  from: Day;
  to: Day;
  accounts: AccountStatement[];
}

/** Shares, funds and the like: its movements have a quantity and a price. */
export const isInvesting = (account: Account): boolean => !isCash(account) && !isCard(account);

/** «Panadería · Compra con tarjeta» goes as a name and the rest; so does «Panadería // Compra». */
function splitText(text: string): [string, string] {
  const clean = maskNumbers(text.replace(/\s+/g, " ").trim());
  for (const separator of [" · ", " // "]) {
    const at = clean.indexOf(separator);
    if (at > 0) return [clean.slice(0, at), clean.slice(at + separator.length)];
  }
  return [clean, ""];
}

function toMove(
  activity: ActivityDetails,
  account: Account,
  counterpart: string | undefined,
  details: CashActivity | undefined,
  categoryPaths: Map<string, string>,
): Omit<Move, "balance"> {
  const type = activity.activityType;
  const amount = cashEffect(activity, isCard(account));
  const net = Math.abs(Number(activity.amount ?? 0));
  // Commissions and taxes charged on their own go to their column, like the rest.
  const fee = type === "FEE" ? net : Number(activity.fee ?? 0);
  const tax = type === "TAX" ? net : Number(activity.tax ?? 0);
  const gross = type === "BUY" ? net - fee - tax : net + fee + tax;

  const asset = activity.assetName || activity.assetSymbol || "";
  const text = activity.description || activity.comment || "";
  let [concept, detail] = splitText(text);
  if (counterpart) {
    concept = `Traspaso ${type === "TRANSFER_OUT" ? "a" : "de"} ${counterpart}`;
    detail = splitText(text)[0];
  } else if (asset && isInvesting(account)) {
    concept = asset;
    detail = splitText(text)[0];
  }
  const note = maskNumbers(activity.comment ?? "");
  // A movement shared out has the categories of its parts.
  const assigned = details?.splits.length ? details.splits : (details?.assignments ?? []);
  return {
    day: localDay(activity.date),
    time: new Date(activity.date).toLocaleTimeString("es-ES", {
      hour: "2-digit",
      minute: "2-digit",
    }),
    account,
    kind: counterpart ? "Traspaso interno" : (KIND_OF[type] ?? "Otro"),
    concept: concept || KIND_OF[type] || "Movimiento",
    detail,
    payee: details?.payee?.name ?? "",
    categories: [
      ...new Set(assigned.flatMap(({ categoryId }) => categoryPaths.get(categoryId) ?? [])),
    ],
    note: note === maskNumbers(text) ? "" : note,
    amount,
    asset,
    quantity: Number(activity.quantity ?? 0),
    price: Number(activity.unitPrice ?? 0),
    // It only says something when it is not the same as the amount, or there are shares.
    gross: type !== "FEE" && type !== "TAX" && (asset || fee || tax) ? gross : 0,
    fee,
    tax,
  };
}

const isTransfer = ({ activityType }: ActivityDetails) =>
  activityType === "TRANSFER_IN" || activityType === "TRANSFER_OUT";

/** The other account of every transfer linked in Wealthfolio, by movement. */
async function readCounterparts(
  host: ReportsHost,
  activities: ActivityDetails[],
  accounts: Account[],
): Promise<Map<string, string>> {
  const names = new Map(accounts.map(({ id, name }) => [id, name]));
  const counterparts = new Map<string, string>();
  await mapLimited(activities.filter(isTransfer), async ({ id }) => {
    // The other half may have been read already.
    if (counterparts.has(id)) return;
    const pair = await host.activities.getTransferPair(id);
    if (!pair) return;
    const { transferOut, transferIn } = pair;
    counterparts.set(transferOut.id, names.get(transferIn.accountId) ?? "otra cuenta");
    counterparts.set(transferIn.id, names.get(transferOut.accountId) ?? "otra cuenta");
  });
  return counterparts;
}

export async function readStatement(
  host: ReportsHost,
  request: { accountIds: ReadonlySet<string>; from: Day; to: Day },
): Promise<Statement> {
  const { from, to } = request;
  const everyAccount = await readAccounts(host);
  const accounts = everyAccount.filter(({ id }) => request.accountIds.has(id));
  const before = addDays(from, -1);

  const read = await mapLimited(accounts, async (account) => {
    const activities = await readActivities(host, [account.id], { from, to });
    // Wealthfolio does not give an add-on a card's past balance: it is all its movements.
    const opening = isCard(account)
      ? sum(
          (await readActivities(host, [account.id], { to: before })).map((activity) =>
            cashEffect(activity, true),
          ),
        )
      : await cashOn(host, account.id, before);
    const closing = isCard(account) ? undefined : await cashOn(host, account.id, to);
    return { account, activities, opening, closing };
  });
  const [counterparts, details, categories] = await Promise.all([
    readCounterparts(
      host,
      read.flatMap(({ activities }) => activities),
      everyAccount,
    ),
    readDetails(
      host,
      accounts.filter((account) => !isInvesting(account)).map(({ id }) => id),
      { from, to },
    ),
    host.spending.getCategories(),
  ]);
  const categoryPaths = new Map(categories.map(({ categoryId, path }) => [categoryId, path]));

  return {
    from,
    to,
    accounts: read.map(({ account, activities, opening, closing }) => {
      let balance = opening;
      const moves = activities.map((activity) => {
        const move = toMove(
          activity,
          account,
          counterparts.get(activity.id),
          details.get(activity.id),
          categoryPaths,
        );
        balance += move.amount;
        return { ...move, balance };
      });
      return {
        account,
        moves,
        opening,
        closing: closing ?? balance,
        gap: Math.round(((closing ?? balance) - balance) * 100) / 100,
      };
    }),
  };
}
