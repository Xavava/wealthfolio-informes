import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { ALL, NONE, NO_FILTERS, choose } from "../lib/filters";
import { COLUMNS, NO_SETTINGS, type ColumnId } from "../lib/settings";
import { readStatement } from "../lib/statement";
import { account, activity, category, fakeHost } from "../test/fakeHost";
import { axisFor } from "./charts";
import { evolutionPdf } from "./evolution";
import { financialStatePdf } from "./state";
import { statementPdf, type StatementOptions } from "./statement";
import { yearPdf } from "./year";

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
};
const snapshot = (day: string, cash: number) => ({
  day,
  groups: { ...NOTHING, Cuentas: cash, Deudas: 0 },
  contributed: { Cuentas: 0, Acciones: 0, Letras: 0, Previsión: 0 },
  loans: NOTHING,
  assets: cash,
  total: cash,
});
const NO_CAUSES = {
  saved: 0,
  extraordinaryIncome: 0,
  extraordinaryExpenses: 0,
  investments: 0,
  outside: 0,
  property: 0,
  vehicle: 0,
  goods: 0,
  rest: 0,
};
const expense = (amount: number) => ({
  id: String(amount),
  accountId: "banco",
  type: "WITHDRAWAL",
  day: "2025-05-05",
  amount,
  payee: "",
  text: "Taller · Compra con tarjeta",
  parts: [],
  unlinked: false,
  category: "Automóvil",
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

describe("financial state", () => {
  const state = {
    now: snapshot(NOW, 1000),
    lastYear: snapshot("2025-12-31", 0),
    causes: { ...NO_CAUSES, saved: 1200, vehicle: -200 },
    extraordinaryDays: [],
    monthlyExpenses: 0,
    debts: [],
    cash: [],
    shares: [],
    locked: [],
    bills: [],
    pensions: [],
    goods: [],
  };

  it("takes one page for the summary and another for the detail, if there is any", async () => {
    expect(await pages(await financialStatePdf(state))).toBe(1);
    const full = {
      ...state,
      monthlyExpenses: 100,
      home: 500,
      extraordinaryDays: ["2026-03-01"],
      cash: [{ name: "Cuenta", value: 1000 }],
      shares: ["Acme, S.A.", "Beta", "Gamma"].map((name) => ({
        name,
        value: 120,
        quantity: 10,
        price: 12,
        cost: 100,
        sector: "Finanzas",
      })),
      locked: [{ name: "Acme", day: "2030-04-01", quantity: 4, value: 48 }],
      bills: [
        { name: "Letras", day: "2026-09-01", quantity: 2, value: 2000 },
        { name: "Letras", quantity: 1, value: 1000 },
      ],
    };
    expect(await pages(await financialStatePdf(full))).toBe(2);
  });
});

describe("year report", () => {
  const twelve = new Array<number>(12).fill(10);
  const none = new Array<number>(12).fill(0);
  const row = (name: string) => ({ name, months: twelve, total: 120 });
  const widths = async (bytes: Uint8Array) =>
    (await PDFDocument.load(bytes)).getPages().map((page) => Math.round(page.getWidth()));
  const empty = {
    year: 2026,
    from: "2026-01-01",
    to: NOW,
    income: 0,
    outflow: 0,
    averageYears: [],
    extraordinaryIncome: [],
    extraordinaryExpenses: [],
    months: none.map(() => ({ income: 0, outflow: 0, saved: 0 })),
    categories: [],
    sources: [],
    largest: [],
    payees: [],
    withoutPayee: { count: 0, amount: 0 },
    unlinked: [],
    investments: { yields: [], trades: [], soldShares: false, put: none, back: none, flows: [] },
  };

  it("draws a year with nothing", async () => {
    expect(await widths(await yearPdf(empty, NOW))).toEqual([595, 842]);
  });

  it("prints the summary upright and the months lying down, as many as it needs", async () => {
    const full = {
      ...empty,
      year: 2025,
      from: "2025-01-01",
      to: "2025-12-31",
      income: 1200,
      outflow: 600,
      previous: { income: 1000, outflow: 500 },
      averageYears: [2022, 2023, 2024],
      extraordinaryIncome: [{ id: "uno", day: "2025-05-05", amount: 5000 }],
      extraordinaryExpenses: [expense(900)],
      months: twelve.map(() => ({ income: 100, outflow: 50, saved: 15 })),
      categories: Array.from({ length: 10 }, (_, index) => ({
        ...row(`Categoría ${index}`),
        previous: 100 + index,
        average: 90,
        fixed: index < 4,
        parts: ["Una", "Dos", "Tres", "Cuatro"].map((name) => ({ ...row(name), previous: 10 })),
      })),
      sources: [row("Nómina")],
      largest: [expense(90), expense(80)],
      payees: [{ name: "Súper", count: 3, amount: 200 }],
      withoutPayee: { count: 2, amount: 170 },
      unlinked: [30],
      investments: {
        yields: [
          { name: "Acme", kind: "Dividendos" as const, gross: 9, fee: 1, tax: 2, net: 6, previous: 5 },
        ],
        trades: [{ name: "Acme", unitsBought: 1, bought: 9, unitsSold: 0, sold: 0 }],
        soldShares: true,
        put: twelve,
        back: none,
        flows: [
          { group: "Acciones" as const, name: "Acciones", amount: 120 },
          { name: "Cuenta aparte", amount: -20 },
        ],
      },
    };
    expect(await widths(await yearPdf(full, NOW))).toEqual([595, 595, 842, 842, 842]);
  });
});

describe("evolution", () => {
  const change = (year: number, outflow: number) => ({
    year,
    before: snapshot(`${year - 1}-12-31`, 100),
    closing: snapshot(year === 2026 ? NOW : `${year}-12-31`, 200),
    totals: {
      year,
      income: outflow ? 1000 : 0,
      outflow,
      extraordinaryIncome: 0,
      extraordinaryExpenses: 0,
      whole: true,
      categories: new Map(outflow ? [["Casa", outflow]] : []),
    },
    causes: { ...NO_CAUSES, saved: 1000 - outflow },
    gains: { Acciones: 10, Letras: 0, Previsión: 0 },
    shareReturn: 0.1,
  });

  it("takes three pages, or two when nothing was spent", async () => {
    // More was spent than earned in 2025: that column goes below zero.
    const changes = [change(2024, 400), change(2025, 1300), change(2026, 500)];
    expect(await pages(await evolutionPdf(changes))).toBe(3);
    expect(await pages(await evolutionPdf([change(2026, 0)]))).toBe(2);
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
