/** Days travel as `YYYY-MM-DD` texts, which sort and compare as they are. */
export type Day = string;

const pad = (value: number) => String(value).padStart(2, "0");

const toDay = (date: Date): Day =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** The computer's day on which a moment happened. */
export const localDay = (moment: string | Date): Day => toDay(new Date(moment));

export const today = (): Day => toDay(new Date());

export const yearOf = (day: Day): number => Number(day.slice(0, 4));
export const monthIndex = (day: Day): number => Number(day.slice(5, 7)) - 1;
export const yearStart = (year: number): Day => `${year}-01-01`;
export const yearEnd = (year: number): Day => `${year}-12-31`;

export function addDays(day: Day, days: number): Day {
  const [year, month, date] = day.split("-").map(Number);
  return toDay(new Date(year, month - 1, date + days));
}

/** The days from one to another. */
export const daysBetween = (from: Day, to: Day): number =>
  Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/** The same day one year earlier; 29 February becomes the 28th. */
export function yearBefore(day: Day): Day {
  const previous = yearOf(day) - 1;
  return day.slice(5) === "02-29" ? `${previous}-02-28` : `${previous}${day.slice(4)}`;
}

/** Wealthfolio's reports take the first and last moment of the period. */
export const dayStart = (day: Day): string => new Date(`${day}T00:00:00`).toISOString();
export const dayEnd = (day: Day): string => new Date(`${day}T23:59:59.999`).toISOString();

/** The first and last day of each month of the year of `to`, which may cut the last one short. */
export function monthsUntil(to: Day): { from: Day; to: Day }[] {
  const year = yearOf(to);
  return Array.from({ length: monthIndex(to) + 1 }, (_, month) => {
    const end = toDay(new Date(year, month + 1, 0));
    return { from: toDay(new Date(year, month, 1)), to: end < to ? end : to };
  });
}

/** 31/12/2026 */
export const shortDate = (day: Day): string => day.split("-").reverse().join("/");

const MONTHS = [
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "septiembre",
  "octubre",
  "noviembre",
  "diciembre",
];
export const MONTHS_SHORT = MONTHS.map((month) => month.slice(0, 3));

/** 31 de diciembre */
export const dayAndMonth = (day: Day): string =>
  `${Number(day.slice(8))} de ${MONTHS[monthIndex(day)]}`;

/** 31 de diciembre de 2026 */
export const longDate = (day: Day): string => `${dayAndMonth(day)} de ${day.slice(0, 4)}`;

export type Period =
  | "this-month"
  | "last-month"
  | "this-quarter"
  | "last-quarter"
  | "this-year"
  | "last-year";

/** First and last day of a usual period. The current ones end today. */
export function periodRange(period: Period, now: Day): { from: Day; to: Day } {
  const year = yearOf(now);
  const month = monthIndex(now);
  const first = (y: number, m: number) => toDay(new Date(y, m, 1));
  const last = (y: number, m: number) => toDay(new Date(y, m + 1, 0));
  const quarter = month - (month % 3);
  switch (period) {
    case "this-month":
      return { from: first(year, month), to: now };
    case "last-month":
      return { from: first(year, month - 1), to: last(year, month - 1) };
    case "this-quarter":
      return { from: first(year, quarter), to: now };
    case "last-quarter":
      return { from: first(year, quarter - 3), to: last(year, quarter - 1) };
    case "this-year":
      return { from: yearStart(year), to: now };
    case "last-year":
      return { from: yearStart(year - 1), to: yearEnd(year - 1) };
  }
}
