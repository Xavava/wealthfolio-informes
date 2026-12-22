import { describe, expect, it } from "vitest";
import { addDays, dayEnd, dayStart, localDay, longDate, periodRange, yearBefore } from "./dates";
import { euros, maskNumbers, number, pdfName, percent, quantity, whole } from "./format";
import { loanBalance, loanInterest } from "./loans";
import { fixedByMonth, unusualMonths } from "./year";

describe("format", () => {
  it("writes amounts in Spanish style", () => {
    expect(euros(1234567.891)).toBe("1.234.567,89 €");
    expect(euros(-12.5)).toBe("–12,50 €");
    expect(euros(12.5, true)).toBe("+12,50 €");
    expect(number(999.996)).toBe("1.000,00");
  });

  it("gives zero no sign", () => {
    expect(euros(-0.001)).toBe("0,00 €");
    expect(euros(0, true)).toBe("0,00 €");
  });

  it("leaves out shares that make no sense", () => {
    expect(percent(0.256)).toBe("25,6 %");
    expect(percent(1 / 0)).toBe("");
    expect(percent(0 / 0)).toBe("");
  });

  it("starts the name of a file with the day, so that they sort by date", () => {
    expect(pdfName("Evolución financiera 2022-2026", "2026-03-09")).toBe(
      "2026.03.09 Evolución financiera 2022-2026.pdf",
    );
    expect(pdfName("Extracto Cuenta: A/B", "2026-03-09")).toBe("2026.03.09 Extracto Cuenta A B.pdf");
  });

  it("shows as many decimals as a quantity has", () => {
    expect(quantity(2500)).toBe("2.500");
    expect(quantity(12.75)).toBe("12,75");
    expect(whole(0.4)).toBe("·");
    expect(whole(1499.6)).toBe("1.500");
  });

  it("hides cards and accounts but not other numbers", () => {
    expect(maskNumbers("Compra 4111111111111111 tienda")).toBe("Compra •••• 1111 tienda");
    expect(maskNumbers("Compra 4111 1111 1111 1234")).toBe("Compra •••• 1234");
    expect(maskNumbers("A ES91 2100 0418 4502 0005 1332")).toBe("A •••• 1332");
    expect(maskNumbers("A ES9121000418450200051332")).toBe("A •••• 1332");
    expect(maskNumbers("TRASP. CTA21000418450200051332")).toBe("TRASP. CTA•••• 1332");
    expect(maskNumbers("Recibo 123456789012 de 2026")).toBe("Recibo 123456789012 de 2026");
  });
});

describe("dates", () => {
  it("moves across months and years", () => {
    expect(addDays("2026-01-01", -1)).toBe("2025-12-31");
    expect(addDays("2026-03-29", 1)).toBe("2026-03-30");
    expect(yearBefore("2028-02-29")).toBe("2027-02-28");
    expect(longDate("2026-03-09")).toBe("9 de marzo de 2026");
  });

  it("covers whole days of the computer's clock", () => {
    expect(localDay(dayStart("2026-07-01"))).toBe("2026-07-01");
    expect(localDay(dayEnd("2026-07-01"))).toBe("2026-07-01");
  });

  it("knows the usual periods", () => {
    const now = "2026-02-15";
    expect(periodRange("this-month", now, 2011)).toEqual({ from: "2026-02-01", to: now });
    expect(periodRange("last-month", now, 2011)).toEqual({ from: "2026-01-01", to: "2026-01-31" });
    expect(periodRange("this-quarter", now, 2011)).toEqual({ from: "2026-01-01", to: now });
    expect(periodRange("last-quarter", now, 2011)).toEqual({ from: "2025-10-01", to: "2025-12-31" });
    expect(periodRange("last-year", now, 2011)).toEqual({ from: "2025-01-01", to: "2025-12-31" });
  });

  it("goes back to the same day in the periods of Wealthfolio", () => {
    const now = "2028-02-29";
    const from = (["1D", "1W", "1M", "3M", "6M", "YTD", "1Y", "3Y", "5Y", "ALL"] as const).map(
      (period) => {
        const range = periodRange(period, now, 2011);
        expect(range.to).toBe(now);
        return range.from;
      },
    );
    expect(from).toEqual([
      "2028-02-28",
      "2028-02-22",
      "2028-01-29",
      "2027-11-29",
      "2027-08-29",
      "2028-01-01",
      // A year without 29 February.
      "2027-02-28",
      "2025-02-28",
      "2023-02-28",
      "2011-01-01",
    ]);
  });
});

