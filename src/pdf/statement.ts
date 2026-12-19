import { shortDate, type Day } from "../lib/dates";
import { describeShown, matches, splitCategory, type Filters } from "../lib/filters";
import { euros, number, quantity } from "../lib/format";
import { COLUMNS, sum, type ColumnId } from "../lib/settings";
import {
  isInvesting,
  type AccountStatement,
  type Kind,
  type Move,
  type Statement,
} from "../lib/statement";
import { footerFor } from "./reports";
import { Sheet, mm, type Cell, type Table } from "./sheet";

export interface StatementOptions {
  filters: Filters;
  columns: readonly ColumnId[];
  /** One list for all the accounts, or each one on its own pages. */
  joint: boolean;
}

/** In millimetres. The ones with text grow to fill the page. */
const WIDTHS: Record<ColumnId, { width: number; text?: boolean; right?: boolean }> = {
  day: { width: 17 },
  time: { width: 10 },
  account: { width: 24, text: true },
  payee: { width: 32, text: true },
  concept: { width: 56, text: true },
  kind: { width: 24 },
  category: { width: 28, text: true },
  subcategory: { width: 30, text: true },
  note: { width: 34, text: true },
  asset: { width: 38, text: true },
  quantity: { width: 13, right: true },
  price: { width: 14, right: true },
  gross: { width: 17, right: true },
  fee: { width: 15, right: true },
  tax: { width: 16, right: true },
  amount: { width: 20, right: true },
  balance: { width: 22, right: true },
};

const PORTRAIT = 178;
const LANDSCAPE = 265;

const total = (moves: Move[]) => sum(moves.map(({ amount }) => amount));
const entries = (moves: Move[]) => total(moves.filter(({ amount }) => amount > 0));
const exits = (moves: Move[]) => total(moves.filter(({ amount }) => amount < 0));
const ifAny = (value: number, format: (value: number) => string) => (value ? format(value) : "");
const unique = (values: string[]) => [...new Set(values.filter(Boolean))].join(", ");

/** «Cuenta 1 - Diaria» is «Cuenta 1» in its column, unless two would look the same. */
function shortNames(accounts: AccountStatement[]): Map<string, string> {
  const names = accounts.map(({ account }) => account.name);
  const short = names.map((name) => name.split(/ [-–—] /)[0]);
  const distinct = new Set(short).size === short.length;
  return new Map(
    accounts.map(({ account }, index) => [account.id, distinct ? short[index] : names[index]]),
  );
}

interface Layout {
  table: Table;
  width: number;
}

/** The chosen columns that have something to say about these movements. */
function layOut(moves: Move[], chosen: readonly ColumnId[], names: Map<string, string>): Layout {
  const cells: Record<ColumnId, (move: Move) => Cell> = {
    day: ({ day }) => shortDate(day),
    time: ({ time }) => time,
    account: ({ account }) => names.get(account.id) ?? account.name,
    payee: ({ payee }) => payee,
    // The share already has its own column.
    concept: ({ concept, detail, asset }) =>
      asset && chosen.includes("asset") ? "" : { text: concept, detail },
    kind: ({ kind }) => kind,
    category: ({ categories }) => unique(categories.map((path) => splitCategory(path)[0])),
    subcategory: ({ categories }) => unique(categories.map((path) => splitCategory(path)[1])),
    note: ({ note }) => note,
    asset: ({ asset }) => asset,
    quantity: (move) => ifAny(move.quantity, quantity),
    price: ({ price }) => ifAny(price, (value) => number(value, 3)),
    gross: ({ gross }) => ifAny(gross, number),
    fee: ({ fee }) => ifAny(fee, number),
    tax: ({ tax }) => ifAny(tax, number),
    amount: ({ amount }) => number(amount, 2, true),
    balance: ({ balance }) => number(balance),
  };
  const columns = (Object.keys(COLUMNS) as ColumnId[]).filter(
    (id) => chosen.includes(id) && moves.some((move) => cells[id](move) !== ""),
  );
  const natural = sum(columns.map((id) => WIDTHS[id].width));
  const text = sum(columns.map((id) => (WIDTHS[id].text ? WIDTHS[id].width : 0)));
  const page = natural <= PORTRAIT ? PORTRAIT : LANDSCAPE;
  const growth = text > 0 ? Math.max(0, page - natural) / text : 0;

  const totals: Partial<Record<ColumnId, string>> = {
    fee: number(sum(moves.map(({ fee }) => fee))),
    tax: number(sum(moves.map(({ tax }) => tax))),
    amount: number(total(moves), 2, true),
  };
  return {
    width: natural,
    table: {
      columns: columns.map((id) => ({
        title: COLUMNS[id],
        width: WIDTHS[id].width * (WIDTHS[id].text ? 1 + growth : 1),
        align: WIDTHS[id].right ? "right" : "left",
      })),
      rows: moves.map((move) => columns.map((id) => cells[id](move))),
      total: columns.map((id, index) => totals[id] ?? (index === 0 ? "Total" : "")),
      size: 7.8,
      rowHeight: mm(4.65),
    },
  };
}

