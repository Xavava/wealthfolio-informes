import type { Color } from "pdf-lib";
import { MONTHS_SHORT, longDate, monthIndex, shortDate, yearOf, type Day } from "../lib/dates";
import { cents, euros, number, percent, quantity, whole } from "../lib/format";
import type { Investments, Trade, Yield } from "../lib/investments";
import { sum } from "../lib/settings";
import {
  WEALTH_GROUPS,
  type AssetGroup,
  type FinancialState,
  type Snapshot,
  type WealthGroup,
} from "../lib/wealth";
import type { MonthlyAmounts, YearSummary, YearTotals } from "../lib/year";
import { INCOME, OUTFLOW, columnChart, segmentedBar } from "./charts";
import { INK, LEFT, MUTED, Sheet, hex, mm, type Table } from "./sheet";

const COLORS: Record<AssetGroup, Color> = {
  Inmuebles: hex("#257de0"),
  Cuentas: hex("#f47230"),
  Acciones: hex("#00b894"),
  Letras: hex("#f2a600"),
  Vehículo: hex("#ee7fac"),
  Previsión: hex("#008a17"),
  "Otros bienes": hex("#6a4ce2"),
};
const WEALTH = hex("#5b6472");

const AVAILABLE: Record<AssetGroup, string> = {
  Inmuebles: "Hay que venderlos",
  Cuentas: "Inmediata",
  Acciones: "En bolsa",
  Letras: "Al vencimiento",
  Vehículo: "Hay que venderlo",
  Previsión: "Restringida",
  "Otros bienes": "Hay que venderlos",
};

/** When each group can be used, also counting the days the user has written down. */
function available(group: AssetGroup, { now, locked, bills }: FinancialState): string {
  if (group === "Acciones" && locked.length > 0) {
    const value = sum(locked.map((part) => part.value));
    return now.groups.Acciones - value < 0.005
      ? "Bloqueadas por ahora"
      : `En bolsa, salvo ${euros(value)} bloqueados`;
  }
  if (group === "Letras" && bills[0]?.day) {
    return `Al vencimiento, la próxima el ${shortDate(bills[0].day)}`;
  }
  return AVAILABLE[group];
}

export const footerFor = (now: Day): string => `Datos de Wealthfolio a ${shortDate(now)}`;

/** A heading and its table, together in the same page if they fit. */
function block(sheet: Sheet, title: string, table: Table, note?: string): void {
  sheet.heading(title, Sheet.tableHeight(table), note);
  sheet.table(table);
}

const optional = (value: number | undefined, format: (value: number) => string) =>
  value == null ? "" : format(value);

/** The total of a column, or nothing when some of its rows have no figure. */
function columnTotal<T>(rows: T[], value: (row: T) => number | undefined): number | undefined {
  const values = rows.map(value);
  return values.every((item) => item != null) ? sum(values as number[]) : undefined;
}

