import { describe, expect, it } from "vitest";
import { account, activity, fakeHost, holding } from "../test/fakeHost";
import { NO_SETTINGS } from "./settings";
import { listShares, readShares, yearlyReturn } from "./shares";

const NOW = "2026-06-30";
const bank = account("banco", "Cuenta corriente", "CASH");
const one = account("una", "Cartera una", "SECURITIES");
const two = account("otra", "Cartera otra", "SECURITIES");

const acme = { assetId: "acme", assetName: "Acme", assetQuoteMode: "MARKET" as const };
const move = (id: string, type: string, date: string, amount: number, extra = {}) =>
  activity(id, type, `${date}T12:00:00Z`, amount, { accountName: id, ...acme, ...extra });

const leaves = move("una", "TRANSFER_OUT", "2025-03-01", 0, { quantity: "20" });
const arrives = move("otra", "TRANSFER_IN", "2025-03-01", 0, { quantity: "20" });
const gone = { assetId: "vieja", assetName: "Vieja" };

const world = {
  accounts: [bank, one, two],
  activities: [
    move("una", "BUY", "2024-01-10", 102, { quantity: "10", unitPrice: "10", fee: "2" }),
    move("una", "BUY", "2024-06-10", 200, { quantity: "10", unitPrice: "20" }),
    leaves,
    arrives,
    move("una", "FEE", "2025-03-02", 5),
    move("otra", "DIVIDEND", "2025-05-01", 7, { fee: "1", tax: "2" }),
    move("otra", "DIVIDEND", "2025-06-01", 30, {
      quantity: "1",
      unitPrice: "30",
      subtype: "DIVIDEND_IN_KIND",
    }),
    move("otra", "DIVIDEND", "2025-07-01", 2.1, { subtype: "RETURN_OF_CAPITAL" }),
    move("otra", "SELL", "2025-09-01", 178, { quantity: "5", unitPrice: "36", fee: "2" }),
    move("una", "BUY", "2024-02-01", 50, { quantity: "5", unitPrice: "10", ...gone }),
    move("una", "SELL", "2024-03-01", 60, { quantity: "5", unitPrice: "12", ...gone }),
    // Money that moves without any share is none of them.
    move("una", "DEPOSIT", "2024-01-09", 1000, { assetId: "" }),
  ],
  pairs: [[leaves.id, arrives.id]] as [string, string][],
  holdings: { otra: [holding("acme", 16, 40)] },
  quotes: {
    acme: {
      "2024-01-10": 11,
      "2024-12-31": 25,
      "2025-12-30": 38,
      "2026-06-29": 40,
      "2026-07-01": 99,
    },
    vieja: { "2024-02-01": 10, "2024-03-01": 12 },
  },
};

