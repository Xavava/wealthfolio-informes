import type { Color } from "pdf-lib";
import { MONTHS_SHORT, addMonths, daysBetween, monthIndex, shortDate, yearOf, yearStart, type Day } from "../lib/dates";
import { euros, number, whole } from "../lib/format";
import type { KnownValue } from "../lib/loans";
import { sum } from "../lib/settings";
import { INK, LEFT, MUTED, hex, mm, type Sheet } from "./sheet";

export const INCOME = hex("#257de0");
export const OUTFLOW = hex("#f47230");
/** What the investments are worth, and what was put in them. */
export const INVESTED = hex("#3d8a5c");
export const PUT = hex("#8a8a8a");

/** One group of columns: side by side, or one on top of another. */
export interface Columns {
  label: string;
  values: number[];
  /** Written on top. */
  caption?: string;
}

const LABELS = mm(13);

/** The top of the axis and the distance between its lines: round numbers, up to five lines. */
export function axisFor(highest: number): { top: number; step: number } {
  if (highest <= 0) return { top: 1, step: 1 };
  const magnitude = 10 ** Math.floor(Math.log10(highest / 5));
  const step = [1, 2, 2.5, 5, 10]
    .map((factor) => factor * magnitude)
    .find((candidate) => highest / candidate <= 5)!;
  return { top: Math.ceil(highest / step - 1e-9) * step, step };
}

/**
 * Columns with their axis. With `stacked`, the values of each group pile up and the
 * negative ones do not show; side by side, they go below zero.
 */
export function columnChart(
  sheet: Sheet,
  data: Columns[],
  colors: Color[],
  { height, stacked = false }: { height: number; stacked?: boolean },
): void {
  const positive = (values: number[]) => values.map((value) => Math.max(0, value));
  const highest = Math.max(
    ...data.map(({ values }) => (stacked ? sum(positive(values)) : Math.max(...positive(values)))),
  );
  const lowest = stacked ? 0 : Math.max(0, ...data.flatMap(({ values }) => values.map((v) => -v)));
  const { step } = axisFor(Math.max(highest, lowest));
  const lines = (value: number) => Math.ceil(value / step - 1e-9);
  const below = lines(lowest);
  const above = Math.max(lines(highest), below ? 0 : 1);
  const scale = height / ((above + below) * step);
  const left = LEFT + LABELS;
  const width = sheet.content - LABELS;
  const floor = sheet.y - height;
  const base = floor + below * step * scale;
  for (let line = -below; line <= above; line += 1) {
    const value = line * step;
    const y = base + value * scale;
    sheet.line(y, line === 0 ? MUTED : undefined, line === 0 ? 0.6 : 0.5, left, left + width);
    sheet.text(left - mm(1.5), y - 2.5, number(value, step < 1 ? 1 : 0), {
      size: 7.5,
      color: MUTED,
      align: "right",
    });
  }

  const band = width / data.length;
  const count = stacked ? 1 : colors.length;
  const column = Math.min(mm(8), (band * 0.75) / count);
  const gap = count > 1 ? 1.2 : 0;
  const size = band < mm(8.5) ? 6 : 8;
  data.forEach(({ label, values, caption }, index) => {
    const center = left + band * (index + 0.5);
    let end = base;
    if (stacked) {
      const heights = positive(values).map((value) => value * scale);
      const last = heights.findLastIndex((part) => part > 0.35);
      heights.forEach((part, at) => {
        if (part <= 0.35) return;
        // A thin gap sets one part apart from the next.
        if (at === last) sheet.column(center - column / 2, end, column, part, colors[at]);
        else sheet.rectangle(center - column / 2, end, column, Math.max(part - 0.8, 0.3), colors[at]);
        end += part;
      });
    } else {
      const start = center - (column * count + gap * (count - 1)) / 2;
      values.forEach((value, at) => {
        const x = start + at * (column + gap);
        if (value < 0) sheet.rectangle(x, base + value * scale, column, -value * scale, OUTFLOW);
        else sheet.column(x, base, column, value * scale, colors[at]);
        end = Math.max(end, base + value * scale);
      });
    }
    if (caption) {
      sheet.text(center, end + mm(1.2), caption, { size, bold: true, align: "center" });
    }
    sheet.text(center, floor - mm(4), label, { size, color: MUTED, align: "center" });
  });
  sheet.y = floor - mm(12);
}

/** The days to write below a line: some years, or some months when it is short. */
export function ticksFor(from: Day, to: Day): { day: Day; label: string }[] {
  const years = daysBetween(from, to) / 365.25;
  const ticks: { day: Day; label: string }[] = [];
  if (years > 2) {
    const step = Math.ceil(years / 12);
    for (let year = yearOf(from) + 1; year <= yearOf(to); year += step) {
      ticks.push({ day: yearStart(year), label: String(year) });
    }
    return ticks;
  }
  const step = years > 0.7 ? 3 : 1;
  for (let day = `${from.slice(0, 7)}-01`; day <= to; day = addMonths(day, 1)) {
    if (day < from || monthIndex(day) % step) continue;
    ticks.push({ day, label: `${MONTHS_SHORT[monthIndex(day)]} ${day.slice(2, 4)}` });
  }
  return ticks.length > 0 ? ticks : [{ day: from, label: shortDate(from) }];
}