export async function financialStatePdf(state: FinancialState): Promise<Uint8Array> {
  const { now, lastYear } = state;
  const title = "Estado financiero";
  const sheet = await Sheet.create(title, footerFor(now.day));
  sheet.startPage(title, `Mi patrimonio a ${longDate(now.day)}`);

  const change = now.total - lastYear.total;
  sheet.text(LEFT, sheet.y, "Patrimonio neto", { size: 9.5, color: MUTED });
  sheet.y -= mm(10.5);
  sheet.text(LEFT, sheet.y, euros(now.total), { size: 30, bold: true });
  sheet.text(sheet.right, sheet.y + mm(5), euros(change, true), { size: 13, bold: true, align: "right" });
  const share = percent(change / lastYear.total, true);
  sheet.text(sheet.right, sheet.y, `desde el ${shortDate(lastYear.day)}${share && ` (${share})`}`, {
    color: MUTED,
    align: "right",
  });
  sheet.y -= mm(13);

  const groups = WEALTH_GROUPS.filter((group) => Math.abs(now.groups[group]) >= 0.005);
  const shareOf = (value: number) => percent(value / now.assets);
  segmentedBar(
    sheet,
    groups.map((group) => ({
      value: now.groups[group],
      text: shareOf(now.groups[group]),
      color: COLORS[group],
      light: group === "Inmuebles",
    })),
  );
  const debts = now.groups.Deudas;
  sheet.table({
    columns: [
      { title: "Qué tengo", width: 42 },
      { title: "Cuándo puedo usarlo", width: 62 },
      { title: "Importe", width: 40, align: "right" },
      { title: "Del total", width: 24, align: "right" },
    ],
    rows: [
      ...groups.map((group) => [
        group,
        available(group, state),
        euros(now.groups[group]),
        shareOf(now.groups[group]),
      ]),
      ...(Math.abs(debts) < 0.005 ? [] : [["Deudas", "Lo que debo", euros(debts), ""]]),
    ],
    total: ["Patrimonio neto", "", euros(now.total), ""],
    colors: COLORS,
  });

  if (state.cash.length > 0) {
    block(sheet, "Cuentas", {
      columns: [
        { title: "Cuenta", width: 100 },
        { title: "Saldo", width: 40, align: "right" },
        { title: "Del total", width: 28, align: "right" },
      ],
      rows: state.cash.map(({ name, value }) => [
        name,
        euros(value),
        percent(value / now.groups.Cuentas),
      ]),
      total: ["Total", euros(now.groups.Cuentas), ""],
    });
  }

  if (state.shares.length > 0) {
    const cost = columnTotal(state.shares, (share) => share.cost);
    const gain = (value: number, paid?: number) => [
      optional(paid, euros),
      optional(paid, (amount) => euros(value - amount, true)),
      optional(paid, (amount) => percent((value - amount) / amount, true)),
    ];
    block(sheet, "Acciones", {
      columns: [
        { title: "Valor", width: 38 },
        { title: "Títulos", width: 18, align: "right" },
        { title: "Precio", width: 24, align: "right" },
        { title: "Valor actual", width: 30, align: "right" },
        { title: "Coste", width: 28, align: "right" },
        { title: "Ganancia", width: 30, align: "right" },
        { title: "%", width: 22, align: "right" },
      ],
      rows: state.shares.map((share) => [
        share.name,
        optional(share.quantity, quantity),
        optional(share.price, (price) => `${number(price, 3)} €`),
        euros(share.value),
        ...gain(share.value, share.cost),
      ]),
      total: ["Total", "", "", euros(now.groups.Acciones), ...gain(now.groups.Acciones, cost)],
    });
  }

  if (state.locked.length > 0) {
    block(sheet, "Acciones que aún no se pueden vender", {
      columns: [
        { title: "Valor", width: 62 },
        { title: "Bloqueadas hasta", width: 38 },
        { title: "Títulos", width: 28, align: "right" },
        { title: "Valor actual", width: 40, align: "right" },
      ],
      rows: state.locked.map(({ name, day, quantity: count, value }) => [
        name,
        shortDate(day!),
        optional(count, quantity),
        euros(value),
      ]),
      total: ["Total", "", "", euros(sum(state.locked.map(({ value }) => value)))],
    });
  }

  if (state.bills.length > 0) {
    block(sheet, "Letras del Tesoro", {
      columns: [
        { title: "Vencimiento", width: 100 },
        { title: "Letras", width: 28, align: "right" },
        { title: "Valor", width: 40, align: "right" },
      ],
      rows: state.bills.map(({ name, day, quantity: count, value }) => [
        day ? shortDate(day) : count == null ? name : "Sin fecha apuntada",
        optional(count, quantity),
        euros(value),
      ]),
      total: [
        "Total",
        optional(
          columnTotal(state.bills, (bill) => bill.quantity),
          quantity,
        ),
        euros(now.groups.Letras),
      ],
    });
  }

  if (state.pensions.length > 0) {
    const cost = columnTotal(state.pensions, (product) => product.cost);
    const difference = (value: number, paid?: number) => [
      optional(paid, euros),
      optional(paid, (amount) => euros(value - amount, true)),
    ];
    block(sheet, "Previsión", {
      columns: [
        { title: "Producto", width: 70 },
        { title: "Valor", width: 34, align: "right" },
        { title: "Aportado", width: 34, align: "right" },
        { title: "Diferencia", width: 30, align: "right" },
      ],
      rows: state.pensions.map(({ name, value, cost: paid }) => [
        name,
        euros(value),
        ...difference(value, paid),
      ]),
      total: ["Total", euros(now.groups.Previsión), ...difference(now.groups.Previsión, cost)],
    });
  }

  if (state.goods.length > 0) {
    const total = sum(state.goods.map(({ value }) => value));
    const price = columnTotal(state.goods, (good) => good.price);
    block(sheet, "Inmuebles y otros bienes", {
      columns: [
        { title: "Bien", width: 42 },
        { title: "Valorado el", width: 24, align: "right" },
        { title: "Valor", width: 32, align: "right" },
        { title: "Comprado el", width: 26, align: "right" },
        { title: "Compra", width: 32, align: "right" },
        { title: "Diferencia", width: 34, align: "right" },
      ],
      rows: state.goods.map((good) => [
        good.name,
        shortDate(good.day),
        euros(good.value),
        good.bought ? shortDate(good.bought) : "",
        optional(good.price, euros),
        optional(good.price, (paid) => euros(good.value - paid, true)),
      ]),
      total: [
        "Total",
        "",
        euros(total),
        "",
        optional(price, euros),
        optional(price, (paid) => euros(total - paid, true)),
      ],
    });
  }

  const changed = ([...WEALTH_GROUPS, "Deudas"] as WealthGroup[]).filter(
    (group) => Math.abs(now.groups[group]) >= 0.005 || Math.abs(lastYear.groups[group]) >= 0.005,
  );
  block(sheet, `Qué ha cambiado en ${yearOf(now.day)}`, {
    columns: [
      { title: "", width: 60 },
      { title: shortDate(lastYear.day), width: 38, align: "right" },
      { title: shortDate(now.day), width: 38, align: "right" },
      { title: "Cambio", width: 36, align: "right" },
    ],
    rows: changed.map((group) => [
      group,
      euros(lastYear.groups[group]),
      euros(now.groups[group]),
      euros(now.groups[group] - lastYear.groups[group], true),
    ]),
    total: ["Patrimonio neto", euros(lastYear.total), euros(now.total), euros(change, true)],
    colors: COLORS,
  });
  return sheet.save();
}

