import type { Causes } from "../lib/causes";
import { shortDate, type Day } from "../lib/dates";
import { euros } from "../lib/format";
import { sum } from "../lib/settings";
import type { SignedRow } from "./charts";
import { Sheet, type Table } from "./sheet";

export const footerFor = (now: Day): string => `Datos de Wealthfolio a ${shortDate(now)}`;

/** A heading and its table, together in the same page if they fit, with room for `after` below. */
export function block(sheet: Sheet, title: string, table: Table, note?: string, after = 0): void {
  sheet.heading(title, Sheet.tableHeight(table) + after, note);
  sheet.table(table);
}

export const optional = <T>(value: T | undefined, format: (value: T) => string): string =>
  value == null ? "" : format(value);

/** The total of a column, or nothing when some of its rows have no figure. */
export function columnTotal<T>(
  rows: T[],
  value: (row: T) => number | undefined,
): number | undefined {
  const values = rows.map(value);
  return values.every((item) => item != null) ? sum(values as number[]) : undefined;
}

export const isNothing = (value: number): boolean => Math.abs(value) < 0.005;

const listed = new Intl.ListFormat("es", { type: "conjunction" });
export const list = (items: string[]): string => listed.format(items);

/** «05/02/2027 y 09/04/2027», each one once. */
export const days = (items: Day[]): string => list([...new Set(items)].sort().map(shortDate));

/** The company's form says nothing here: «Acme, S.A.» is «Acme». */
export const shortName = (name: string): string => name.replace(/,? S\.?A\.?U?\.?$/, "");

/** An amount, or nothing instead of a zero. */
export const some = (value: number): string => (isNothing(value) ? "" : euros(value));

const CAUSES: [keyof Causes, string][] = [
  ["saved", "Lo que he ahorrado"],
  ["extraordinaryIncome", "Ingresos extraordinarios"],
  ["extraordinaryExpenses", "Gastos extraordinarios"],
  ["investments", "Lo que han ganado las inversiones"],
  ["outside", "Aportaciones de fuera"],
  ["property", "Valor de los inmuebles"],
  ["vehicle", "Valor del vehículo"],
  ["goods", "Valor de otros bienes"],
  ["rest", "Otras cuentas y movimientos"],
];

export const causeRows = (causes: Causes): SignedRow[] =>
  CAUSES.map(([key, name]) => ({ name, value: causes[key] })).filter(
    ({ value }) => !isNothing(value),
  );
