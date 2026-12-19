import { describe, expect, it } from "vitest";
import { account } from "../test/fakeHost";
import {
  ALL,
  NONE,
  NO_CATEGORY,
  NO_FILTERS,
  NO_PAYEE,
  choose,
  countBy,
  describeShown,
  isChosen,
  matches,
  payeeOf,
  type Filters,
} from "./filters";
import type { Move } from "./statement";

const move = (extra: Partial<Move>): Move => ({
  day: "2026-01-01",
  time: "10:00",
  account: account("uno", "Cuenta", "CASH"),
  kind: "Pago",
  concept: "Concepto",
  detail: "",
  payee: "",
  categories: [],
  note: "",
  amount: -10,
  balance: 0,
  asset: "",
  quantity: 0,
  price: 0,
  gross: 0,
  fee: 0,
  tax: 0,
  ...extra,
});

const MOVES = [
  move({ payee: "Frutería", categories: ["Comida / Fruta"], amount: -20 }),
  move({ payee: "Súper", categories: ["Comida / Compra"], amount: -60 }),
  move({ payee: "Súper", categories: ["Comida / Compra", "Casa"], amount: -90 }),
  move({ kind: "Ingreso", concept: "Nómina", amount: 1500 }),
  move({ kind: "Traspaso interno", amount: -300, note: "Para las vacaciones" }),
];

const shown = (filters: Partial<Filters>) =>
  MOVES.filter((item) => matches(item, { ...NO_FILTERS, ...filters })).map((item) =>
    MOVES.indexOf(item),
  );
const describeWith = (partial: Partial<Filters>) => {
  const filters = { ...NO_FILTERS, ...partial };
  return describeShown(
    MOVES,
    MOVES.filter((item) => matches(item, filters)),
    filters,
  );
};

describe("choice", () => {
  it("applies to values that were not there before", () => {
    const onlyOne = choose(NONE, ["Súper"], true);
    expect(isChosen(onlyOne, "Súper")).toBe(true);
    expect(isChosen(onlyOne, "Otra tienda")).toBe(false);
    const allButOne = choose(ALL, ["Súper"], false);
    expect(isChosen(allButOne, "Súper")).toBe(false);
    expect(isChosen(allButOne, "Otra tienda")).toBe(true);
  });

  it("goes back when a box is ticked again", () => {
    expect(choose(choose(ALL, ["a"], false), ["a"], true)).toEqual(ALL);
    expect(choose(choose(NONE, ["a"], true), ["a"], false)).toEqual(NONE);
  });
});

describe("filters", () => {
  it("shows everything until something is chosen", () => {
    expect(shown({})).toEqual([0, 1, 2, 3, 4]);
  });

  it("finds any kind, payee and category, also the missing ones", () => {
    expect(shown({ kinds: choose(ALL, ["Traspaso interno"], false) })).toEqual([0, 1, 2, 3]);
    expect(shown({ payees: choose(NONE, ["Súper"], true) })).toEqual([1, 2]);
    expect(shown({ payees: choose(NONE, [NO_PAYEE], true) })).toEqual([3, 4]);
    expect(shown({ categories: choose(NONE, ["Casa"], true) })).toEqual([2]);
    expect(shown({ categories: choose(NONE, [NO_CATEGORY], true) })).toEqual([3, 4]);
  });

  it("looks for a text in any of them, whatever its accents and capitals", () => {
    expect(shown({ text: " super " })).toEqual([1, 2]);
    expect(shown({ text: "NOMINA" })).toEqual([3]);
    expect(shown({ text: "vacaciones" })).toEqual([4]);
  });

  it("compares amounts without their sign", () => {
    expect(shown({ min: 60, max: 300 })).toEqual([1, 2, 4]);
  });

  it("has to meet all the conditions", () => {
    expect(shown({ payees: choose(NONE, ["Súper"], true), min: 80 })).toEqual([2]);
  });

  it("counts the movements of each value", () => {
    expect(countBy(MOVES, (item) => [payeeOf(item)])).toEqual([
      ["Frutería", 1],
      [NO_PAYEE, 2],
      ["Súper", 2],
    ]);
  });
});

describe("description", () => {
  it("says nothing of what is not filtered", () => {
    expect(describeWith({})).toBe("Están los 5 movimientos.");
  });

  it("names the shorter list", () => {
    expect(describeWith({ kinds: choose(ALL, ["Traspaso interno"], false) })).toBe(
      "Se muestran 4 de 5 movimientos. Tipos: sin Traspasos entre mis cuentas.",
    );
    expect(describeWith({ payees: choose(NONE, ["Súper"], true) })).toBe(
      "Se muestran 2 de 5 movimientos. Beneficiarios: Súper.",
    );
  });

  it("names a category once when all of it is chosen", () => {
    const whole = choose(NONE, ["Comida / Fruta", "Comida / Compra"], true);
    expect(describeWith({ categories: whole })).toContain("Categorías: Comida.");
    const part = choose(NONE, ["Comida / Fruta"], true);
    expect(describeWith({ categories: part })).toContain("Categorías: Comida / Fruta.");
  });

  it("gives the text and the amounts looked for", () => {
    expect(describeWith({ text: "súper", min: 80 })).toBe(
      "Se muestran 1 de 5 movimientos. Con el texto «súper». Desde 80,00 €.",
    );
    expect(describeWith({ kinds: NONE })).toBe("Se muestran 0 de 5 movimientos. Tipos: nada.");
  });
});
