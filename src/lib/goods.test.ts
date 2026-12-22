import { describe, expect, it } from "vitest";
import { account, activity, category, fakeHost, thing, type Detail } from "../test/fakeHost";
import { costsOf, listGoods, readGoods } from "./goods";
import { NO_SETTINGS, type Costs } from "./settings";
import { expenseCategories } from "./spending";

const NOW = "2026-06-30";
const bank = account("banco", "Cuenta corriente", "CASH");
const categories = [
  category("cat_housing", "Vivienda"),
  category("cat_housing_maintenance", "Vivienda / Reparaciones"),
  category("agua", "Suministros / Agua"),
  category("suministros", "Suministros"),
  category("cat_transport_gas", "Transporte / Gasolina"),
  category("cat_transport_public", "Transporte / Metro"),
  category("comida", "Comida"),
  category("sueldo", "Sueldo", "income_sources"),
];
const details: Record<string, Detail> = {};
const spend = (date: string, spent: number, categoryId: string, payee = "") => {
  const item = activity("banco", "WITHDRAWAL", `${date}T12:00:00Z`, spent);
  details[item.id] = { spent, categoryIds: [categoryId], payee };
  return item;
};
const down = spend("2025-03-01", 5000, "cat_transport_gas");
const activities = [
  spend("2024-05-01", 10, "comida"),
  spend("2025-05-01", 120, "agua", "Aguas"),
  spend("2025-08-01", 60, "agua", "Aguas"),
  spend("2026-05-01", 180, "agua", "Aguas"),
  spend("2026-05-02", -24, "cat_housing_maintenance"),
  spend("2026-05-03", 12, "agua", "Aguas del pueblo"),
  // Before buying the car, so of another one.
  spend("2025-01-01", 70, "cat_transport_gas"),
  spend("2026-02-01", 90, "cat_transport_gas"),
  down,
];
const things = [
  thing("piso", "property", 200000, {
    name: "Vivienda habitual",
    purchasePrice: "100000",
    purchaseDate: "2016-06-30",
  }),
  thing("pueblo", "property", 50000, { name: "Casa del pueblo" }),
  thing("coche", "vehicle", 8000, {
    name: "Coche",
    purchasePrice: "10000",
    purchaseDate: "2025-03-01",
  }),
  thing("cuadro", "collectible", 300),
];
const quotes = {
  piso: { "2026-06-30": 200000 },
  pueblo: { "2026-06-30": 50000 },
  coche: { "2026-06-30": 8000 },
  cuadro: { "2026-06-30": 300 },
};
const host = fakeHost({ accounts: [bank], activities, details, categories, things, quotes });
const settings = {
  ...NO_SETTINGS,
  extraordinaryExpenses: [{ id: down.id, day: "2025-03-01", amount: 5000 }],
};

describe("goods", () => {
  it("gives the usual expenses to the home and to the only vehicle", async () => {
    const goods = await listGoods(host);
    expect(goods.map(({ name }) => name)).toEqual([
      "Casa del pueblo",
      "Coche",
      "Vivienda habitual",
    ]);
    const usual = costsOf(goods, expenseCategories(categories), NO_SETTINGS);
    expect(usual).toEqual({
      coche: { categories: ["cat_transport_gas"], payees: [] },
      piso: { categories: ["agua", "cat_housing", "cat_housing_maintenance"], payees: [] },
    });
    const costs: Record<string, Costs> = { pueblo: { categories: ["agua"], payees: [] } };
    expect(costsOf(goods, categories, { ...NO_SETTINGS, costs })).toBe(costs);
    // With two cars nobody knows whose the petrol is.
    const second = { id: "moto", name: "Moto", group: "Vehículo" as const };
    expect(Object.keys(costsOf([...goods, second], categories, NO_SETTINGS))).toEqual(["piso"]);
  });

  it("adds up what each one costs by year and in a month, since it was bought", async () => {
    const { goods, costs, apart } = await readGoods(host, settings, NOW);
    expect(goods.map(({ id, value }) => [id, value])).toEqual([
      ["piso", 200000],
      ["pueblo", 50000],
      ["coche", 8000],
    ]);
    const [home, car] = costs;
    expect([home.years, home.rows]).toEqual([
      [2025, 2026],
      [
        { name: "Agua", years: [180, 192], monthly: 21 },
        { name: "Reparaciones", years: [0, -24], monthly: -2 },
      ],
    ]);
    expect(home.monthly).toBeCloseTo(19);
    // It was bought before there were any records, so what it has cost is not known.
    expect(home.since).toBeUndefined();
    expect([car.years, car.rows[0].years, car.since!.spent]).toEqual([[2026], [90], 90]);
    expect(car.since!.months).toBeCloseTo(16, 0);
    expect(apart.map(({ id }) => id)).toEqual([down.id]);
  });

  it("puts the payee before the category", async () => {
    const costs = {
      piso: { categories: ["agua"], payees: [] },
      pueblo: { categories: [], payees: ["Aguas del pueblo"] },
    };
    const report = await readGoods(host, { ...settings, costs }, NOW);
    expect(report.costs.map(({ good, rows }) => [good.id, rows[0].years])).toEqual([
      ["piso", [180, 180]],
      ["pueblo", [12]],
    ]);
  });

  it("follows each one and its loan year by year", async () => {
    const world = {
      accounts: [bank],
      activities,
      details,
      categories,
      things: [...things, thing("prestamo", "liability", 3000, { name: "Préstamo", linkedAssetId: "coche" })],
      quotes: {
        ...quotes,
        coche: { "2025-12-31": 9000, "2026-06-30": 8000 },
        prestamo: { "2025-03-01": 5000, "2025-12-31": 4000 },
      },
    };
    const { history } = await readGoods(fakeHost(world), settings, NOW);
    const car = history.find(({ good }) => good.id === "coche")!;
    // The year it was bought counts from its price.
    expect(car.years).toEqual([
      { year: 2025, start: 10000, end: 9000 },
      { year: 2026, start: 9000, end: 8000 },
    ]);
    expect(car.loans.map(({ year, owed, lent, paid, interest, left }) => [year, owed, lent, paid, interest, left])).toEqual([
      [2025, 0, 5000, 1000, undefined, 4000],
      [2026, 4000, 0, 1000, undefined, 3000],
    ]);
    // Wealthfolio does not work out a loan with balances written by hand.
    expect(car.interest).toBeUndefined();
    const home = history.find(({ good }) => good.id === "piso")!;
    expect([home.loans, home.interest]).toEqual([[], undefined]);
  });

  it("says so when there is neither a house nor a vehicle", async () => {
    await expect(readGoods(fakeHost({}), NO_SETTINGS, NOW)).rejects.toThrow("vivienda");
  });
});
