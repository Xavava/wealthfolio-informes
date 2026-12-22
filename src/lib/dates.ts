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

/** The same day in another month, or the last one of a shorter month. */
export function addMonths(day: Day, months: number): Day {
  const [year, month, date] = day.split("-").map(Number);
  const lastDate = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(date, lastDate)))
    .toISOString()
    .slice(0, 10);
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
/** 2026.12.20: in the name of a file, so that they sort by date. */
export const fileDate = (day: Day): string => day.replaceAll("-", ".");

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

/** «noviembre», from its index. */
export const monthName = (month: number): string => MONTHS[month];

/** The first and the last day of a month; `month` goes from 0 to 11. */
export const monthStart = (year: number, month: number): Day => toDay(new Date(year, month, 1));
export const monthEnd = (year: number, month: number): Day => toDay(new Date(year, month + 1, 0));

/** 31 de diciembre */
export const dayAndMonth = (day: Day): string =>
  `${Number(day.slice(8))} de ${MONTHS[monthIndex(day)]}`;

/** 31 de diciembre de 2026 */
export const longDate = (day: Day): string => `${dayAndMonth(day)} de ${day.slice(0, 4)}`;

/** The ones Wealthfolio offers in its analyses, with its codes, and the ones of the calendar. */
export type Period =
  | "1D"
  | "1W"
  | "1M"
  | "3M"
  | "6M"
  | "YTD"
  | "1Y"
  | "3Y"
  | "5Y"
  | "ALL"
  | "this-month"
  | "last-month"
  | "this-quarter"
  | "last-quarter"
  | "last-year";

/**
 * First and last day of a usual period. The ones that are not over end today, and
 * Wealthfolio's go back to the same day, as they do there. `firstYear` is the
 * first one with anything in it.
 */
export function periodRange(period: Period, now: Day, firstYear: number): { from: Day; to: Day } {
  const year = yearOf(now);
  const month = monthIndex(now);
  const first = (y: number, m: number) => toDay(new Date(y, m, 1));
  const last = (y: number, m: number) => toDay(new Date(y, m + 1, 0));
  const quarter = month - (month % 3);
  switch (period) {
    case "1D":
      return { from: addDays(now, -1), to: now };
    case "1W":
      return { from: addDays(now, -7), to: now };
    case "1M":
      return { from: addMonths(now, -1), to: now };
    case "3M":
      return { from: addMonths(now, -3), to: now };
    case "6M":
      return { from: addMonths(now, -6), to: now };
    case "YTD":
      return { from: yearStart(year), to: now };
    case "1Y":
      return { from: addMonths(now, -12), to: now };
    case "3Y":
      return { from: addMonths(now, -36), to: now };
    case "5Y":
      return { from: addMonths(now, -60), to: now };
    case "ALL":
      return { from: yearStart(firstYear), to: now };
    case "this-month":
      return { from: first(year, month), to: now };
    case "last-month":
      return { from: first(year, month - 1), to: last(year, month - 1) };
    case "this-quarter":
      return { from: first(year, quarter), to: now };
    case "last-quarter":
      return { from: first(year, quarter - 3), to: last(year, quarter - 1) };
    case "last-year":
      return { from: yearStart(year - 1), to: yearEnd(year - 1) };
  }
}
