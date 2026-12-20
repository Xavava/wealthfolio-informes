import { fileDate, type Day } from "./dates";

/** Amounts in Spanish style. The PDF's fonts have no minus sign (U+2212): an en dash stands in. */
export function number(value: number, decimals = 2, signed = false): string {
  const fixed = Math.abs(value).toFixed(decimals);
  const [whole, fraction] = fixed.split(".");
  const text = whole.replace(/\B(?=(\d{3})+$)/g, ".") + (fraction ? `,${fraction}` : "");
  if (Number(fixed) === 0) return text;
  return (value < 0 ? "–" : signed ? "+" : "") + text;
}

export const euros = (value: number, signed = false): string => `${number(value, 2, signed)} €`;

/** `ratio` is 0.25 for 25 %. An empty text when it makes no sense (division by zero). */
export const percent = (ratio: number, signed = false): string =>
  Number.isFinite(ratio) ? `${number(ratio * 100, 1, signed)} %` : "";

/** Whole euros for dense tables, with a dot where there is nothing. */
export const whole = (value: number): string => (Math.abs(value) < 0.5 ? "·" : number(value, 0));

/** With cents, and the same dot where there is nothing. */
export const cents = (value: number): string => (Math.abs(value) < 0.005 ? "·" : number(value));

/** 2.500 or 12,75: as many decimals as the quantity has, up to four. */
export function quantity(value: number): string {
  const decimals = String(Number(value.toFixed(4))).split(".")[1]?.length ?? 0;
  return number(value, decimals);
}

/** «1.234,56» and «1234.56» are the same amount. Nothing when it is not one. */
export function parseNumber(text: string): number | undefined {
  const clean = text.trim().includes(",") ? text.replaceAll(".", "").replace(",", ".") : text;
  const value = Number(clean);
  return clean.trim() && Number.isFinite(value) ? Math.abs(value) : undefined;
}

/**
 * Hides card numbers and Spanish bank accounts in the bank's text, except for the
 * last four digits: a statement may end up printed or sent to someone.
 */
export function maskNumbers(text: string): string {
  return text
    .replace(/\bES\d{2}(?:[ -]?\d{4}){4}[ -]?(\d{4})\b/gi, "•••• $1")
    .replace(/(?<!\d)\d{16}(\d{4})(?!\d)/g, "•••• $1")
    .replace(/(?<!\d)\d{4}([ -]?)\d{4}\1\d{4}\1(\d{4})(?!\d)/g, "•••• $2");
}

/** «2026.12.20 Acciones.pdf», without what Windows does not allow in a name. */
export const pdfName = (name: string, day: Day): string =>
  `${fileDate(day)} ${name.replace(/[\s\\/:*?"<>|]+/g, " ").trim()}.pdf`;

/** Looks the same with or without accents and capitals. */
export const plain = (text: string): string =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