export async function yearPdf(summary: YearSummary, now: Day): Promise<Uint8Array> {
  const { year, from, to, income, outflow, months, categories } = summary;
  const title = `Resumen anual ${year}`;
  const sheet = await Sheet.create(title, footerFor(now));
  const partial = to !== `${year}-12-31`;
  sheet.startPage(title, `Ingresos y gastos del ${longDate(from)} al ${longDate(to)}`);

  const extraordinary = sum(summary.extraordinary.map(({ amount }) => amount));
  const compared = (value: number, previous: number) => {
    const change = percent(value / previous - 1, true);
    if (!change) return undefined;
    return partial ? `${change} que hace un año` : `${change} que en ${year - 1}`;
  };
  const saved = income - outflow;
  const ofIncome = income > 0 ? percent(saved / income) : "";
  sheet.figures([
    {
      label: extraordinary ? "Ingresos habituales" : "Ingresos",
      value: euros(income),
      note: compared(income, summary.previousIncome),
    },
    { label: "Gastos", value: euros(outflow), note: compared(outflow, summary.previousOutflow) },
    { label: "Ahorro", value: euros(saved), note: ofIncome && `${ofIncome} de los ingresos` },
    ...(extraordinary
      ? [
          {
            label: "Ingresos extraordinarios",
            value: euros(extraordinary),
            note: "Aparte: no están en lo demás",
          },
        ]
      : []),
  ]);

  const without = extraordinary ? "Sin los ingresos extraordinarios" : undefined;
  const chart = mm(46);
  sheet.heading("Ingresos y gastos por mes", chart + mm(18), without);
  sheet.legend([
    ["Ingresos", INCOME],
    ["Gastos", OUTFLOW],
  ]);
  columnChart(
    sheet,
    months.map((month, index) => ({
      label: MONTHS_SHORT[index],
      values: [month.income, month.outflow],
    })),
    [INCOME, OUTFLOW],
    { height: chart },
  );

  if (categories.length > 0) drawCategories(sheet, summary, partial);

  if (summary.investments.yields.length > 0) drawYields(sheet, summary, partial);

  sheet.startPage(title, "Detalle por meses, en euros", true);
  drawMonths(sheet, summary);
  drawTrades(sheet, summary.investments);
  return sheet.save();
}

