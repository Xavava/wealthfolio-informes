import { describe, expect, it } from "vitest";
import { account, activity, category, fakeHost, holding, thing } from "../test/fakeHost";
import { mapLimited, readActivities } from "./host";
import { NO_SETTINGS, groupOf, loadSettings, saveSettings } from "./settings";
import { readClosings, readFinancialState, readUnits, readWealth } from "./wealth";
import { NO_CATEGORY, NO_SUBCATEGORY } from "./filters";
import { causesOf } from "./causes";
import { readEvolution, returnOn } from "./evolution";
import { readLarge, readYear, readYears } from "./year";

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
      extraordinaryExpenses: [{ id: "b", day: "2026-01-02", amount: 7 }],
      fixed: ["Vivienda"],
      releases: [{ asset: "Acme", name: "Acme", quantity: 4, day: "2030-04-01" }],
      contributors: { "plan aportacion": "company" as const },
      costs: { piso: { categories: ["casa"], payees: ["luz"] } },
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
        holding("Acme", 10, 12, {
          costBasis: { base: 100 },
          instrument: {
            id: "Acme",
            name: "Acme",
            classifications: { sectors: [{ topLevelCategory: { name: "Financials" } }] },
          },
        }),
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
    const [before, now] = await readClosings(host, wealth, 2026);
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
    expect(state.yearAgo.day).toBe("2025-06-30");
    expect(state.cash).toEqual([{ name: "Cuenta corriente", value: 4000 }]);
    expect(state.shares).toEqual([
      {
        name: "Acme",
        asset: "Acme",
        value: 120,
        quantity: 10,
        price: 12,
        cost: 100,
        sector: "Finanzas",
      },
    ]);
    expect(state.locked).toEqual([]);
    expect(state.bills).toEqual([{ name: "Letras", day: undefined, quantity: 3, value: 3000 }]);
    expect(state.goods).toEqual([
      { id: "Casa", group: "Inmuebles", name: "Casa", day: "2026-06-30", value: 250000, bought: "2010-05-01", price: 150000 },
      { id: "Coche", group: "Vehículo", name: "Coche", day: "2026-06-01", value: 9000, bought: undefined, price: undefined },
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
    await expect(readClosings(unpriced, wealth, 2027)).rejects.toThrow("Falta la cotización");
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
    expect(investments.flows).toEqual([{ group: "Acciones", name: "Acciones", amount: 424 }]);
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
  const spend = (day: string, amount: number, type = "WITHDRAWAL", extra = {}) =>
    activity("banco", type, `${day}T10:00:00Z`, amount, extra);
  const market = spend("2026-01-10", 300);
  const food = spend("2026-02-10", 100);
  const refund = spend("2026-02-12", 20, "CREDIT");
  const gone = spend("2026-02-11", 40, "TRANSFER_OUT");
  const car = spend("2026-04-01", 9000, "WITHDRAWAL", { description: "Taller · Coche nuevo" });
  const salary = spend("2026-01-31", 1100, "DEPOSIT", { description: "Nómina" });
  // The same day, so that only the category tells them apart.
  const bonus = spend("2026-01-31", 1000, "DEPOSIT", { description: "Bonus" });
  const host = fakeHost({
    accounts: [bank],
    activities: [
      prize,
      market,
      food,
      refund,
      gone,
      car,
      salary,
      bonus,
      activity("banco", "DEPOSIT", "2026-02-10T10:00:00Z", 5000, { description: "No cuenta" }),
      activity("banco", "DEPOSIT", "2026-02-11T10:00:00Z", 50),
    ],
    details: {
      [market.id]: { payee: "Súper", categoryIds: ["market"], spent: 300 },
      [food.id]: { payee: "Súper", categoryIds: ["food", "home"], split: true, spent: 100 },
      [refund.id]: { payee: "Súper", categoryIds: ["market"], spent: -20 },
      [gone.id]: { spent: 40, unlinked: true },
      [salary.id]: { categoryIds: ["cat_income_salary"] },
      [prize.id]: { categoryIds: ["prize"] },
      [bonus.id]: {},
      [car.id]: { categoryIds: ["car"], spent: 9000 },
    },
    categories: [
      category("food", "Alimentación"),
      category("market", "Alimentación / Supermercado"),
      category("home", "Vivienda"),
      category("car", "Automóvil"),
      category("salary", "Nómina", "income_sources"),
      category("cat_income_salary", "Trabajo / Nómina", "income_sources"),
      category("prize", "Premios", "income_sources"),
    ],
    spending: [
      { day: "2026-01-31", categoryId: "salary", amount: 2000, income: true },
      { day: "2026-03-05", categoryId: "prize", amount: 20000, income: true },
      { day: "2026-01-10", categoryId: "market", amount: 300 },
      { day: "2026-02-10", categoryId: "food", amount: 50 },
      { day: "2026-02-10", categoryId: "home", amount: 50 },
      { day: "2026-02-12", categoryId: "market", amount: -20 },
      { day: "2026-02-11", categoryId: "", amount: 40 },
      { day: "2026-04-01", categoryId: "car", amount: 9000 },
      { day: "2025-01-10", categoryId: "market", amount: 200 },
      { day: "2025-03-10", categoryId: "home", amount: 60 },
      { day: "2025-09-10", categoryId: "home", amount: 900 },
      { day: "2025-01-31", categoryId: "salary", amount: 1900, income: true },
      { day: "2024-01-10", categoryId: "market", amount: 100 },
      // The records begin here: this year is not whole.
      { day: "2023-05-10", categoryId: "market", amount: 7 },
    ],
  });
  const settings = {
    ...NO_SETTINGS,
    extraordinary: [{ id: prize.id, day: "2026-03-05", amount: 20000 }],
    extraordinaryExpenses: [
      { id: car.id, day: "2026-04-01", amount: 1 },
      { id: "no está", day: "2026-04-02", amount: 500 },
    ],
  };

  it("sets the extraordinary apart and compares with the same days of the last year", async () => {
    const summary = await readYear(host, settings, 2026, NOW);
    expect(summary).toMatchObject({
      from: "2026-01-01",
      to: NOW,
      income: 2000,
      // The car goes apart with what it costs now, and what is gone takes nothing away.
      outflow: 420,
      previous: { income: 1900, outflow: 260 },
      averageYears: [2024, 2025],
    });
    expect(summary.extraordinaryExpenses.map(({ amount, category: name }) => [amount, name])).toEqual([
      [9000, "Automóvil"],
    ]);
    expect(summary.months[0]).toEqual({ income: 2000, outflow: 300, saved: 0 });
    expect(summary.months[2]).toEqual({ income: 0, outflow: 0, saved: 0 });
    expect(summary.months[3]).toEqual({ income: 0, outflow: 0, saved: 0 });
    expect(
      summary.categories.map(({ name, total, previous, average, fixed }) => [
        name,
        total,
        previous,
        average,
        fixed,
      ]),
    ).toEqual([
      ["Alimentación", 330, 200, 150, false],
      ["Vivienda", 50, 60, 30, true],
      [NO_CATEGORY, 40, 0, 0, false],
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
          { name: "Supermercado", months: only({ 0: 300, 1: -20 }), total: 280, previous: 200 },
          { name: NO_SUBCATEGORY, months: only({ 1: 50 }), total: 50, previous: 0 },
        ],
      ],
      ["Vivienda", []],
      [NO_CATEGORY, []],
    ]);
  });

  it("lists the largest expenses, who got the most and the transfers without their half", async () => {
    const summary = await readYear(host, settings, 2026, NOW);
    expect(summary.largest.map(({ amount, category: name }) => [amount, name])).toEqual([
      [300, "Alimentación / Supermercado"],
      [100, "Varias"],
      [40, NO_CATEGORY],
    ]);
    expect(summary.payees).toEqual([{ name: "Súper", count: 3, amount: 380 }]);
    expect(summary.withoutPayee).toEqual({ count: 1, amount: 40 });
    expect(summary.unlinked).toEqual([40]);
  });

  it("compares a finished year with all of the one before, if its records are whole", async () => {
    const summary = await readYear(host, settings, 2025, NOW);
    expect(summary).toMatchObject({ to: "2025-12-31", income: 1900, outflow: 1160 });
    // With only one year before there is no average, and 2023 does not count.
    expect(summary.averageYears).toEqual([]);
    expect((await readYear(host, settings, 2024, NOW)).previous).toBeUndefined();
  });

  it("gives each year with its categories", async () => {
    const years = await readYears(host, settings, ["banco"], 2025, NOW);
    expect(
      years.map(({ categories, sources, ...rest }) => ({
        ...rest,
        categories: [...categories],
        sources: [...sources],
      })),
    ).toEqual([
      {
        year: 2025,
        income: 1900,
        outflow: 1160,
        extraordinaryIncome: 0,
        extraordinaryExpenses: 0,
        whole: true,
        categories: [
          ["Alimentación", 200],
          ["Vivienda", 960],
        ],
        sources: [["Nómina", 1900]],
      },
      {
        year: 2026,
        income: 2000,
        outflow: 420,
        extraordinaryIncome: 20000,
        extraordinaryExpenses: 9000,
        whole: true,
        categories: [
          ["Alimentación", 330],
          ["Vivienda", 50],
          [NO_CATEGORY, 40],
          ["Automóvil", 0],
        ],
        // The prize is extraordinary: nothing of it is left.
        sources: [
          ["Nómina", 2000],
          ["Premios", 0],
        ],
      },
    ]);
  });

  it("offers only the large movements the report counts, and never a salary", async () => {
    const { incomes, expenses } = await readLarge(host, 2026, NOW);
    expect(incomes.map(({ description }) => description)).toEqual(["Premio", "Bonus"]);
    expect(expenses).toEqual([
      {
        id: car.id,
        day: "2026-04-01",
        amount: 9000,
        description: "Taller · Coche nuevo",
        detail: "Automóvil",
      },
    ]);
  });
});

