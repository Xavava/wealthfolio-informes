import { describe, expect, it } from "vitest";
import { account, activity, fakeHost } from "../test/fakeHost";
import { readContributionKinds, readPension } from "./pension";
import { NO_SETTINGS } from "./settings";

const NOW = "2026-06-30";
const plan = account("plan", "Plan de pensiones", "SECURITIES");
const saving = account("seguro", "Ahorro de empresa", "CASH");
const bank = account("banco", "Cuenta corriente", "CASH");

const move = (
  id: string,
  type: string,
  date: string,
  amount: number,
  description: string,
  extra = {},
) => activity(id, type, `${date}T12:00:00Z`, amount, { accountName: id, description, ...extra });
const unit = { assetId: "fondo", assetName: "Fondo" };

const world = {
  accounts: [bank, plan, saving],
  activities: [
    move("seguro", "TRANSFER_IN", "2024-12-31", 1000, "Saldo inicial"),
    move("seguro", "INTEREST", "2025-06-30", 20, "Intereses"),
    move("seguro", "TRANSFER_IN", "2025-07-02", 100, "Aportación de la empresa 2025"),
    move("seguro", "TRANSFER_IN", "2026-01-02", 110, "Aportación de la empresa 2026"),
    move("seguro", "WITHDRAWAL", "2026-02-02", 30, "Rescate parcial"),
    move("plan", "DEPOSIT", "2025-07-02", 50, "Aportación PROMOTOR julio"),
    move("plan", "DEPOSIT", "2025-07-02", 10, "Aportación partícipe julio"),
    move("plan", "BUY", "2025-07-02", 60, "Compra", { ...unit, quantity: "6", unitPrice: "10" }),
  ],
  valuations: {
    plan: { "2025-12-31": 63, "2026-06-30": 66 },
    seguro: { "2024-12-31": 1000, "2025-12-31": 1120, "2026-06-30": 1205 },
  },
  quotes: { fondo: { "2025-12-31": 10.5, "2026-06-29": 11 } },
};

describe("pension", () => {
  it("says who put the money and what it has won", async () => {
    const { products } = await readPension(fakeHost(world), NO_SETTINGS, NOW);
    expect(products.map(({ name }) => name)).toEqual(["Ahorro de empresa", "Plan de pensiones"]);
    const [insurance, fund] = products;
    expect(insurance.years.map(({ moved }) => moved)).toEqual([
      { before: 1000, company: 0, me: 0, earned: 0, taken: 0 },
      { before: 0, company: 100, me: 0, earned: 20, taken: 0 },
      { before: 0, company: 110, me: 0, earned: 5, taken: -30 },
    ]);
    // All of it makes its value.
    const { until, value } = insurance.years.at(-1)!;
    expect(Object.values(until).reduce((a, b) => a + b)).toBe(value);
    // 20 over 1.000, and over 100 for half of the year.
    expect(insurance.years[1].yield).toBeCloseTo(20 / 1050, 4);
    expect([insurance.last, insurance.unit]).toEqual(["2026-02-02", undefined]);

    expect(
      fund.years.map(({ moved, units }) => [moved.company, moved.me, moved.earned, units]),
    ).toEqual([
      [50, 10, 3, 6],
      [0, 0, 3, 6],
    ]);
    // It started in July: what it won is over what was put, not over a whole year.
    expect(fund.years[0].yield).toBeCloseTo(0.05);
    expect(fund.unit).toEqual({ price: { day: "2026-06-29", value: 11 }, paid: 10 });
  });

  it("asks once for the contributions that say the same, and takes the answer", async () => {
    const host = fakeHost(world);
    const kinds = await readContributionKinds(host, world.accounts, NO_SETTINGS, NOW);
    expect(kinds.map(({ text, count, amount, who }) => [text, count, amount, who])).toEqual([
      ["Aportación PROMOTOR julio", 1, 50, "company"],
      ["Aportación partícipe julio", 1, 10, "me"],
      ["Saldo inicial", 1, 1000, "before"],
      ["Aportación de la empresa 2026", 2, 210, "company"],
    ]);
    const [{ key }] = kinds.filter(({ who }) => who === "me");
    const settings = { ...NO_SETTINGS, contributors: { [key]: "company" as const } };
    const { products } = await readPension(host, settings, NOW);
    expect(products[1].years[0].moved).toMatchObject({ company: 60, me: 0 });
  });

  it("says where to look when there is none", async () => {
    await expect(readPension(fakeHost({ accounts: [bank] }), NO_SETTINGS, NOW)).rejects.toThrow(
      "Previsión",
    );
  });
});
