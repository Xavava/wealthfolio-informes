import { addMonths, daysBetween, type Day } from "./dates";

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

/** The loans Wealthfolio works out by itself: monthly payments at a fixed rate. */
function projectionOf(metadata: Record<string, unknown> | null | undefined): Projection | undefined {
  const projection = parsed(metadata?.loan_projection) as Projection | undefined;
  const events = parsed(metadata?.loan_events) as unknown[] | undefined;
  if (
    !projection ||
    metadata?.tracking_mode === "manual" ||
    (projection.frequency ?? "monthly") !== "monthly" ||
    (projection.interestMethod ?? "nominal_periodic") !== "nominal_periodic" ||
    events?.length
  ) {
    return undefined;
  }
  return projection;
}

/** What was lent and when: from the loan's details, or else its first known balance. */
export function loanStart(
  metadata: Record<string, unknown> | null | undefined,
  known: KnownValue[],
): KnownValue | undefined {
  const origin = metadata?.origination_date as Day | undefined;
  const original = Number(metadata?.original_amount ?? Number.NaN);
  return origin && Number.isFinite(original) && !(known[0]?.day <= origin)
    ? { day: origin, value: original }
    : known[0];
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
  const projection = projectionOf(metadata);
  if (!projection) return valueOn(known, day)?.value ?? 0;
  return walk(projection, loanStart(metadata, known), known, day);
}

/**
 * The interest in the payments after `from` until `to`. Unknown when Wealthfolio
 * does not work the loan out: then only its balances are known.
 */
export function loanInterest(
  metadata: Record<string, unknown> | null | undefined,
  known: KnownValue[],
  from: Day,
  to: Day,
): number | undefined {
  const projection = projectionOf(metadata);
  if (!projection) return undefined;
  let paid = 0;
  walk(projection, loanStart(metadata, known), known, to, (day, interest) => {
    if (day > from) paid += interest;
  });
  return cents(paid);
}

/** Goes from payment to payment until `day`, and gives what is owed then. */
function walk(
  projection: Projection,
  start: KnownValue | undefined,
  known: KnownValue[],
  day: Day,
  onPayment?: (day: Day, interest: number) => void,
): number {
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
      const paid = Math.min(projection.paymentAmount, due);
      if (paid > 0) onPayment?.(payment, Math.min(cents(interest), paid));
      balance = cents(due - paid);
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
