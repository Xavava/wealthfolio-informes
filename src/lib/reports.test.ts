import { describe, expect, it } from "vitest";
import { account, activity, category, fakeHost, holding, thing } from "../test/fakeHost";
import { mapLimited, readActivities } from "./host";
import { NO_SETTINGS, groupOf, loadSettings, saveSettings } from "./settings";
import { readClosings, readFinancialState, readUnits, readWealth } from "./wealth";
import { NO_CATEGORY, NO_SUBCATEGORY } from "./filters";
import { readLargeIncomes, readYear, readYears } from "./year";

const NOW = "2026-06-30";

const bank = account("banco", "Cuenta corriente", "CASH");
const shares = account("valores", "Cartera", "SECURITIES");
const bills = account("letras", "Letras del Tesoro", "SECURITIES");
const pension = account("plan", "Plan de pensiones", "SECURITIES");
const card = account("tarjeta", "Tarjeta", "CREDIT_CARD");

describe("host", () => {
  it("keeps the order and never goes over the limit", async () => {
    let running = 0;
    let most = 0;
    const result = await mapLimited([5, 1, 3, 2], async (value) => {
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, value));
      running -= 1;
      return value * 10;
    }, 2);
    expect(result).toEqual([50, 10, 30, 20]);
    expect(most).toBe(2);
  });

  it("reads every page and leaves out what is not posted", async () => {
    const activities = Array.from({ length: 1000 }, () =>
      activity("banco", "DEPOSIT", "2026-01-01T10:00:00Z", 1),
    );
    activities.push(activity("banco", "DEPOSIT", "2026-01-02T10:00:00Z", 1, { status: "DRAFT" }));
    const host = fakeHost({ accounts: [bank], activities });
    expect(await readActivities(host, ["banco"])).toHaveLength(1000);
  });

  it("reads exactly two full pages", async () => {
    const activities = Array.from({ length: 1000 }, () =>
      activity("banco", "DEPOSIT", "2026-01-01T10:00:00Z", 1),
    );
    const host = fakeHost({ accounts: [bank], activities });
    expect(await readActivities(host, ["banco"])).toHaveLength(1000);
  });
});

describe("settings", () => {
  it("guesses the group of each account until the user chooses another", () => {
    const groups = [bank, shares, bills, pension, card].map((item) => groupOf(item, NO_SETTINGS));
    expect(groups).toEqual(["Cuentas", "Acciones", "Letras", "Previsión", "Deudas"]);
    const moved = { ...NO_SETTINGS, groups: { banco: "Previsión" as const } };
    expect(groupOf(bank, moved)).toBe("Previsión");
  });

  it("comes back as it was saved", async () => {
    const stored = new Map<string, string>();
    const storage = {
      get: async (key: string) => stored.get(key) ?? null,
      set: async (key: string, value: string) => void stored.set(key, value),
    };
    expect(await loadSettings(storage)).toEqual(NO_SETTINGS);
    const settings = {
      groups: { banco: "Previsión" as const },
      extraordinary: [{ id: "a", day: "2026-01-01", amount: 5 }],
      releases: [{ asset: "Acme", name: "Acme", quantity: 4, day: "2030-04-01" }],
      columns: ["day" as const, "payee" as const],
    };
    await saveSettings(storage, settings);
    expect(await loadSettings(storage)).toEqual(settings);
    // Saved by a version that had fewer settings.
    stored.set("settings", JSON.stringify({ groups: settings.groups }));
    expect(await loadSettings(storage)).toEqual({ ...NO_SETTINGS, groups: settings.groups });
  });
});