describe("loans", () => {
  const metadata = {
    original_amount: "1200",
    origination_date: "2024-01-10",
    loan_projection: {
      annualRate: 12,
      paymentAmount: 112,
      firstPaymentDate: "2024-02-10",
      frequency: "monthly",
      interestMethod: "nominal_periodic",
    },
  };

  it("is nothing before it starts", () => {
    expect(loanBalance(metadata, [], "2024-01-09")).toBe(0);
  });

  it("pays interest and principal every month", () => {
    expect(loanBalance(metadata, [], "2024-02-09")).toBe(1200);
    // 1 % of 1.200 is 12, so 100 go to the principal.
    expect(loanBalance(metadata, [], "2024-02-10")).toBe(1100);
    // 1 % of 1.100 is 11, so 101.
    expect(loanBalance(metadata, [], "2024-03-10")).toBe(999);
  });

  it("prefers the balances written down", () => {
    const known = [{ day: "2024-02-20", value: 500 }];
    expect(loanBalance(metadata, known, "2024-02-20")).toBe(500);
    expect(loanBalance(metadata, [...known, { day: "2024-03-01", value: 0 }], "2025-01-01")).toBe(
      0,
    );
  });

  it("uses the last balance written down when it cannot follow the payments", () => {
    const known = [
      { day: "2020-01-01", value: 900 },
      { day: "2021-01-01", value: 400 },
    ];
    expect(loanBalance(null, known, "2020-06-01")).toBe(900);
    expect(loanBalance({ ...metadata, tracking_mode: "manual" }, known, "2022-01-01")).toBe(400);
  });

  it("reads the terms when Wealthfolio keeps them as text", () => {
    const text = { ...metadata, loan_projection: JSON.stringify(metadata.loan_projection) };
    expect(loanBalance(text, [], "2024-03-10")).toBe(999);
  });

  it("adds up the interest of the payments in some days", () => {
    // 12 in February and 11 in March.
    expect(loanInterest(metadata, [], "2023-12-31", "2024-03-10")).toBe(23);
    expect(loanInterest(metadata, [], "2024-02-10", "2024-03-10")).toBe(11);
    // Without terms, only the balances are known.
    expect(loanInterest(null, [{ day: "2020-01-01", value: 900 }], "2019-12-31", "2020-12-31")).toBeUndefined();
  });
});

describe("month by month", () => {
  const category = (name: string, months: number[], fixed = false) => ({
    name,
    months: [...months, ...new Array<number>(12 - months.length).fill(0)],
    total: months.reduce((a, b) => a + b, 0),
    previous: 0,
    average: 0,
    fixed,
    parts: [],
  });

  it("splits what is fixed from the rest", () => {
    const months = fixedByMonth({
      categories: [category("Vivienda", [50, 50], true), category("Ocio", [10, 30])],
    });
    expect(months.slice(0, 3)).toEqual([
      { fixed: 50, variable: 10 },
      { fixed: 50, variable: 30 },
      { fixed: 0, variable: 0 },
    ]);
  });

  it("finds the months far from the usual one, and what is behind them", () => {
    // Up to 15 June: five and a half months, with 300 a month and 400 more in March.
    const { usual, months } = unusualMonths({
      from: "2026-01-01",
      to: "2026-06-15",
      categories: [
        category("Casa", [300, 300, 300, 300, 300, 150]),
        category("Coche", [0, 0, 400, 0, 0, 0]),
      ],
    });
    const share = 15 / 30;
    expect(usual).toBeCloseTo(2050 / 5.5);
    expect(months.map(({ month }) => month)).toEqual([2]);
    expect(months[0].spent).toBe(700);
    expect(months[0].causes.map(({ name }) => name)).toEqual(["Coche"]);
    expect(months[0].causes[0].change).toBeCloseTo(400 - 400 / 5.5);
    // June has half its days, and half the spending: it is usual.
    expect(Math.abs(150 / (usual * share) - 1)).toBeLessThan(0.3);
  });

  it("says nothing with too few months", () => {
    expect(
      unusualMonths({ from: "2026-01-01", to: "2026-02-28", categories: [category("Casa", [1, 9])] })
        .months,
    ).toEqual([]);
  });
});
