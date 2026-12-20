import { describe, expect, it } from "vitest";
import { account, activity, category, fakeHost } from "../test/fakeHost";
import { readStatement, splitText } from "./statement";

const first = account("uno", "Cuenta 1 - Diaria", "CASH");
const second = account("dos", "Cuenta 2 - Reserva", "CASH");
const shares = account("valores", "Cartera", "SECURITIES");
const card = account("tarjeta", "Tarjeta", "CREDIT_CARD");

const out = activity("uno", "TRANSFER_OUT", "2026-02-03T10:00:00Z", 200, {
  description: "Traspaso propio",
});
const into = activity("dos", "TRANSFER_IN", "2026-02-03T10:00:00Z", 200);

const shop = activity("uno", "WITHDRAWAL", "2026-01-31T23:30:00Z", 30, {
  description: "Tienda · Compra con tarjeta 4111111111111111",
  comment: "Regalo",
});

const host = fakeHost({
  accounts: [first, second, shares, card],
  categories: [category("market", "Alimentación / Supermercado"), category("gifts", "Regalos")],
  details: { [shop.id]: { payee: "La Tienda", categoryIds: ["market", "gifts"], split: true } },
  pairs: [[out.id, into.id]],
  activities: [
    activity("uno", "DEPOSIT", "2026-01-31T10:00:00Z", 1000),
    // Already 1 February in Spain, still January in UTC.
    shop,
    out,
    into,
    activity("uno", "CREDIT", "2026-02-10T10:00:00Z", 5, { description: "Tienda // Devolución" }),
    activity("uno", "TRANSFER_IN", "2026-02-12T10:00:00Z", 70, { description: "Ana" }),
    activity("uno", "WITHDRAWAL", "2026-03-01T10:00:00Z", 1),
    activity("valores", "BUY", "2026-02-05T10:00:00Z", 1012, {
      assetName: "Acme",
      quantity: "10",
      unitPrice: "100",
      fee: "10",
      tax: "2",
    }),
    activity("valores", "DIVIDEND", "2026-02-20T10:00:00Z", 81, {
      assetName: "Acme",
      quantity: "10",
      unitPrice: "10",
      tax: "19",
    }),
    activity("valores", "DIVIDEND", "2026-02-21T10:00:00Z", 40, {
      assetName: "Acme",
      subtype: "DIVIDEND_IN_KIND",
    }),
    activity("valores", "FEE", "2026-02-25T10:00:00Z", 3, { description: "Custodia" }),
    activity("tarjeta", "WITHDRAWAL", "2026-01-15T10:00:00Z", 20),
    activity("tarjeta", "INTEREST", "2026-02-15T10:00:00Z", 2),
  ],
});

const read = (ids: string[]) =>
  readStatement(host, {
    accountIds: new Set(ids),
    from: "2026-02-01",
    to: "2026-02-28",
  });

describe("statement", () => {
  it("goes from the opening balance to the closing one", async () => {
    const [statement] = (await read(["uno"])).accounts;
    expect(statement).toMatchObject({ opening: 1000, closing: 845, gap: 0 });
    expect(statement.moves.map(({ day, kind, amount, balance }) => [day, kind, amount, balance]))
      .toEqual([
        ["2026-02-01", "Pago", -30, 970],
        ["2026-02-03", "Traspaso interno", -200, 770],
        ["2026-02-10", "Devolución", 5, 775],
        ["2026-02-12", "Traspaso", 70, 845],
      ]);
  });

  it("names each movement and hides the card's number", async () => {
    const [statement] = (await read(["uno"])).accounts;
    expect(statement.moves.map(({ concept, detail }) => [concept, detail])).toEqual([
      ["Tienda", "Compra con tarjeta •••• 1111"],
      ["Traspaso a Cuenta 2 - Reserva", "Traspaso propio"],
      ["Tienda", "Devolución"],
      ["Ana", ""],
    ]);
  });

  it("takes the name from the start of the bank's text", () => {
    expect(splitText("Tienda · Compra")).toEqual(["Tienda", "Compra"]);
    expect(splitText("Tienda // Compra")).toEqual(["Tienda", "Compra"]);
    expect(splitText("Cuota de préstamo | 123 456")).toEqual(["Cuota de préstamo", "123 456"]);
    expect(splitText("Tienda")).toEqual(["Tienda", ""]);
  });

  it("brings the payee, the categories and the note of each one", async () => {
    const [{ moves }] = (await read(["uno"])).accounts;
    expect(moves[0]).toMatchObject({
      time: "00:30",
      payee: "La Tienda",
      categories: ["Alimentación / Supermercado", "Regalos"],
      note: "Regalo",
    });
    expect(moves[1]).toMatchObject({ payee: "", categories: [], note: "" });
  });

  it("breaks down purchases, dividends and fees", async () => {
    const { moves } = (await read(["valores"])).accounts[0];
    const figures = moves.map(({ kind, gross, fee, tax, amount }) => [kind, gross, fee, tax, amount]);
    expect(figures).toEqual([
      ["Compra", 1000, 10, 2, -1012],
      ["Dividendo", 100, 0, 19, 81],
      // Paid in shares: it does not touch the cash.
      ["Dividendo", 40, 0, 0, 0],
      ["Comisión", 0, 3, 0, -3],
    ]);
  });

  it("works out a card's balance from its movements", async () => {
    const [statement] = (await read(["tarjeta"])).accounts;
    expect(statement).toMatchObject({ opening: -20, closing: -22, gap: 0 });
  });

  it("keeps to the accounts asked for", async () => {
    const { accounts } = await read(["uno", "dos"]);
    expect(accounts.map((item) => item.account.name)).toEqual([first.name, second.name]);
    expect(accounts[1].moves[0].concept).toBe("Traspaso de Cuenta 1 - Diaria");
  });
});