describe("wealth", () => {
  const host = fakeHost({
    accounts: [bank, shares, bills, pension, card],
    activities: [
      activity("banco", "DEPOSIT", "2025-03-01T10:00:00Z", 5000),
      activity("banco", "WITHDRAWAL", "2026-02-01T10:00:00Z", 1000),
      activity("tarjeta", "WITHDRAWAL", "2025-12-20T10:00:00Z", 80),
      activity("tarjeta", "INTEREST", "2026-01-20T10:00:00Z", 2),
      activity("tarjeta", "TRANSFER_IN", "2026-01-25T10:00:00Z", 60),
    ],
    holdings: {
      valores: [
        holding("Acme", 10, 12, { costBasis: { base: 100 } }),
        holding("Efectivo", 0, 0, { holdingType: "cash", marketValue: { base: 0 } }),
      ],
      letras: [holding("Letras", 3, 1000)],
      plan: [holding("Fondo", 50, 2, { costBasis: { base: 90 } })],
    },
    valuations: {
      valores: { "2025-12-31": 90 },
      letras: { "2025-12-31": 2000 },
      plan: { "2025-12-31": 95 },
    },
    things: [
      thing("Casa", "property", 250000, {
        purchaseDate: "2010-05-01",
        purchasePrice: "150000",
      }),
      thing("Coche", "vehicle", 9000),
      thing("Hipoteca", "liability", 40000),
    ],
    quotes: {
      Casa: { "2025-06-30": 240000, "2026-06-30": 250000, "2026-12-31": 260000 },
      Coche: { "2025-01-01": 10000, "2026-06-01": 9000 },
      Hipoteca: { "2024-01-01": 50000, "2026-01-15": 40000 },
    },
  });

  it("adds up what there was at the end of each year and today", async () => {
    const wealth = await readWealth(host, NO_SETTINGS, NOW);
    const [before, now] = await readClosings(host, wealth, 2025);
    expect(before.day).toBe("2025-12-31");
    expect(before.groups).toEqual({
      Inmuebles: 240000,
      Cuentas: 5000,
      Acciones: 90,
      Letras: 2000,
      Vehículo: 10000,
      Previsión: 95,
      "Otros bienes": 0,
      Deudas: -50080,
    });
    expect(now.day).toBe(NOW);
    expect(now.groups).toEqual({
      Inmuebles: 250000,
      Cuentas: 4000,
      Acciones: 120,
      Letras: 3000,
      Vehículo: 9000,
      Previsión: 100,
      "Otros bienes": 0,
      // A card charges its interest: 80 + 2 − 60.
      Deudas: -40022,
    });
    expect(now.total).toBe(now.assets + now.groups.Deudas);
  });

  it("lists what is behind each figure", async () => {
    const wealth = await readWealth(host, NO_SETTINGS, NOW);
    const state = await readFinancialState(host, wealth);
    expect(state.cash).toEqual([{ name: "Cuenta corriente", value: 4000 }]);
    expect(state.shares).toEqual([
      { name: "Acme", asset: "Acme", value: 120, quantity: 10, price: 12, cost: 100 },
    ]);
    expect(state.locked).toEqual([]);
    expect(state.bills).toEqual([{ name: "Letras", day: undefined, quantity: 3, value: 3000 }]);
    expect(state.goods).toEqual([
      { name: "Casa", day: "2026-06-30", value: 250000, bought: "2010-05-01", price: 150000 },
      { name: "Coche", day: "2026-06-01", value: 9000, bought: undefined, price: undefined },
    ]);
  });

  it("splits shares and Letras by the days written down, while they are still to come", async () => {
    const release = (name: string, quantity: number, day: string) => ({
      asset: name,
      name,
      quantity,
      day,
    });
    const settings = {
      ...NO_SETTINGS,
      releases: [
        release("Acme", 3, "2031-04-01"),
        release("Acme", 4, "2030-04-01"),
        release("Letras", 2, "2026-07-01"),
        // Its day has already come, so nothing is known about what replaced it.
        release("Letras", 1, NOW),
        release("Vendida", 5, "2030-04-01"),
      ],
    };
    const state = await readFinancialState(host, await readWealth(host, settings, NOW));
    expect(state.locked).toEqual([
      { name: "Acme", day: "2030-04-01", quantity: 4, value: 48 },
      { name: "Acme", day: "2031-04-01", quantity: 3, value: 36 },
    ]);
    expect(state.bills).toEqual([
      { name: "Letras", day: "2026-07-01", quantity: 2, value: 2000 },
      { name: "Letras", day: undefined, quantity: 1, value: 1000 },
    ]);
  });

  it("never splits more units than there are", async () => {
    const settings = {
      ...NO_SETTINGS,
      releases: ["2026-09-01", "2026-08-01"].map((day) => ({
        asset: "Letras",
        name: "Letras",
        quantity: 2,
        day,
      })),
    };
    const { bills: parts } = await readFinancialState(host, await readWealth(host, settings, NOW));
    expect(parts.map(({ day, quantity }) => [day, quantity])).toEqual([
      ["2026-08-01", 2],
      ["2026-09-01", 1],
    ]);
  });

  it("offers for the dates only shares and Letras, adding up all the accounts", async () => {
    const other = account("otra", "Otra cartera", "SECURITIES");
    const twice = fakeHost({
      accounts: [bank, shares, other, pension],
      holdings: {
        valores: [holding("Acme", 10, 12), holding("Efectivo", 5, 1, { holdingType: "cash" })],
        otra: [holding("Acme", 5, 12)],
        plan: [holding("Fondo", 50, 2)],
      },
    });
    expect(await readUnits(twice, [bank, shares, other, pension], NO_SETTINGS)).toEqual([
      { asset: "Acme", name: "Acme", quantity: 15 },
    ]);
  });

  it("shows an account in the group the user chose", async () => {
    const settings = { ...NO_SETTINGS, groups: { banco: "Previsión" as const } };
    const state = await readFinancialState(host, await readWealth(host, settings, NOW));
    expect(state.cash).toEqual([]);
    expect(state.pensions.map(({ name }) => name)).toEqual(["Cuenta corriente", "Fondo"]);
  });

  it("joins a share held in two accounts", async () => {
    const other = account("otra", "Otra cartera", "SECURITIES");
    const twice = fakeHost({
      accounts: [shares, other],
      holdings: {
        valores: [holding("Acme", 10, 12, { costBasis: { base: 100 } })],
        otra: [holding("Acme", 5, 12, { costBasis: { base: 70 } })],
      },
    });
    const state = await readFinancialState(twice, await readWealth(twice, NO_SETTINGS, NOW));
    expect(state.shares).toEqual([
      { name: "Acme", asset: "Acme", value: 180, quantity: 15, price: 12, cost: 170 },
    ]);
  });

  it("refuses to add up other currencies or shares without a price", async () => {
    const dollars = fakeHost({ accounts: [account("usd", "Dólares", "CASH", { currency: "USD" })] });
    await expect(readWealth(dollars, NO_SETTINGS, NOW)).rejects.toThrow("solo admiten euros");
    const unpriced = fakeHost({
      accounts: [shares],
      holdings: { valores: [holding("Acme", 1, 0, { marketValue: { base: null } })] },
    });
    const wealth = await readWealth(unpriced, NO_SETTINGS, NOW);
    await expect(readClosings(unpriced, wealth, 2026)).rejects.toThrow("Falta la cotización");
  });
});

