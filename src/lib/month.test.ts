import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { monthPdf, monthTitle } from "../pdf/month";
import { account, activity, category, fakeHost, type Spent } from "../test/fakeHost";
import { NO_SUBCATEGORY } from "./filters";
import { readMonth } from "./month";
import { NO_SETTINGS } from "./settings";

const NOW = "2026-06-15";
const bank = account("banco", "Cuenta corriente", "CASH");

describe("month", () => {
  const spend = (day: string, amount: number, type = "WITHDRAWAL", extra = {}) =>
    activity("banco", type, `${day}T10:00:00Z`, amount, extra);
  const market = spend("2026-05-10", 100);
  const food = spend("2026-05-12", 30);
  const prize = spend("2026-05-20", 500, "DEPOSIT", { description: "Premio" });
  // The supermarket every month from July 2025; June has nothing, so the records begin in July.
  const usual: Spent[] = Array.from({ length: 10 }, (_, index) => {
    const month = new Date(2025, 6 + index, 10);
    const day = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}-10`;
    return { day, categoryId: "market", amount: 80 };
  });
  const host = fakeHost({
    accounts: [bank],
    activities: [market, food, prize],
    details: {
      [market.id]: { payee: "Súper", categoryIds: ["market"], spent: 100 },
      [food.id]: { categoryIds: ["food"], spent: 30 },
    },
    categories: [
      category("food", "Alimentación"),
      category("market", "Alimentación / Supermercado"),
      category("salary", "Nómina", "income_sources"),
      category("prize", "Premios", "income_sources"),
    ],
    spending: [
      ...usual,
      { day: "2025-05-10", categoryId: "market", amount: 70 },
      { day: "2026-01-31", categoryId: "salary", amount: 1000, income: true },
      { day: "2026-05-10", categoryId: "market", amount: 100 },
      { day: "2026-05-12", categoryId: "food", amount: 30 },
      { day: "2026-05-20", categoryId: "prize", amount: 500, income: true },
      { day: "2026-05-31", categoryId: "salary", amount: 1200, income: true },
      { day: "2026-06-05", categoryId: "market", amount: 40 },
    ],
    saved: [
      { day: "2026-05-15", amount: 300 },
      { day: "2026-05-16", amount: -50 },
    ],
  });
  const settings = {
    ...NO_SETTINGS,
    extraordinary: [{ id: prize.id, day: "2026-05-20", amount: 500 }],
  };

  it("compares a month with the same one of the year before and with a normal month", async () => {
    const summary = await readMonth(host, settings, 2026, 4, NOW);
    expect(summary).toMatchObject({
      from: "2026-05-01",
      to: "2026-05-31",
      income: 1200,
      outflow: 130,
      previous: { income: 0, outflow: 70 },
      // From May 2025 to April 2026: June has nothing, but the records had begun.
      averageMonths: 12,
      average: { income: 1000 / 12, outflow: 72.5 },
      saved: 250,
    });
    expect(summary.history.map(({ label }) => label)).toEqual([
      "may 25",
      "jun",
      "jul",
      "ago",
      "sep",
      "oct",
      "nov",
      "dic",
      "ene",
      "feb",
      "mar",
      "abr",
      "may 26",
    ]);
    expect(summary.history.at(-1)).toMatchObject({ income: 1200, outflow: 130 });
    expect(summary.categories).toEqual([
      {
        name: "Alimentación",
        total: 130,
        previous: 70,
        average: 72.5,
        parts: [
          { name: "Supermercado", total: 100, previous: 70, average: 72.5 },
          { name: NO_SUBCATEGORY, total: 30, previous: 0, average: 0 },
        ],
      },
    ]);
    // The prize is in the sources, as in the year: they do not know which is extraordinary.
    expect(summary.sources).toEqual([
      { name: "Nómina", total: 1200, previous: 0, average: 1000 / 12 },
      { name: "Premios", total: 500, previous: 0, average: 0 },
    ]);
    expect(summary.extraordinaryIncome).toHaveLength(1);
    expect(summary.largest.map(({ amount, category: name }) => [amount, name])).toEqual([
      [100, "Alimentación / Supermercado"],
      [30, "Alimentación"],
    ]);
    expect(summary.payees).toEqual([{ name: "Súper", count: 1, amount: 100 }]);
    expect(summary.withoutPayee).toEqual({ count: 1, amount: 30 });
  });

  it("goes up to today in the current month, against the same days of the year before", async () => {
    const summary = await readMonth(host, settings, 2026, 5, NOW);
    // From July 2025, the first month with spending of its twelve, to May 2026.
    expect(summary).toMatchObject({ from: "2026-06-01", to: NOW, outflow: 40, averageMonths: 11 });
    // June 2025 had nothing to compare with.
    expect(summary.previous).toBeUndefined();
    expect(summary.history.at(-1)?.label).toBe("jun 26");
  });

  it("gives no average with fewer than three months of records", async () => {
    const summary = await readMonth(host, settings, 2025, 6, NOW);
    expect(summary.averageMonths).toBe(0);
    expect(summary.average).toBeUndefined();
    expect(summary.history).toEqual([{ label: "jul", income: 0, outflow: 80 }]);
  });

  it("prints three upright pages, and one month with nothing", async () => {
    const pages = async (bytes: Uint8Array) => (await PDFDocument.load(bytes)).getPageCount();
    expect(await pages(await monthPdf(await readMonth(host, settings, 2026, 4, NOW), NOW))).toBe(3);
    expect(await pages(await monthPdf(await readMonth(host, settings, 2024, 0, NOW), NOW))).toBe(2);
    expect(monthTitle(2026, 10)).toBe("Resumen de noviembre de 2026");
  });
});
