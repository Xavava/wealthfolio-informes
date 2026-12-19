import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { ALL, NONE, NO_FILTERS, choose } from "../lib/filters";
import { COLUMNS, NO_SETTINGS, type ColumnId } from "../lib/settings";
import { readStatement } from "../lib/statement";
import { account, activity, category, fakeHost } from "../test/fakeHost";
import { axisFor } from "./charts";
import { evolutionPdf, financialStatePdf, yearPdf } from "./reports";
import { statementPdf, type StatementOptions } from "./statement";

const NOW = "2026-06-30";
const OPTIONS: StatementOptions = {
  filters: NO_FILTERS,
  columns: NO_SETTINGS.columns,
  joint: false,
};
const pages = async (bytes: Uint8Array) => (await PDFDocument.load(bytes)).getPageCount();

const NOTHING = {
  Inmuebles: 0,
  Cuentas: 0,
  Acciones: 0,
  Letras: 0,
  Vehículo: 0,
  Previsión: 0,
  "Otros bienes": 0,
  Deudas: 0,
};
const snapshot = (day: string, cash: number) => ({
  day,
  groups: { ...NOTHING, Cuentas: cash },
  assets: cash,
  total: cash,
});

describe("axis", () => {
  it("ends in a round number above the highest value, with few lines", () => {
    expect(axisFor(4872)).toEqual({ top: 5000, step: 1000 });
    expect(axisFor(839)).toEqual({ top: 1000, step: 200 });
    expect(axisFor(0)).toEqual({ top: 1, step: 1 });
    for (const highest of [0.7, 3, 17, 260, 5000, 99999]) {
      const { top, step } = axisFor(highest);
      expect(top).toBeGreaterThanOrEqual(highest);
      expect(top / step).toBeLessThanOrEqual(5.001);
    }
  });
});

describe("reports", () => {
  it("draws each report, also with nothing to show", async () => {
    const state = {
      now: snapshot(NOW, 1000),
      lastYear: snapshot("2025-12-31", 0),
      cash: [{ name: "Cuenta", value: 1000 }],
      shares: [],
      locked: [],
      bills: [],
      pensions: [],
      goods: [],
    };
    expect(await pages(await financialStatePdf(state))).toBe(1);
    const waiting = {
      ...state,
      shares: [{ name: "Acme", value: 120, quantity: 10, price: 12, cost: 100 }],
      locked: [{ name: "Acme", day: "2030-04-01", quantity: 4, value: 48 }],
      bills: [
        { name: "Letras", day: "2026-09-01", quantity: 2, value: 2000 },
        { name: "Letras", quantity: 1, value: 1000 },
      ],
    };
    expect(await pages(await financialStatePdf(waiting))).toBe(1);
    const year = {
      year: 2026,
      from: "2026-01-01",
      to: NOW,
      income: 0,
      outflow: 0,
      previousIncome: 0,
      previousOutflow: 0,
      extraordinary: [],
      months: Array.from({ length: 12 }, () => ({ income: 0, outflow: 0, saved: 0 })),
      categories: [],
      sources: [],
      investments: {
        yields: [],
        trades: [],
        soldShares: false,
        put: new Array<number>(12).fill(0),
        back: new Array<number>(12).fill(0),
      },
    };
    expect(await pages(await yearPdf(year, NOW))).toBe(2);
    expect(await pages(await evolutionPdf([snapshot(NOW, 0)], []))).toBe(1);
  });
});