/** Twelve months with something only in some of them. */
const only = (amounts: Record<number, number>) =>
  Array.from({ length: 12 }, (_, month) => amounts[month] ?? 0);

describe("investments", () => {
  const apart = account("aparte", "Cuenta aparte", "CASH");
  const move = (id: string, type: string, date: string, amount: number, extra = {}) =>
    activity(id, type, date, amount, extra);
  const at = { assetName: "Acme", quantity: "10" };
  const pays = move("banco", "TRANSFER_OUT", "2026-01-31T12:00:00Z", 503);
  // The other half arrives in the next month: what counts is when it leaves the bank.
  const arrives = move("valores", "TRANSFER_IN", "2026-02-02T12:00:00Z", 503);
  const returns = move("valores", "TRANSFER_OUT", "2026-03-10T12:00:00Z", 79);
  const collects = move("banco", "TRANSFER_IN", "2026-03-10T12:00:00Z", 79);
  const other = move("aparte", "TRANSFER_OUT", "2026-03-11T12:00:00Z", 60);
  const otherArrives = move("letras", "TRANSFER_IN", "2026-03-11T12:00:00Z", 60);
  const host = fakeHost({
    accounts: [bank, apart, shares, bills, pension, card],
    activities: [
      pays,
      arrives,
      returns,
      collects,
      other,
      otherArrives,
      move("valores", "BUY", "2026-02-02T13:00:00Z", 503, { ...at, fee: "2", tax: "1" }),
      move("valores", "DIVIDEND", "2026-03-10T11:00:00Z", 79, { ...at, fee: "2", tax: "19" }),
      move("valores", "DIVIDEND", "2025-03-10T11:00:00Z", 50, at),
      move("valores", "DIVIDEND", "2025-09-10T11:00:00Z", 70, at),
      move("letras", "INTEREST", "2026-04-10T11:00:00Z", 30),
      move("letras", "SELL", "2026-04-11T11:00:00Z", 998, { assetName: "Bono", quantity: "1", fee: "2" }),
      // The bank's own interest is already in the year's income.
      move("banco", "INTEREST", "2026-04-10T11:00:00Z", 5),
    ],
    pairs: [
      [pays.id, arrives.id],
      [returns.id, collects.id],
      [other.id, otherArrives.id],
    ],
    details: { [pays.id]: {}, [collects.id]: {} },
    saved: [
      { day: "2026-01-31", amount: 503 },
      { day: "2026-03-10", amount: -79 },
    ],
  });

  it("adds up what each one has paid and what it costs to trade", async () => {
    const { investments } = await readYear(host, NO_SETTINGS, 2026, NOW);
    expect(investments.yields).toEqual([
      { name: "Acme", kind: "Dividendos", gross: 100, fee: 2, tax: 19, net: 79, previous: 50 },
      { name: "letras", kind: "Intereses", gross: 30, fee: 0, tax: 0, net: 30, previous: 0 },
      { name: "Compras y ventas", kind: "Comisiones", gross: 0, fee: 4, tax: 1, net: -5, previous: 0 },
    ]);
    expect(investments.trades).toEqual([
      { name: "Bono", unitsBought: 0, bought: 0, unitsSold: 1, sold: 998 },
      { name: "Acme", unitsBought: 10, bought: 503, unitsSold: 0, sold: 0 },
    ]);
    expect(investments.soldShares).toBe(false);
  });

  it("follows the money of the accounts in Spending, on the day it leaves or reaches them", async () => {
    const { investments, months } = await readYear(host, NO_SETTINGS, 2026, NOW);
    expect(investments.put).toEqual(only({ 0: 503 }));
    expect(investments.back).toEqual(only({ 2: 79 }));
    expect(months.map(({ saved }) => saved)).toEqual(only({ 0: 503, 2: -79 }));
  });

  it("takes the group the user chose for each account", async () => {
    const settings = { ...NO_SETTINGS, groups: { letras: "Acciones" as const } };
    const { investments } = await readYear(host, settings, 2026, NOW);
    expect(investments.soldShares).toBe(true);
  });
});