/** What the investments have paid: Wealthfolio leaves it out of the year's income. */
function drawYields(sheet: Sheet, summary: YearSummary, partial: boolean): void {
  const { year, investments } = summary;
  const { yields, soldShares } = investments;
  const figure = { width: 20, align: "right" as const };
  const add = (value: (row: Yield) => number) => euros(sum(yields.map(value)));
  const before = partial ? ` · ${year - 1}, hasta la misma fecha` : "";
  const ifAny = (value: number) => (value ? euros(value) : "");
  block(
    sheet,
    "Lo que han dado las inversiones",
    {
      columns: [
        { title: "", width: 60 },
        { title: "", width: 18 },
        { title: "Bruto", ...figure },
        { title: "Comisiones", ...figure },
        { title: "Impuestos", ...figure },
        { title: "Neto", ...figure },
        { title: String(year - 1), ...figure },
      ],
      rows: yields.map(({ name, kind, gross, fee, tax, net, previous }) => [
        name,
        kind,
        ifAny(gross),
        ifAny(fee),
        ifAny(tax),
        euros(net),
        euros(previous),
      ]),
      total: [
        "Total",
        "",
        add((row) => row.gross),
        add((row) => row.fee),
        add((row) => row.tax),
        add((row) => row.net),
        add((row) => row.previous),
      ],
      rowHeight: mm(4.7),
    },
    `No está en los ingresos ni en el ahorro${before}`,
  );
  if (soldShares) sheet.paragraph("No incluye lo ganado o perdido al vender acciones.");
}

/** A name, the twelve months and the total. */
function monthlyTable(
  first: string,
  rows: string[][],
  total: string[],
  rest: Partial<Table> = {},
): Table {
  return {
    columns: [
      { title: first, width: 48 },
      ...MONTHS_SHORT.map((month) => ({ title: month, width: 16.4, align: "right" as const })),
      { title: "Total", width: 20, align: "right" },
    ],
    rows,
    total,
    size: 7.6,
    rowHeight: mm(4.4),
    ...rest,
  };
}

