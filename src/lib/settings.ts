import type { Account, HostAPI } from "@wealthfolio/addon-sdk";
import type { Day } from "./dates";

/** Where an account goes in the reports. Cards always go in «Deudas». */
export const ACCOUNT_GROUPS = ["Cuentas", "Acciones", "Letras", "Previsión"] as const;
export type AccountGroup = (typeof ACCOUNT_GROUPS)[number];

/** An income or an expense left out of the usual ones, such as a prize or a new car. */
export interface Extraordinary {
  id: string;
  day: Day;
  amount: number;
}

/**
 * Units of an investment that have to wait until a day: shares that cannot be sold
 * before it, or Letras that fall due. Wealthfolio keeps neither of those dates.
 */
export interface Release {
  /** The investment's id in Wealthfolio, and its name to show it without asking for it. */
  asset: string;
  name: string;
  quantity: number;
  day: Day;
}

/** Who puts the money in a pension: the company, the user, or it was there before the records. */
export const CONTRIBUTORS = {
  company: "La empresa",
  me: "Yo",
  before: "Ya lo había",
} as const;
export type Contributor = keyof typeof CONTRIBUTORS;

/** Which expenses are of a house or a vehicle: the ones of some categories or payees, by id. */
export interface Costs {
  categories: string[];
  payees: string[];
}

/** The columns of a statement, in the order they go. */
export const COLUMNS = {
  day: "Fecha",
  time: "Hora",
  account: "Cuenta",
  payee: "Beneficiario",
  concept: "Concepto",
  kind: "Tipo",
  category: "Categoría",
  subcategory: "Subcategoría",
  note: "Nota",
  asset: "Valor",
  quantity: "Títulos",
  price: "Precio",
  gross: "Bruto",
  fee: "Comisión",
  tax: "Impuestos",
  amount: "Importe",
  balance: "Saldo",
} as const;
export type ColumnId = keyof typeof COLUMNS;

/** Off until the user asks for them. */
const EXTRA: ColumnId[] = ["time", "payee", "category", "subcategory", "note"];

export interface Settings {
  /** Only the accounts the user moved to another group, by account id. */
  groups: Record<string, AccountGroup>;
  /** The incomes. */
  extraordinary: Extraordinary[];
  extraordinaryExpenses: Extraordinary[];
  /** The names of the top categories that have to be paid in any case. */
  fixed: string[];
  releases: Release[];
  /** Only the contributions the user corrected, by account and text. */
  contributors: Record<string, Contributor>;
  /** By the id of each house or vehicle. Empty until the user changes something. */
  costs: Record<string, Costs>;
  columns: ColumnId[];
}

export const NO_SETTINGS: Settings = {
  groups: {},
  extraordinary: [],
  extraordinaryExpenses: [],
  fixed: ["Cuotas", "Impuestos y tasas", "Seguros", "Suministros", "Vivienda"],
  releases: [],
  contributors: {},
  costs: {},
  columns: (Object.keys(COLUMNS) as ColumnId[]).filter((column) => !EXTRA.includes(column)),
};

const KEY = "settings";

export async function loadSettings(storage: Pick<HostAPI["storage"], "get">): Promise<Settings> {
  const text = await storage.get(KEY);
  return text ? { ...NO_SETTINGS, ...(JSON.parse(text) as Partial<Settings>) } : NO_SETTINGS;
}

export const saveSettings = (
  storage: Pick<HostAPI["storage"], "set">,
  settings: Settings,
): Promise<void> => storage.set(KEY, JSON.stringify(settings));

export const isCard = (account: Account): boolean => account.accountType === "CREDIT_CARD";
export const isCash = (account: Account): boolean => account.accountType === "CASH";

const PENSION = /pensi[oó]n|previsi[oó]n|jubilaci[oó]n|ahorro (de )?(empresa|grupo)/i;

export function groupOf(account: Account, settings: Settings): AccountGroup | "Deudas" {
  if (isCard(account)) return "Deudas";
  const chosen = settings.groups[account.id];
  if (chosen) return chosen;
  if (PENSION.test(account.name)) return "Previsión";
  if (isCash(account)) return "Cuentas";
  return /\bletras\b/i.test(account.name) ? "Letras" : "Acciones";
}

/** The ones between two days, both included. */
export const extraordinaryIn = (marked: Extraordinary[], from: Day, to: Day): Extraordinary[] =>
  marked.filter(({ day }) => day >= from && day <= to);

/** The ones still to come, soonest first: once the day arrives there is nothing to wait for. */
export const pendingReleases = (settings: Settings, now: Day): Release[] =>
  settings.releases
    .filter(({ day }) => day > now)
    .sort((a, b) => a.day.localeCompare(b.day) || a.name.localeCompare(b.name, "es"));

export const sum = (values: Iterable<number>): number => {
  let total = 0;
  for (const value of values) total += value;
  return total;
};