describe("shares", () => {
  it("offers the ones there are first, and then the ones that were sold", async () => {
    expect(await listShares(fakeHost(world), world.accounts, NO_SETTINGS, NOW)).toEqual([
      { asset: "acme", name: "Acme", held: true },
      { asset: "vieja", name: "Vieja", held: false },
    ]);
  });

  it("follows a share through the accounts, and explains all it has won", async () => {
    const { shares, total, doubtful, without } = await readShares(
      fakeHost(world),
      NO_SETTINGS,
      NOW,
    );
    expect(shares).toHaveLength(1);
    const [share] = shares;
    expect(share.units).toBe(16);
    expect(share.accounts).toEqual(["una", "otra"]);
    expect(share.price).toEqual({ day: "2026-06-29", value: 40 });
    // 102 + 200 + 30, less 2,1 given back, less half of the first ones: 51 and its part of 2,1.
    expect(share.cost).toBeCloseTo(332 - 2.1 - (51 - 0.5));
    expect(share.sold).toBeCloseTo(178 - (51 - 0.5));
    expect(share.paid).toBe(7);
    expect(share.inKind).toBe(30);
    expect(share.charges).toEqual({ trading: 4, dividends: 1, other: 5, taxes: 2 });
    // What it is worth and all that came out of it, less all that was put.
    expect(share.total).toBeCloseTo(640 + 178 + 7 + 2.1 - 302 - 5);
    expect(total.total).toBeCloseTo(share.total);
    expect(share.dividends).toEqual([
      { year: 2025, count: 2, gross: 10, fee: 1, tax: 2, net: 7, inKind: 30 },
    ]);
    expect(share.operations.map(({ what, left }) => [what, left])).toEqual([
      ["Compra", 10],
      ["Compra", 20],
      ["Cambia de cuenta", 20],
      ["Comisión o impuesto", 20],
      ["Dividendo en acciones", 21],
      ["Devolución de capital", 21],
      ["Venta", 16],
    ]);
    expect([doubtful, without]).toEqual([[], []]);
  });

  it("tells what each year won, and its return when most was there at its start", async () => {
    const [share] = (await readShares(fakeHost(world), NO_SETTINGS, NOW)).shares;
    const years = share.years.map(({ year, start, end, gain, rate, dividends, cost }) => ({
      year,
      start,
      end,
      gain: Number(gain.toFixed(2)),
      rate: rate && Number(rate.toFixed(4)),
      dividends,
      cost: Number(cost.toFixed(2)),
    }));
    expect(years).toEqual([
      // Bought that year: no return.
      { year: 2024, start: 0, end: 500, gain: 198, rate: undefined, dividends: 0, cost: 302 },
      // The sale counts for the days it was not there; the dividends are no money put in.
      {
        year: 2025,
        start: 500,
        end: 608,
        gain: 290.1,
        rate: Number((290.1 / (500 - (178 * 121) / 365)).toFixed(4)),
        dividends: 40,
        cost: 279.4,
      },
      { year: 2026, start: 608, end: 640, gain: 32, rate: Number((32 / 608).toFixed(4)), dividends: 0, cost: 279.4 },
    ]);
    expect(years.reduce((all, { gain }) => all + gain, 0)).toBeCloseTo(share.total);
    expect(share.sector).toBeUndefined();
    const classified = {
      ...world,
      holdings: {
        otra: [
          holding("acme", 16, 40, {
            instrument: {
              id: "acme",
              name: "Acme",
              classifications: { sectors: [{ topLevelCategory: { name: "Utilities" } }] },
            },
          }),
        ],
      },
    };
    const [named] = (await readShares(fakeHost(classified), NO_SETTINGS, NOW)).shares;
    expect(named.sector).toBe("Servicios públicos");
  });

  it("gives what they were worth and what had been put at the end of each year", async () => {
    const { closings } = await readShares(fakeHost(world), NO_SETTINGS, NOW);
    expect(closings).toEqual([
      { day: "2024-12-31", value: 500, put: 302 },
      { day: "2025-12-31", value: 608, put: 124 },
      { day: NOW, value: 640, put: 124 },
    ]);
  });

  it("shows the ones the user chooses, and says which ones are missing", async () => {
    const host = fakeHost(world);
    const chosen = await readShares(host, NO_SETTINGS, NOW, new Set(["vieja"]));
    expect(chosen.shares.map(({ name, units, total }) => [name, units, total])).toEqual([
      ["Vieja", 0, 10],
    ]);
    expect(chosen.without).toEqual(["Acme"]);
    await expect(readShares(host, NO_SETTINGS, NOW, new Set())).rejects.toThrow("Elige");
    await expect(readShares(fakeHost({ accounts: [bank] }), NO_SETTINGS, NOW)).rejects.toThrow(
      "Acciones",
    );
  });

  it("warns when the movements do not give the units there are", async () => {
    const host = fakeHost({ ...world, holdings: { otra: [holding("acme", 20, 40)] } });
    expect((await readShares(host, NO_SETTINGS, NOW)).doubtful).toEqual(["Acme"]);
  });

  it("counts for what they had cost the ones that come from outside, or leave", async () => {
    const activities = [
      move("una", "TRANSFER_IN", "2025-01-10", 0, { quantity: "10", unitPrice: "20" }),
      move("una", "TRANSFER_OUT", "2025-02-10", 0, { quantity: "4" }),
    ];
    const { shares } = await readShares(
      fakeHost({ ...world, activities, pairs: [] }),
      NO_SETTINGS,
      NOW,
    );
    expect(shares[0]).toMatchObject({ units: 6, cost: 120, sold: 0, total: 120 });
    expect(shares[0].operations.map(({ what, put }) => [what, put])).toEqual([
      ["Llegan de fuera", 200],
      ["Salen fuera", 120],
    ]);
  });

  it("keeps its value when a share is divided, as the market's old prices come divided", async () => {
    const activities = [
      move("una", "BUY", "2024-01-10", 100, { quantity: "10", unitPrice: "10" }),
      move("una", "SPLIT", "2025-02-10", 2),
    ];
    const quotes = { acme: { "2024-01-10": 5, "2024-12-31": 6, "2026-06-29": 7 } };
    const read = async (mode: string) => {
      const some = activities.map((item) => ({ ...item, assetQuoteMode: mode }) as typeof item);
      return readShares(
        fakeHost({ ...world, activities: some, pairs: [], quotes }),
        NO_SETTINGS,
        NOW,
      );
    };
    const { shares, closings } = await read("MARKET");
    expect(shares[0]).toMatchObject({ units: 20, cost: 100, value: 140 });
    expect(shares[0].operations.map(({ split }) => split)).toEqual([2, 1]);
    expect(closings.map(({ value }) => value)).toEqual([120, 120, 140]);
    // The ones the user writes down are as they were.
    expect((await read("MANUAL")).closings[0].value).toBe(60);
  });

  it("starts from what was paid when the first prices are missing", async () => {
    const quotes = { acme: { "2026-06-29": 40 } };
    const { shares, closings } = await readShares(fakeHost({ ...world, quotes }), NO_SETTINGS, NOW);
    expect(shares[0].prices[0]).toEqual({ day: "2024-01-10", value: 10 });
    expect(closings[0].value).toBe(200);
  });

  it("refuses other currencies and shares without any price", async () => {
    const dollars = {
      ...world,
      activities: [move("una", "BUY", "2024-01-10", 1, { quantity: "1", currency: "USD" })],
    };
    await expect(readShares(fakeHost(dollars), NO_SETTINGS, NOW)).rejects.toThrow("USD");
    await expect(readShares(fakeHost({ ...world, quotes: {} }), NO_SETTINGS, NOW)).rejects.toThrow(
      "Acme",
    );
  });

  it("works out the yearly return from the days of each amount", () => {
    const flows = [
      { day: "2024-01-01", amount: -100 },
      { day: "2026-01-01", amount: 121 },
    ];
    expect(yearlyReturn(flows)).toBeCloseTo(0.1, 3);
    expect(yearlyReturn([flows[0]])).toBeUndefined();
    expect(yearlyReturn([])).toBeUndefined();
  });
});