function investingFigures(sheet: Sheet, moves: Move[]): void {
  const ofKind = (kind: Kind) => Math.abs(total(moves.filter((move) => move.kind === kind)));
  const figures = [
    { label: "Compras", value: ofKind("Compra") },
    { label: "Ventas", value: ofKind("Venta") },
    { label: "Dividendos cobrados", value: ofKind("Dividendo") },
    { label: "Comisiones", value: sum(moves.map(({ fee }) => fee)) },
    { label: "Impuestos", value: sum(moves.map(({ tax }) => tax)) },
  ].filter(({ value }) => value !== 0);
  if (figures.length === 0) return;
  sheet.figures(figures.map(({ label, value }) => ({ label, value: euros(value) })));
}

/** The opening balance, what came in, what went out and the closing one always add up. */
function cashFigures(
  sheet: Sheet,
  accounts: AccountStatement[],
  moves: Move[],
  shown: Move[],
): void {
  const gap = sum(accounts.map((account) => account.gap));
  sheet.figures([
    { label: "Saldo inicial", value: euros(sum(accounts.map(({ opening }) => opening))) },
    { label: "Entradas", value: euros(entries(shown), true) },
    { label: "Salidas", value: euros(exits(shown)) },
    ...(shown.length < moves.length
      ? [{ label: "No mostrados", value: euros(total(moves) - total(shown), true) }]
      : []),
    { label: "Saldo final", value: euros(sum(accounts.map(({ closing }) => closing))) },
  ]);
  if (gap !== 0) {
    sheet.paragraph(
      `Los movimientos de Wealthfolio no explican todo el cambio del saldo: faltan ${euros(gap, true)}.`,
    );
  }
}

/** The accounts of one statement: all of them together, or just one. */
interface Part {
  accounts: AccountStatement[];
  moves: Move[];
  shown: Move[];
  layout: Layout;
}

function divide(statement: Statement, { filters, columns, joint }: StatementOptions): Part[] {
  const groups = joint ? [statement.accounts] : statement.accounts.map((account) => [account]);
  const names = shortNames(statement.accounts);
  return groups.map((accounts) => {
    const moves = accounts.flatMap((account) => account.moves);
    // Each account's are in order already: this only puts them together.
    moves.sort((a, b) => `${a.day} ${a.time}`.localeCompare(`${b.day} ${b.time}`));
    const shown = moves.filter((move) => matches(move, filters));
    const useful = columns.filter((id) => {
      // A balance only follows from one movement to the next in a single account of money.
      if (id === "balance") return accounts.length === 1 && !isInvesting(accounts[0].account);
      return id !== "account" || accounts.length > 1;
    });
    return { accounts, moves, shown, layout: layOut(shown, useful, names) };
  });
}

/** «Cuenta 2 (saldo 1.000,00 €)»: an account with nothing to show does not take a page. */
function describeEmpty({ accounts: [{ account, closing }] }: Part): string {
  return isInvesting(account) ? account.name : `${account.name} (saldo ${euros(closing)})`;
}

export async function statementPdf(
  statement: Statement,
  options: StatementOptions,
  now: Day,
): Promise<Uint8Array> {
  const all = divide(statement, options);
  const full = all.filter(({ shown }) => shown.length > 0);
  const parts = full.length > 0 ? full : all;
  const empty = all.filter((part) => !parts.includes(part));
  const joint = parts.some(({ accounts }) => accounts.length > 1);
  const title = joint ? "Extracto conjunto" : "Extracto de movimientos";
  const landscape = parts.some(({ layout }) => layout.width > PORTRAIT);
  const sheet = await Sheet.create(title, footerFor(now));
  const period = `del ${shortDate(statement.from)} al ${shortDate(statement.to)}`;

  for (const { accounts, moves, shown, layout } of parts) {
    const names = accounts.map(({ account }) => account.name);
    const together =
      names.length > 1 ? `${names.slice(0, -1).join(", ")} y ${names.at(-1)}` : names[0];
    const tooMany = together.length > 70;
    const who = tooMany ? `${names.length} cuentas` : together;
    sheet.startPage(title, `${who} · ${period}`, landscape);
    const investing = accounts.filter(({ account }) => isInvesting(account)).length;
    if (investing === accounts.length) {
      investingFigures(sheet, shown);
    } else if (investing === 0) {
      cashFigures(sheet, accounts, moves, shown);
    } else {
      sheet.figures([
        { label: "Entradas", value: euros(entries(shown), true) },
        { label: "Salidas", value: euros(exits(shown)) },
        { label: "Diferencia", value: euros(total(shown), true) },
      ]);
    }
    if (tooMany) sheet.paragraph(`Cuentas: ${together}.`);
    sheet.paragraph(describeShown(moves, shown, options.filters));
    if (parts[0].accounts === accounts && empty.length > 0) {
      sheet.paragraph(`Sin nada que mostrar: ${empty.map(describeEmpty).join(", ")}.`);
    }
    if (shown.length > 0) sheet.table(layout.table);
  }
  return sheet.save();
}