/** The decimals it takes to tell one line of the axis from the next. */
const decimalsOf = (step: number) => String(Number(step.toFixed(4))).split(".")[1]?.length ?? 0;

/** More points than these only make the file bigger. */
const MOST_POINTS = 400;

/** A value over time, with some days marked on it and an average across. */
export function lineChart(
  sheet: Sheet,
  values: KnownValue[],
  marks: (KnownValue & { color: Color })[],
  average: number | undefined,
  { to, height }: { to: Day; height: number },
): void {
  const highest = Math.max(average ?? 0, ...[...values, ...marks].map(({ value }) => value));
  const { top, step } = axisFor(highest);
  const left = LEFT + LABELS;
  const width = sheet.content - LABELS;
  const floor = sheet.y - height;
  const from = values[0].day;
  const all = daysBetween(from, to) || 1;
  const x = (day: Day) => left + (daysBetween(from, day) / all) * width;
  const y = (value: number) => floor + (value / top) * height;
  for (let line = 0; line * step <= top + 1e-9; line += 1) {
    const at = y(line * step);
    sheet.line(at, line === 0 ? MUTED : undefined, line === 0 ? 0.6 : 0.5, left, left + width);
    sheet.text(left - mm(1.5), at - 2.5, number(line * step, decimalsOf(step)), {
      size: 7.5,
      color: MUTED,
      align: "right",
    });
  }
  for (const { day, label } of ticksFor(from, to)) {
    sheet.rectangle(x(day), floor - 3, 0.5, 3, MUTED);
    sheet.text(x(day), floor - mm(4), label, { size: 8, color: MUTED, align: "center" });
  }
  if (average != null) sheet.line(y(average), MUTED, 0.8, left, left + width, [3, 2.5]);
  const every = Math.ceil(values.length / MOST_POINTS);
  const shown = values.filter((_, index) => index % every === 0 || index === values.length - 1);
  sheet.path(
    [...shown, { day: to, value: values.at(-1)!.value }].map(({ day, value }) => [x(day), y(value)]),
    INCOME,
    1.4,
  );
  for (const { day, value, color } of marks) sheet.dot(x(day), y(value), color);
  sheet.y = floor - mm(12);
}

/** Several values over the same days, each in its colour. They may go below zero. */
export function linesChart(
  sheet: Sheet,
  series: { values: KnownValue[]; color: Color }[],
  { height }: { height: number },
): void {
  const all = series.flatMap(({ values }) => values.map(({ value }) => value));
  const highest = Math.max(0, ...all);
  const lowest = Math.max(0, ...all.map((value) => -value));
  const { step } = axisFor(Math.max(highest, lowest));
  const lines = (value: number) => Math.ceil(value / step - 1e-9);
  const below = lines(lowest);
  const above = Math.max(lines(highest), below ? 0 : 1);
  const scale = height / ((above + below) * step);
  const left = LEFT + LABELS;
  const width = sheet.content - LABELS;
  const floor = sheet.y - height;
  const base = floor + below * step * scale;
  const days = series.flatMap(({ values }) => values.map(({ day }) => day)).sort();
  const [from, to] = [days[0], days.at(-1)!];
  const span = daysBetween(from, to) || 1;
  const x = (day: Day) => left + (daysBetween(from, day) / span) * width;
  for (let line = -below; line <= above; line += 1) {
    const at = base + line * step * scale;
    sheet.line(at, line === 0 ? MUTED : undefined, line === 0 ? 0.6 : 0.5, left, left + width);
    sheet.text(left - mm(1.5), at - 2.5, number(line * step, decimalsOf(step)), {
      size: 7.5,
      color: MUTED,
      align: "right",
    });
  }
  for (const { day, label } of ticksFor(from, to)) {
    sheet.rectangle(x(day), floor - 3, 0.5, 3, MUTED);
    sheet.text(x(day), floor - mm(4), label, { size: 8, color: MUTED, align: "center" });
  }
  for (const { values, color } of series) {
    sheet.path(
      values.map(({ day, value }) => [x(day), base + value * scale]),
      color,
      1.4,
    );
  }
  sheet.y = floor - mm(12);
}

/** One bar split into its parts, each with its share when there is room for it. */
export function segmentedBar(
  sheet: Sheet,
  parts: { value: number; text: string; color: Color; light?: boolean }[],
): void {
  const shown = parts.filter(({ value }) => value > 0);
  const gap = 1.6;
  const height = mm(9.5);
  const whole = sum(shown.map(({ value }) => value));
  const width = sheet.content - gap * (shown.length - 1);
  let x = LEFT;
  for (const { value, text, color, light } of shown) {
    const part = (width * value) / whole;
    sheet.rectangle(x, sheet.y, part, height, color);
    if (part > sheet.measure(text, 9, true) + 10) {
      const ink = light ? hex("#ffffff") : INK;
      sheet.text(x + 6, sheet.y + mm(3.4), text, { size: 9, bold: true, color: ink });
    }
    x += part + gap;
  }
  sheet.y -= mm(8);
}

