import type { Day } from "./dates";

/** A value known on a day: what Wealthfolio keeps as the price of a house or a loan. */
export interface KnownValue {
  day: Day;
  value: number;
}

interface Projection {
  annualRate: number;
  paymentAmount: number;
  firstPaymentDate: Day;
  frequency?: string;
  interestMethod?: string;
}

/** The last value known on that day. `values` go from oldest to newest. */
export const valueOn = (values: KnownValue[], day: Day): KnownValue | undefined =>
  values.filter((known) => known.day <= day).at(-1);

const cents = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const parsed = (value: unknown): unknown => (typeof value === "string" ? JSON.parse(value) : value);
const utc = (day: Day) => Date.parse(`${day}T00:00:00Z`);
const daysBetween = (from: Day, to: Day) => (utc(to) - utc(from)) / 86_400_000;

/** The same day in another month, or the last one of a shorter month. */
function addMonths(day: Day, months: number): Day {
  const [year, month, date] = day.split("-").map(Number);
  const lastDate = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(date, lastDate)))
    .toISOString()
    .slice(0, 10);
}

/**
 * What was owed on a day. Wealthfolio works out the balance of a loan with
 * automatic payments and does not hand its past to add-ons, so this repeats the
 * sum for the plain case: monthly payments at a fixed rate. The rest use the last
 * known balance. See crates/core/src/assets/loan.rs in Wealthfolio.
 */
export function loanBalance(
  metadata: Record<string, unknown> | null | undefined,
  known: KnownValue[],
  day: Day,
): number {
  const recorded = valueOn(known, day)?.value ?? 0;
  const projection = parsed(metadata?.loan_projection) as Projection | undefined;
  const events = parsed(metadata?.loan_events) as unknown[] | undefined;
  if (
    !projection ||
    metadata?.tracking_mode === "manual" ||
    (projection.frequency ?? "monthly") !== "monthly" ||
    (projection.interestMethod ?? "nominal_periodic") !== "nominal_periodic" ||
    events?.length
  ) {
    return recorded;
  }

  const origin = metadata?.origination_date as Day | undefined;
  const original = Number(metadata?.original_amount ?? Number.NaN);
  const start: KnownValue | undefined =
    origin && Number.isFinite(original) && !(known[0]?.day <= origin)
      ? { day: origin, value: original }
      : known[0];
  if (!start || start.day > day) return 0;

  const rate = projection.annualRate / 100 / 12;
  const later = known.filter((value) => value.day > start.day && value.day <= day);
  let balance = cents(start.value);
  let interest = 0;
  let previous = start.day;
  let index = 0;
  while (addMonths(projection.firstPaymentDate, index) <= start.day) index += 1;

  for (;;) {
    const payment = addMonths(projection.firstPaymentDate, index);
    const periodStart = addMonths(projection.firstPaymentDate, index - 1);
    const next = later[0] && later[0].day < payment ? later[0].day : payment;
    if (next > day) return balance;
    interest += (balance * rate * daysBetween(previous, next)) / daysBetween(periodStart, payment);
    previous = next;
    if (next === payment) {
      const due = balance + cents(interest);
      balance = cents(due - Math.min(projection.paymentAmount, due));
      interest = 0;
      index += 1;
    }
    // A balance written down by the user wins over the calculated one.
    if (later[0]?.day === next) balance = later.shift()!.value;
    if (balance === 0) {
      interest = 0;
      if (later.length === 0) return 0;
    }
  }
}