describe("causes", () => {
  const other = account("aparte", "Cuenta aparte", "CASH");
  const move = (id: string, type: string, day: string, amount: number) =>
    activity(id, type, `${day}T10:00:00Z`, amount);
  const pays = move("banco", "TRANSFER_OUT", "2025-04-10", 1000);
  const arrives = move("valores", "TRANSFER_IN", "2025-04-10", 1000);
  const car = move("banco", "WITHDRAWAL", "2025-05-10", 4000);
  // The company puts this in the plan: it never goes through the user's accounts.
  const company = move("plan", "TRANSFER_IN", "2025-06-10", 300);
  const host = fakeHost({
    accounts: [bank, other, shares, pension],
    activities: [
      move("banco", "DEPOSIT", "2025-01-10", 10000),
      move("banco", "WITHDRAWAL", "2025-01-11", 2000),
      move("aparte", "DEPOSIT", "2025-02-10", 55),
      pays,
      arrives,
      car,
      company,
    ],
    pairs: [[pays.id, arrives.id]],
    details: {
      [pays.id]: {},
      [car.id]: { categoryIds: ["car"], spent: 4000 },
    },
    categories: [category("car", "Automóvil"), category("home", "Vivienda")],
    spending: [
      { day: "2025-01-10", categoryId: "salary", amount: 10000, income: true },
      { day: "2025-01-11", categoryId: "home", amount: 2000 },
      { day: "2025-05-10", categoryId: "car", amount: 4000 },
    ],
    holdings: { valores: [holding("Acme", 10, 120)], plan: [holding("Fondo", 1, 310)] },
    valuations: {
      valores: { "2025-04-10": 1000, "2025-12-31": 1100, [NOW]: 1200 },
      plan: { "2025-12-31": 305, [NOW]: 310 },
    },
    contributions: {
      valores: { "2025-04-10": 1000 },
      plan: { "2025-06-10": 300 },
    },
    things: [
      thing("Casa", "property", 200000),
      thing("Coche", "vehicle", 9000),
      thing("Préstamo", "liability", 4500, { linkedAssetId: "Coche" }),
    ],
    quotes: {
      Casa: { "2020-01-01": 180000, "2025-06-30": 190000, "2026-06-30": 200000 },
      Coche: { "2025-05-10": 10000, "2026-06-30": 9000 },
      Préstamo: { "2025-05-10": 6000, "2026-06-01": 4500 },
    },
  });
  const settings = {
    ...NO_SETTINGS,
    extraordinaryExpenses: [{ id: car.id, day: "2025-05-10", amount: 4000 }],
  };

  it("explains the whole change of each year", async () => {
    const wealth = await readWealth(host, settings, NOW);
    const {
      changes: [first, second],
    } = await readEvolution(host, wealth, 2025);
    expect(first.causes).toEqual({
      saved: 8000,
      extraordinaryIncome: 0,
      extraordinaryExpenses: -4000,
      // The shares won 100, and the plan 5.
      investments: 105,
      outside: 300,
      property: 10000,
      // The car less what was owed on it.
      vehicle: 4000,
      goods: 0,
      // The deposit in an account out of Spending.
      rest: 55,
    });
    expect(first.gains).toEqual({ Acciones: 100, Letras: 0, Previsión: 5 });
    expect(second.causes).toMatchObject({ investments: 105, property: 10000, vehicle: 500, rest: 0 });
    for (const { before, closing, causes } of [first, second]) {
      const all = Object.values(causes).reduce((a, b) => a + b, 0);
      expect(all).toBeCloseTo(closing.total - before.total, 6);
    }
  });

  it("follows the wealth month by month, and what each group, loan and kind of expense did", async () => {
    const wealth = await readWealth(host, settings, NOW);
    const { changes, months, fixed } = await readEvolution(host, wealth, 2025);
    const [first, second] = changes;
    expect(months.map(({ day }) => day)).toEqual([
      "2024-12-31",
      ...["01-31", "02-28", "03-31", "04-30", "05-31", "06-30"].map((day) => `2025-${day}`),
      ...["07-31", "08-31", "09-30", "10-31", "11-30", "12-31"].map((day) => `2025-${day}`),
      ...["01-31", "02-28", "03-31", "04-30", "05-31"].map((day) => `2026-${day}`),
      NOW,
    ]);
    for (const { money, invested, goods, total } of months) {
      expect(money + invested + goods).toBeCloseTo(total, 6);
    }
    expect(months[12].total).toBe(first.closing.total);
    expect(months.at(-1)!.total).toBe(second.closing.total);
    // The shares and the plan, with what was put in them.
    expect(months[12].invested).toBe(1100 + 305);
    // The car less what was owed on it, and the house.
    expect(months[12].goods).toBe(190000 + 10000 - 6000);

    // 1.000 put in on 10 April won 100 in the year.
    expect(first.returns.Acciones).toBeCloseTo(100 / ((1000 * 266) / 365), 6);
    expect(second.returns).toEqual({
      Acciones: expect.closeTo(100 / 1100, 6),
      Letras: undefined,
      Previsión: expect.closeTo(5 / 305, 6),
    });
    expect([first.months, second.months]).toEqual([12, (12 * 181) / 365]);
    expect(fixed).toEqual(NO_SETTINGS.fixed);
    expect([first.fixed, second.fixed]).toEqual([2000, 0]);
    // A loan with no terms: only its balances are known.
    expect(first.loans).toEqual([
      { name: "Préstamo", owed: 0, lent: 6000, paid: 0, interest: undefined, left: 6000 },
    ]);
    expect(second.loans).toEqual([
      { name: "Préstamo", owed: 6000, lent: 0, paid: 1500, interest: undefined, left: 4500 },
    ]);
  });

  it("gives the same causes in the financial state", async () => {
    const wealth = await readWealth(host, settings, NOW);
    const state = await readFinancialState(host, wealth);
    const {
      changes: [, second],
    } = await readEvolution(host, wealth, 2025);
    expect(state.causes).toEqual(second.causes);
    expect(state.debts).toEqual(["Préstamo"]);
    expect(state.home).toBeUndefined();
    // Nothing was spent in the last twelve months other than before them.
    expect(state.monthlyExpenses).toBe(0);
  });

  it("finds the home by its name, less what is owed on it", async () => {
    const homes = fakeHost({
      things: [
        thing("Vivienda habitual", "property", 100000),
        thing("Hipoteca", "liability", 30000, { linkedAssetId: "Vivienda habitual" }),
      ],
      quotes: { "Vivienda habitual": { "2020-01-01": 100000 }, Hipoteca: { "2020-01-01": 30000 } },
    });
    const state = await readFinancialState(homes, await readWealth(homes, NO_SETTINGS, NOW));
    expect(state.home).toBe(70000);
  });

  it("leaves nothing without explanation when nothing is known", () => {
    const empty = {
      day: "2025-12-31",
      groups: {
        Inmuebles: 0,
        Cuentas: 0,
        Acciones: 0,
        Letras: 0,
        Vehículo: 0,
        Previsión: 0,
        "Otros bienes": 0,
        Deudas: 0,
      },
      contributed: { Cuentas: 0, Acciones: 0, Letras: 0, Previsión: 0 },
      loans: {
        Inmuebles: 0,
        Vehículo: 0,
        "Otros bienes": 0,
        Cuentas: 0,
        Acciones: 0,
        Letras: 0,
        Previsión: 0,
      },
      assets: 0,
      total: 0,
    };
    const moved = {
      income: 0,
      outflow: 0,
      extraordinaryIncome: 0,
      extraordinaryExpenses: 0,
      own: 0,
    };
    const after = { ...empty, day: NOW, groups: { ...empty.groups, Cuentas: 12 }, total: 12 };
    expect(causesOf(empty, after, moved).rest).toBe(12);
  });

  it("works out what was won for each euro there was", () => {
    const [from, to] = ["2025-12-31", "2026-12-31"];
    expect(returnOn(10, 100, [], from, to)).toBeCloseTo(0.1);
    // Half of the year with 100 more is like 50 more all the year.
    const half = [{ day: "2026-07-02", amount: 100 }];
    expect(returnOn(15, 100, half, from, to)).toBeCloseTo(0.1, 3);
    expect(returnOn(5, 0, [], from, to)).toBeUndefined();
  });
});

describe("sources of income", () => {
  const prize = activity("banco", "DEPOSIT", "2026-03-01T10:00:00Z", 5000);
  const host = fakeHost({
    accounts: [bank],
    activities: [prize],
    details: { [prize.id]: { categoryIds: ["prize"] } },
    categories: [
      category("salary", "Nómina", "income_sources"),
      category("prize", "Premios", "income_sources"),
    ],
    spending: [
      { day: "2026-01-31", categoryId: "salary", amount: 2000, income: true },
      { day: "2026-03-01", categoryId: "prize", amount: 5500, income: true },
    ],
  });

  it("leaves the extraordinary incomes out of their source", async () => {
    const settings = {
      ...NO_SETTINGS,
      extraordinary: [{ id: prize.id, day: "2026-03-01", amount: 5000 }],
    };
    const [year] = await readYears(host, settings, ["banco"], 2026, NOW);
    expect(year.income).toBe(2500);
    expect([...year.sources]).toEqual([
      ["Nómina", 2000],
      ["Premios", 500],
    ]);
  });
});