describe("year", () => {
  const prize = activity("banco", "DEPOSIT", "2026-03-05T10:00:00Z", 20000, {
    description: "Premio",
  });
  const host = fakeHost({
    accounts: [bank],
    activities: [
      prize,
      activity("banco", "DEPOSIT", "2026-01-31T10:00:00Z", 2000, { description: "Nómina" }),
      activity("banco", "DEPOSIT", "2026-02-10T10:00:00Z", 5000, { description: "No cuenta" }),
      activity("banco", "DEPOSIT", "2026-02-11T10:00:00Z", 50),
    ],
    categories: [
      category("food", "Alimentación"),
      category("market", "Alimentación / Supermercado"),
      category("home", "Casa"),
      category("salary", "Nómina"),
      category("prize", "Premios"),
    ],
    spending: [
      { day: "2026-01-31", categoryId: "salary", amount: 2000, income: true },
      { day: "2026-03-05", categoryId: "prize", amount: 20000, income: true },
      { day: "2026-01-10", categoryId: "market", amount: 300 },
      { day: "2026-02-10", categoryId: "food", amount: 100 },
      { day: "2026-02-11", categoryId: "gone", amount: 40 },
      { day: "2025-02-10", categoryId: "market", amount: 200 },
      { day: "2025-03-10", categoryId: "home", amount: 60 },
      { day: "2025-09-10", categoryId: "home", amount: 900 },
      { day: "2025-01-31", categoryId: "salary", amount: 1900, income: true },
    ],
  });
  const settings = {
    ...NO_SETTINGS,
    extraordinary: [{ id: prize.id, day: "2026-03-05", amount: 20000 }],
  };

  it("compares the current year with the same days of the last one", async () => {
    const summary = await readYear(host, settings, 2026, NOW);
    expect(summary).toMatchObject({
      from: "2026-01-01",
      to: NOW,
      income: 2000,
      outflow: 440,
      previousIncome: 1900,
      previousOutflow: 260,
    });
    expect(summary.months[0]).toEqual({ income: 2000, outflow: 300, saved: 0 });
    expect(summary.months[2]).toEqual({ income: 0, outflow: 0, saved: 0 });
    expect(
      summary.categories.map(({ name, total, previous }) => ({ name, total, previous })),
    ).toEqual([
      { name: "Alimentación", total: 400, previous: 200 },
      { name: NO_CATEGORY, total: 40, previous: 0 },
      { name: "Casa", total: 0, previous: 60 },
    ]);
    expect(summary.sources).toEqual([
      { name: "Premios", months: only({ 2: 20000 }), total: 20000 },
      { name: "Nómina", months: only({ 0: 2000 }), total: 2000 },
    ]);
  });

  it("divides into subcategories only the categories that have them", async () => {
    const { categories } = await readYear(host, settings, 2026, NOW);
    expect(categories.map(({ name, parts }) => [name, parts])).toEqual([
      [
        "Alimentación",
        [
          { name: "Supermercado", months: only({ 0: 300 }), total: 300 },
          { name: NO_SUBCATEGORY, months: only({ 1: 100 }), total: 100 },
        ],
      ],
      [NO_CATEGORY, []],
      ["Casa", []],
    ]);
  });

  it("compares a finished year with all of the one before", async () => {
    const summary = await readYear(host, settings, 2025, NOW);
    expect(summary).toMatchObject({ to: "2025-12-31", income: 1900, outflow: 1160 });
  });

  it("sets the extraordinary incomes of each year apart", async () => {
    expect(await readYears(host, settings, 2023, NOW)).toEqual([
      { year: 2025, income: 1900, outflow: 1160, extraordinary: 0 },
      { year: 2026, income: 2000, outflow: 440, extraordinary: 20000 },
    ]);
  });

  it("offers only the large incomes the report counts", async () => {
    const incomes = await readLargeIncomes(host, 2026, NOW);
    expect(incomes.map(({ description }) => description)).toEqual(["Premio", "Nómina"]);
  });
});
