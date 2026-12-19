import type { Color } from "pdf-lib";
import { number } from "../lib/format";
import { sum } from "../lib/settings";
import { INK, LEFT, MUTED, hex, mm, type Sheet } from "./sheet";

export const INCOME = hex("#257de0");
export const OUTFLOW = hex("#f47230");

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

/** Columns with their axis. With `stacked`, the values of each group pile up. */
export function columnChart(
  sheet: Sheet,
  data: Columns[],
  colors: Color[],
  { height, stacked = false }: { height: number; stacked?: boolean },
): void {
  const positive = (values: number[]) => values.map((value) => Math.max(0, value));
  const { top, step } = axisFor(
    Math.max(
      ...data.map(({ values }) =>
        stacked ? sum(positive(values)) : Math.max(...positive(values)),
      ),
    ),
  );
  const left = LEFT + LABELS;
  const width = sheet.content - LABELS;
  const base = sheet.y - height;
  for (let value = 0; value <= top + 1e-9; value += step) {
    const y = base + (height * value) / top;
    sheet.line(y, value === 0 ? MUTED : undefined, value === 0 ? 0.6 : 0.5, left, left + width);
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
      const heights = positive(values).map((value) => (height * value) / top);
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
      positive(values).forEach((value, at) => {
        const part = (height * value) / top;
        sheet.column(start + at * (column + gap), base, column, part, colors[at]);
        end = Math.max(end, base + part);
      });
    }
    if (caption) {
      sheet.text(center, end + mm(1.2), caption, { size, bold: true, align: "center" });
    }
    sheet.text(center, base - mm(4), label, { size, color: MUTED, align: "center" });
  });
  sheet.y = base - mm(12);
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