export interface SignedRow {
  name: string;
  value: number;
  /** In grey, after the figure. */
  note?: string;
}

/** What adds and what takes away, at both sides of zero, with the total below. */
export function signedBars(
  sheet: Sheet,
  title: string,
  rows: SignedRow[],
  total: SignedRow,
  { note, up, down }: { note?: string; up: Color; down: Color },
): void {
  const size = 8.5;
  const rowHeight = mm(5.6);
  const noted = rows.some((row) => row.note);
  const left = LEFT + mm(58);
  const width = noted ? mm(34) : mm(80);
  const amounts = noted ? left + width + mm(25) : sheet.right;
  const notes = amounts + mm(4);
  const highest = Math.max(0, ...rows.map(({ value }) => value));
  const lowest = Math.max(0, ...rows.map(({ value }) => -value));
  const scale = width / (highest + lowest || 1);
  const zero = left + lowest * scale;

  sheet.heading(title, (rows.length + 1) * rowHeight, note);
  sheet.line(sheet.y + mm(3.4), INK, 0.6);
  sheet.y -= mm(0.8);
  for (const { name, value, note: detail } of rows) {
    sheet.text(LEFT + 1, sheet.y, sheet.fit(name, mm(56), size), { size });
    const part = Math.max(Math.abs(value) * scale, 0.8);
    sheet.rectangle(
      value >= 0 ? zero : zero - part,
      sheet.y - mm(0.5),
      part,
      mm(3.3),
      value >= 0 ? up : down,
    );
    sheet.text(amounts - 1, sheet.y, euros(value, true), { size, align: "right" });
    if (detail) {
      const shown = sheet.fit(detail, sheet.right - notes, 7.7);
      sheet.text(notes, sheet.y, shown, { size: 7.7, color: MUTED });
    }
    sheet.line(sheet.y - mm(1.8));
    if (lowest > 0) sheet.rectangle(zero - 0.3, sheet.y - mm(1.8), 0.6, rowHeight, MUTED);
    sheet.y -= rowHeight;
  }
  sheet.line(sheet.y + rowHeight - mm(1.8), INK, 0.6);
  sheet.text(LEFT + 1, sheet.y, total.name, { size, bold: true });
  sheet.text(amounts - 1, sheet.y, euros(total.value, true), { size, bold: true, align: "right" });
  sheet.y -= rowHeight + mm(3.4);
}

/** From white to the colour of spending, to see at a glance the highest of each row. */
const shade = (share: number): Color => {
  const channels = [247, 160, 110].map((channel) =>
    Math.round(255 + (channel - 255) * share)
      .toString(16)
      .padStart(2, "0"),
  );
  return hex(`#${channels.join("")}`);
};

/** A table of amounts where each cell is darker the closer it is to the highest of its row. */
export function shadedTable(
  sheet: Sheet,
  {
    title,
    note,
    first,
    columns,
    rows,
    totals,
    shaded,
  }: {
    title: string;
    note: string;
    first: string;
    columns: string[];
    rows: { name: string; values: number[] }[];
    totals: number[];
    /** How many of the columns have shade: the last ones may be an average. */
    shaded: number;
  },
): void {
  const rowHeight = mm(5.1);
  const names = mm(columns.length > 12 ? 33 : 40);
  const width = (sheet.content - names) / columns.length;
  const size = Math.min(8, width / 3.9);
  const end = (index: number) => LEFT + names + width * (index + 1) - 3;
  const cells = (texts: string[], bold: boolean, color?: Color) =>
    texts.forEach((text, index) =>
      sheet.text(end(index), sheet.y, text, {
        size,
        bold,
        align: "right",
        color: color ?? (index < shaded || bold ? INK : MUTED),
      }),
    );

  sheet.heading(title, (rows.length + 2) * rowHeight, note);
  sheet.text(LEFT + 1, sheet.y, first, { size: 8, bold: true, color: MUTED });
  cells(columns, true, MUTED);
  sheet.line(sheet.y - mm(1.7), INK, 0.6);
  sheet.y -= rowHeight + mm(0.4);
  for (const { name, values } of rows) {
    sheet.reserve(rowHeight);
    const highest = Math.max(...values.slice(0, shaded));
    values.slice(0, shaded).forEach((value, index) => {
      if (value < 0.5) return;
      const x = LEFT + names + width * index;
      const color = shade((value / highest) ** 1.4);
      sheet.rectangle(x + 1, sheet.y - mm(1.5), width - 1, rowHeight - 1, color);
    });
    sheet.text(LEFT + 1, sheet.y, sheet.fit(name, names - 4, 8), { size: 8 });
    cells(values.map(whole), false);
    sheet.y -= rowHeight;
  }
  sheet.line(sheet.y + rowHeight - mm(1.6), INK, 0.6);
  sheet.text(LEFT + 1, sheet.y, "Total", { size: 8, bold: true });
  cells(totals.map(whole), true);
  sheet.y -= rowHeight + mm(3.4);
}