function drawMonths(sheet: Sheet, summary: YearSummary): void {
  const { months, income, outflow, to, investments } = summary;
  const monthlyRow = ({ name, months: amounts, total }: MonthlyAmounts) => [
    name,
    ...amounts.map(cents),
    cents(total),
  ];
  const outflows = months.map((month) => month.outflow);

  const rows: string[][] = [];
  const heads = new Set<number>();
  const nested = new Set<number>();
  for (const category of summary.categories) {
    if (category.months.every((amount) => cents(amount) === cents(0))) continue;
    heads.add(rows.length);
    rows.push(monthlyRow(category));
    for (const part of category.parts) {
      nested.add(rows.length);
      rows.push(monthlyRow(part));
    }
  }
  const spent = monthlyTable(
    "Categoría",
    rows,
    ["Total", ...outflows.map(cents), cents(outflow)],
    { heads, nested },
  );
  // It takes more than one page: it only needs room to start.
  sheet.heading("Gastos por categoría y subcategoría", mm(20));
  sheet.table(spent);

  const extraordinary = new Array<number>(12).fill(0);
  for (const { day, amount } of summary.extraordinary) extraordinary[monthIndex(day)] += amount;
  const set = summary.extraordinary.length > 0;
  const days = [...new Set(summary.extraordinary.map(({ day }) => day))].sort().map(shortDate);
  if (summary.sources.length > 0) {
    const all = months.map((month, index) => month.income + extraordinary[index]);
    block(
      sheet,
      "De dónde ha venido el dinero",
      monthlyTable("Ingresos", summary.sources.map(monthlyRow), [
        "Total",
        ...all.map(cents),
        cents(sum(all)),
      ]),
      set ? `Con los ingresos extraordinarios: ${days.join(", ")}` : undefined,
    );
  }

  const reached = monthIndex(to);
  const row = (name: string, amounts: number[]) => [
    name,
    ...amounts.map((amount, index) => (index > reached ? "" : cents(amount))),
    cents(sum(amounts)),
  ];
  const saved = months.map((month) => month.income - month.outflow);
  const incomes = row(set ? "Ingresos habituales" : "Ingresos", months.map((month) => month.income));
  const expenses = row("Gastos", outflows);
  const { put, back } = investments;
  // What Wealthfolio counts as saved and did not go to the investments, such as a shared account.
  const elsewhere = months.map((month, index) => put[index] - back[index] - month.saved);
  const moves: [string, number[]][] = [
    ["Ingresos extraordinarios", extraordinary],
    ["Llevado a inversiones", put.map((amount) => -amount)],
    ["Vuelto de inversiones", back],
    ["Traspasos con otras cuentas", elsewhere],
  ];
  const used = moves.filter(([, amounts]) => amounts.some((amount) => Math.abs(amount) >= 0.005));
  const left = months.map((_, index) =>
    sum([saved[index], ...used.map(([, amounts]) => amounts[index])]),
  );
  block(
    sheet,
    "Ahorro de cada mes",
    used.length === 0
      ? monthlyTable("", [incomes, expenses], row("Ahorro", saved))
      : monthlyTable(
          "",
          [incomes, expenses, row("Ahorro", saved), ...used.map((move) => row(...move))],
          row("Queda en las cuentas", left),
          { heads: new Set([2]) },
        ),
  );
}

function drawTrades(sheet: Sheet, { trades }: Investments): void {
  if (trades.length === 0) return;
  const figure = { width: 30, align: "right" as const };
  const ifAny = (value: number, format: (value: number) => string) => (value ? format(value) : "");
  const add = (value: (trade: Trade) => number) => ifAny(sum(trades.map(value)), euros);
  block(sheet, "Compras y ventas de inversiones", {
    columns: [
      { title: "Valor", width: 58 },
      { title: "Títulos comprados", ...figure },
      { title: "Compras", ...figure },
      { title: "Títulos vendidos", ...figure },
      { title: "Ventas", ...figure },
    ],
    rows: trades.map(({ name, unitsBought, bought, unitsSold, sold }) => [
      name,
      ifAny(unitsBought, quantity),
      ifAny(bought, euros),
      ifAny(unitsSold, quantity),
      ifAny(sold, euros),
    ]),
    total: ["Total", "", add(({ bought }) => bought), "", add(({ sold }) => sold)],
    width: mm(178),
  });
}

/** Bars by category, with last year's figure beside them. */
function drawCategories(sheet: Sheet, summary: YearSummary, partial: boolean): void {
  const { year, categories, outflow, previousOutflow } = summary;
  const rowHeight = mm(5.1);
  const height = (categories.length + 2) * rowHeight;
  const note = partial ? `${year - 1}, hasta la misma fecha` : undefined;
  sheet.heading("En qué he gastado", height, note);
  const bars = LEFT + mm(34);
  const longest = mm(72);
  const columns = [LEFT + mm(128), LEFT + mm(152), sheet.right];
  const highest = Math.max(...categories.map(({ total }) => total));
  const row = (cells: string[], bold: boolean, colors = [INK, MUTED, INK]) =>
    cells.forEach((cell, index) =>
      sheet.text(columns[index], sheet.y, cell, { bold, color: colors[index], align: "right" }),
    );
  const figures = (current: number, previous: number) => [
    euros(current),
    euros(previous),
    euros(current - previous, true),
  ];

  row([String(year), String(year - 1), "Cambio"], true, [MUTED, MUTED, MUTED]);
  sheet.y -= rowHeight;
  for (const { name, total, previous } of categories) {
    sheet.reserve(rowHeight);
    sheet.text(LEFT, sheet.y, sheet.fit(name, mm(32), 8.5));
    const width = highest > 0 ? (longest * total) / highest : 0;
    if (width > 2) sheet.rectangle(bars, sheet.y - mm(0.4), width, mm(3.2), OUTFLOW);
    row(figures(total, previous), false);
    sheet.y -= rowHeight;
  }
  sheet.line(sheet.y + mm(3.6), INK, 0.6);
  sheet.text(LEFT, sheet.y, "Total", { bold: true });
  row(figures(outflow, previousOutflow), true);
  sheet.y -= rowHeight + mm(3.6);
}

