import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { ALL, NONE, NO_FILTERS, choose } from "../lib/filters";
import { NOTHING as NO_ORIGIN } from "../lib/pension";
import { COLUMNS, NO_SETTINGS, type ColumnId } from "../lib/settings";
import { readShares } from "../lib/shares";
import { readStatement } from "../lib/statement";
import { account, activity, category, fakeHost } from "../test/fakeHost";
import { axisFor, ticksFor } from "./charts";
import { evolutionPdf } from "./evolution";
import { monthEnds } from "../lib/evolution";
import { goodsPdf } from "./goods";
import { pensionPdf } from "./pension";
import { sharesPdf } from "./shares";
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
  payeeId: "",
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

describe("days of a line", () => {
  it("writes years in a long one and months in a short one", () => {
    const labels = (from: string) => ticksFor(from, NOW).map(({ label }) => label);
    expect(labels("2022-03-01")).toEqual(["2023", "2024", "2025", "2026"]);
    expect(labels("2000-03-01")).toHaveLength(9);
    expect(labels("2025-09-15")).toEqual(["oct 25", "ene 26", "abr 26"]);
    expect(labels("2026-04-15")).toEqual(["may 26", "jun 26"]);
    expect(labels("2026-06-15")).toEqual(["15/06/2026"]);
  });
});

describe("shares", () => {
  const acme = { assetId: "acme", assetName: "Acme, S.A.", accountName: "Cartera" };
  const portfolio = account("valores", "Cartera", "SECURITIES");
  const draw = async (activities: ReturnType<typeof activity>[], quotes: Record<string, number>) =>
    sharesPdf(
      await readShares(
        fakeHost({ accounts: [portfolio], activities, quotes: { acme: quotes } }),
        NO_SETTINGS,
        NOW,
      ),
    );

  it("takes a page for all of them, another year by year and another for each one", async () => {
    const bought = activity("valores", "BUY", "2024-02-03T10:00:00Z", 100, {
      ...acme,
      quantity: "10",
      unitPrice: "10",
    });
    expect(await pages(await draw([bought], { "2026-06-29": 12 }))).toBe(3);
    const paid = activity("valores", "DIVIDEND", "2025-02-03T10:00:00Z", 8, { ...acme, tax: "2" });
    const sold = activity("valores", "SELL", "2025-03-03T10:00:00Z", 60, {
      ...acme,
      quantity: "5",
      unitPrice: "12",
    });
    expect(await pages(await draw([bought, paid, sold], { "2024-02-03": 10, "2026-06-29": 12 }))).toBe(3);
  });

  it("draws one bought today", async () => {
    const bought = activity("valores", "BUY", `${NOW}T10:00:00Z`, 0, { ...acme, quantity: "1" });
    expect(await pages(await draw([bought], { [NOW]: 12 }))).toBe(2);
  });
});

describe("pension", () => {
  it("adds the limit and the returns side by side to the page, also with money taken out", async () => {
    const origin = { before: 0, company: 100, me: 20, earned: -5, taken: -10 };
    const year = { day: NOW, value: 105, moved: origin, until: origin, yield: -0.04, units: 10 };
    const unit = { price: { day: NOW, value: 10.5 }, paid: 11 };
    const products = ["Plan", "Otro"].map((name) => ({ name, years: [year], last: NOW, unit }));
    expect(await pages(await pensionPdf({ now: NOW, products }))).toBe(2);
    expect(await pages(await pensionPdf({ now: NOW, products: products.slice(1) }))).toBe(1);
    const nothing = { ...year, value: 0, moved: NO_ORIGIN, until: NO_ORIGIN, yield: undefined };
    const empty = [{ name: "Plan", years: [nothing], last: NOW }];
    expect(await pages(await pensionPdf({ now: NOW, products: empty }))).toBe(1);
  });
});