describe("year report", () => {
  it("prints the first page upright and the months lying down, as many as it needs", async () => {
    const twelve = new Array<number>(12).fill(10);
    const row = (name: string) => ({ name, months: twelve, total: 120 });
    const full = {
      year: 2025,
      from: "2025-01-01",
      to: "2025-12-31",
      income: 1200,
      outflow: 600,
      previousIncome: 1000,
      previousOutflow: 500,
      extraordinary: [{ id: "uno", day: "2025-05-05", amount: 5000 }],
      months: twelve.map(() => ({ income: 100, outflow: 50, saved: 15 })),
      categories: Array.from({ length: 10 }, (_, index) => ({
        ...row(`Categoría ${index}`),
        previous: 100,
        parts: ["Una", "Dos", "Tres", "Cuatro"].map(row),
      })),
      sources: [row("Nómina")],
      investments: {
        yields: [
          { name: "Acme", kind: "Dividendos" as const, gross: 9, fee: 1, tax: 2, net: 6, previous: 5 },
        ],
        trades: [{ name: "Acme", unitsBought: 1, bought: 9, unitsSold: 0, sold: 0 }],
        soldShares: true,
        put: twelve,
        back: new Array<number>(12).fill(0),
      },
    };
    const sizes = (await PDFDocument.load(await yearPdf(full, NOW)))
      .getPages()
      .map((page) => Math.round(page.getWidth()));
    expect(sizes).toEqual([595, 842, 842, 842]);
  });
});

describe("statements", () => {
  const one = account("uno", "Cuenta 1", "CASH");
  const two = account("dos", "Cuenta 2", "CASH");
  const shares = account("valores", "Cartera", "SECURITIES");
  const many = Array.from({ length: 120 }, () =>
    // Characters the PDF's fonts do not have must not make it fail.
    activity("uno", "WITHDRAWAL", "2026-02-03T10:00:00Z", 1, { description: "Café ☕ Łódź\n−5 %" }),
  );
  const host = fakeHost({
    accounts: [one, two, shares],
    activities: [...many, activity("valores", "DIVIDEND", "2026-02-03T10:00:00Z", 1)],
  });
  const draw = async (ids: string[], options: Partial<StatementOptions> = {}) =>
    statementPdf(
      await readStatement(host, { accountIds: new Set(ids), from: "2026-01-01", to: NOW }),
      { ...OPTIONS, ...options },
      NOW,
    );
  const widthOf = async (bytes: Uint8Array) =>
    Math.round((await PDFDocument.load(bytes)).getPage(0).getWidth());

  it("goes on in more pages and starts each account in its own page", async () => {
    // 120 movements take three pages, and the dividend another one.
    expect(await pages(await draw(["uno", "valores"]))).toBe(4);
    expect(await pages(await draw(["uno", "dos"], { joint: true }))).toBe(3);
  });

  it("does not spend a page on an account with nothing, unless none has anything", async () => {
    expect(await pages(await draw(["uno", "dos"]))).toBe(3);
    expect(await pages(await draw(["dos"]))).toBe(1);
    const filters = { ...NO_FILTERS, kinds: NONE };
    expect(await pages(await draw(["uno", "dos"], { filters }))).toBe(2);
  });

  it("joins accounts of different kinds", async () => {
    expect(await pages(await draw(["uno", "valores"], { joint: true }))).toBe(3);
    expect(await pages(await draw(["valores"], { joint: true }))).toBe(1);
  });

  it("only prints what is chosen", async () => {
    const kinds = choose(ALL, ["Pago"], false);
    expect(await pages(await draw(["uno"], { filters: { ...NO_FILTERS, kinds } }))).toBe(1);
    expect(await pages(await draw(["uno"], { filters: { ...NO_FILTERS, kinds: NONE } }))).toBe(1);
  });

  it("turns the page when the columns do not fit", async () => {
    const columns = Object.keys(COLUMNS) as ColumnId[];
    // The empty ones are left out, so all of these still fit.
    expect(await widthOf(await draw(["uno"], { columns }))).toBe(595);
    const bought = activity("uno", "WITHDRAWAL", "2026-02-03T10:00:00Z", 1);
    const detailed = fakeHost({
      accounts: [one],
      activities: [bought],
      categories: [category("market", "Comida / Compra")],
      details: { [bought.id]: { payee: "Súper", categoryIds: ["market"] } },
    });
    const statement = await readStatement(detailed, {
      accountIds: new Set(["uno"]),
      from: "2026-01-01",
      to: NOW,
    });
    expect(await widthOf(await statementPdf(statement, { ...OPTIONS, columns }, NOW))).toBe(842);
  });
});