export async function evolutionPdf(closings: Snapshot[], years: YearTotals[]): Promise<Uint8Array> {
  const now = closings.at(-1)!;
  const first = yearOf(closings[0].day);
  const title = "Evolución financiera";
  const sheet = await Sheet.create(title, footerFor(now.day));
  const until = now.day.endsWith("-12-31") ? "" : ` y a ${shortDate(now.day)}`;
  sheet.startPage(title, `De ${first} a ${yearOf(now.day)}, al cierre de cada año${until}`);

  const closing = (day: Day) => 
    day.endsWith("-12-31") ? day.slice(0, 4) : `${shortDate(day).slice(0, 6)}${day.slice(2, 4)}`;
  const thousands = (value: number) => number(value / 1000, 0);
  sheet.heading("Patrimonio neto", mm(51), "Miles de euros");
  sheet.y -= mm(3);
  columnChart(
    sheet,
    closings.map(({ day, total }) => ({
      label: closing(day),
      values: [total / 1000],
      caption: thousands(total),
    })),
    [WEALTH],
    { height: mm(36) },
  );

  const money = (["Cuentas", "Acciones", "Letras", "Previsión"] as const).filter((group) =>
    closings.some(({ groups }) => groups[group] > 0),
  );
  if (money.length > 0) {
    sheet.heading("Dinero e inversiones", mm(58), "Miles de euros, sin inmuebles ni otros bienes");
    sheet.legend(money.map((group) => [group, COLORS[group]]));
    columnChart(
      sheet,
      closings.map(({ day, groups }) => ({
        label: closing(day),
        values: money.map((group) => groups[group] / 1000),
        caption: thousands(sum(money.map((group) => groups[group]))),
      })),
      money.map((group) => COLORS[group]),
      { height: mm(40), stacked: true },
    );
  }

  const used = ([...WEALTH_GROUPS, "Deudas"] as WealthGroup[]).filter((group) =>
    closings.some(({ groups }) => Math.abs(groups[group]) >= 0.5),
  );
  block(
    sheet,
    "Cierre de cada año",
    {
      columns: [
        { title: "Año", width: 13 },
        ...used.map((group) => ({ title: group, width: 16, align: "right" as const })),
        { title: "Neto", width: 18, align: "right" },
        { title: "Cambio", width: 18, align: "right" },
      ],
      rows: closings.map(({ day, groups, total }, index) => [
        closing(day),
        ...used.map((group) => whole(groups[group])),
        whole(total),
        index === 0 ? "" : number(total - closings[index - 1].total, 0, true),
      ]),
      size: 8,
      rowHeight: mm(4.7),
    },
    "Euros, sin céntimos",
  );

  if (years.length > 0) {
    const set = years.some(({ extraordinary }) => extraordinary);
    block(
      sheet,
      "Ingresos y gastos de cada año",
      {
        columns: [
          { title: "Año", width: 22 },
          { title: "Ingresos", width: 32, align: "right" },
          { title: "Gastos", width: 32, align: "right" },
          { title: "Ahorro", width: 32, align: "right" },
          { title: "De los ingresos", width: 26, align: "right" },
          ...(set ? [{ title: "Extraordinarios", width: 32, align: "right" as const }] : []),
        ],
        rows: years.map(({ year, income, outflow, extraordinary }) => [
          String(year),
          euros(income),
          euros(outflow),
          euros(income - outflow, true),
          income > 0 ? percent((income - outflow) / income) : "",
          extraordinary ? euros(extraordinary) : "",
        ]),
        size: 8,
        rowHeight: mm(4.7),
      },
      set ? "Los ingresos extraordinarios van aparte" : undefined,
    );
  }
  return sheet.save();
}