describe("goods", () => {
  it("draws them with what they cost, and year by year when there is a past", async () => {
    const good = { id: "coche", group: "Vehículo" as const, name: "Coche", day: NOW, value: 8000 };
    const alone = { now: NOW, goods: [good], costs: [], history: [{ good, years: [], loans: [] }], apart: [] };
    expect(await pages(await goodsPdf(alone))).toBe(1);
    const car = { ...good, bought: "2024-06-30", price: 10000 };
    const rows = [{ name: "Gasolina", years: [0, 900, -20], monthly: 70 }];
    const cost = {
      good: car,
      years: [2024, 2025, 2026],
      rows,
      monthly: 70,
      since: { spent: 880, months: 24 },
      spent: 880,
      spentFrom: "2024-07-01",
    };
    const history = {
      good: car,
      years: [
        { year: 2024, start: 10000, end: 9000 },
        { year: 2025, start: 9000, end: 8400 },
        { year: 2026, start: 8400, end: 8000 },
      ],
      loans: [{ year: 2024, name: "Préstamo", owed: 0, lent: 5000, paid: 1100, interest: 100, left: 4000 }],
      interest: 100,
    };
    const report = { now: NOW, goods: [car], costs: [cost], history: [history], apart: [expense(5000)] };
    expect(await pages(await goodsPdf(report))).toBe(2);
  });
});

describe("financial state", () => {
  const state = {
    now: snapshot(NOW, 1000),
    lastYear: snapshot("2025-12-31", 0),
    yearAgo: snapshot("2025-06-30", 0),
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

  it("takes a page for the summary, another to compare and another for the detail", async () => {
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
    const compared = {
      ...full,
      yearAgo: snapshot("2025-06-30", 800),
      now: { ...full.now, groups: { ...full.now.groups, Acciones: 360 }, assets: 1360, total: 1360 },
      goods: [{ id: "casa", group: "Inmuebles" as const, name: "Vivienda habitual", day: NOW, value: 0 }],
    };
    expect(await pages(await financialStatePdf(compared))).toBe(3);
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

  it("prints the summary upright, then month by month, and the months lying down", async () => {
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
        // April is unusual.
        ...(index === 0 ? { months: twelve.map((value, month) => (month === 3 ? 200 : value)), total: 310 } : {}),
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
    expect(await widths(await yearPdf(full, NOW))).toEqual([595, 595, 595, 842, 842, 842]);
  });
});

describe("evolution", () => {
  const change = (year: number, outflow: number) => {
    const closing = snapshot(year === 2026 ? NOW : `${year}-12-31`, 200);
    return {
      year,
      before: snapshot(`${year - 1}-12-31`, 100),
      closing: {
        ...closing,
        groups: { ...closing.groups, Acciones: 150 },
        contributed: { ...closing.contributed, Acciones: 120 },
      },
      totals: {
        year,
        income: outflow ? 1000 : 0,
        outflow,
        extraordinaryIncome: 0,
        extraordinaryExpenses: 0,
        whole: true,
        categories: new Map(outflow ? [["Casa", outflow]] : []),
        sources: new Map(outflow ? [["Nómina", 900], ["Regalos", 100]] : []),
      },
      causes: { ...NO_CAUSES, saved: 1000 - outflow },
      gains: { Acciones: 10, Letras: 0, Previsión: 0 },
      returns: { Acciones: 0.1, Letras: undefined, Previsión: undefined },
      months: 12,
      fixed: outflow / 4,
      loans:
        year === 2025
          ? [{ name: "Préstamo", owed: 500, lent: 0, paid: 520, interest: 20, left: 0 }]
          : [],
    };
  };
  const evolution = (changes: ReturnType<typeof change>[]) => ({
    changes,
    months: monthEnds(changes[0].year, changes.at(-1)!.closing.day).map((day, index) => ({
      day,
      money: 100 + index,
      invested: 50,
      goods: 0,
      total: 150 + index,
    })),
    fixed: ["Casa"],
  });

  it("takes five pages, or three when nothing was earned or spent", async () => {
    // More was spent than earned in 2025: that column goes below zero.
    const changes = [change(2024, 400), change(2025, 1300), change(2026, 500)];
    expect(await pages(await evolutionPdf(evolution(changes)))).toBe(5);
    expect(await pages(await evolutionPdf(evolution([change(2026, 0)])))).toBe(3);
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
