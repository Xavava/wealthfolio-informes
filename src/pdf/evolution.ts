import { INVESTED as INVESTED_GROUPS, type Causes, type InvestedGroup } from "../lib/causes";
import { dayAndMonth, longDate, shortDate, yearOf, type Day } from "../lib/dates";
import type { Evolution, MonthEnd, YearChange } from "../lib/evolution";
import { euros, number, percent, whole } from "../lib/format";
import { sum } from "../lib/settings";
import { WEALTH_GROUPS, type Snapshot, type WealthGroup } from "../lib/wealth";
import {
  INCOME,
  INVESTED,
  OUTFLOW,
  PUT,
  columnChart,
  linesChart,
  shadedTable,
} from "./charts";
import { block, footerFor, isNothing, list } from "./common";
import { LEFT, MUTED, Sheet, mm, type Column, type Table } from "./sheet";

const TITLE = "Evolución financiera";
const DENSE = { size: 8, rowHeight: mm(4.8) };

const isOver = (day: Day) => day.endsWith("-12-31");

/** A year, or the day when it is not over. */
const closingLabel = (day: Day) =>
  isOver(day) ? day.slice(0, 4) : `${shortDate(day).slice(0, 6)}${day.slice(2, 4)}`;

const right = (title: string, width: number): Column => ({ title, width, align: "right" });

/** The change of each year in whole euros, with a dot where there is nothing. */
const signedWhole = (value: number) => (Math.abs(value) < 0.5 ? "·" : number(value, 0, true));

export async function evolutionPdf({ changes, months, fixed }: Evolution): Promise<Uint8Array> {
  const { closing: now } = changes.at(-1)!;
  const { before: start } = changes[0];
  const sheet = await Sheet.create(TITLE, footerFor(now.day));
  const until = isOver(now.day) ? yearOf(now.day) : longDate(now.day);
  sheet.startPage(TITLE, `De dónde viene lo que tengo: de ${changes[0].year} al ${until}`);

  const add = (value: (change: YearChange) => number) => sum(changes.map(value));
  const grown = now.total - start.total;
  const property = add(({ causes }) => causes.property);
  const apart = changes.some(
    ({ totals }) => totals.extraordinaryIncome || totals.extraordinaryExpenses,
  );
  sheet.figures([
    {
      label: "Patrimonio neto",
      value: euros(now.total),
      note: `${euros(grown, true)} desde ${yearOf(start.day)}`,
    },
    {
      label: "He ahorrado",
      value: euros(add(({ causes }) => causes.saved)),
      note: apart ? "Sin nada extraordinario" : "Ingresos menos gastos",
    },
    {
      label: "Han ganado las inversiones",
      value: euros(add(({ causes }) => causes.investments)),
      note: "Con dividendos e intereses",
    },
    ...(isNothing(property)
      ? []
      : [
          {
            label: property < 0 ? "Han bajado los inmuebles" : "Han subido los inmuebles",
            value: euros(Math.abs(property)),
            note:
              property > 0 && grown > property
                ? `${percent(property / grown)} de toda la subida`
                : "Según sus valoraciones",
          },
        ]),
  ]);

  drawClosings(sheet, [start, ...changes.map(({ closing }) => closing)]);
  drawCauses(sheet, changes, grown);
  drawSavingRate(sheet, changes);

  const invested = investedGroups(changes);
  if (months.length >= 3 || invested.length > 0) {
    sheet.startPage(TITLE, "Cómo ha cambiado mes a mes");
    drawMonths(sheet, months);
    drawPut(sheet, changes, invested);
  }

  const earning = changes.filter(({ totals }) => totals.income || totals.outflow);
  if (earning.length > 0) {
    sheet.startPage(TITLE, "De dónde viene el dinero y en qué se va");
    drawSources(sheet, earning);
    drawFixed(sheet, earning, fixed);
  }

  sheet.startPage(TITLE, "El detalle de cada año");
  drawTotals(sheet, changes);
  drawGains(sheet, changes);
  drawGroups(sheet, changes);
  drawCovered(sheet, changes);
  drawLoans(sheet, changes);
  drawSpending(sheet, changes);
  return sheet.save();
}

/** In thousands of euros, for the charts. */
const thousands = (months: MonthEnd[], value: (month: MonthEnd) => number) =>
  months.map((month) => ({ day: month.day, value: value(month) / 1000 }));

const wholeEuros = (value: number) => `${number(value, 0)} €`;

function drawMonths(sheet: Sheet, months: MonthEnd[]): void {
  if (months.length < 3) return;
  const height = mm(32);
  sheet.heading("Patrimonio neto al final de cada mes", height + mm(14), "Miles de euros");
  sheet.y -= mm(2);
  linesChart(sheet, [{ values: thousands(months, ({ total }) => total), color: INCOME }], { height });
  const [first, last] = [months[0], months.at(-1)!];
  const goods = months.some(({ goods: value }) => !isNothing(value));
  sheet.paragraph(
    `De ${wholeEuros(first.total)} el ${shortDate(first.day)} a ${wholeEuros(last.total)} el ${shortDate(last.day)}.` +
      (goods ? " Inmuebles y vehículos cambian el día en que se apunta su valoración." : ""),
  );

  const invested = months.some(({ invested: value }) => !isNothing(value));
  sheet.heading(
    invested ? "Dinero e inversiones al final de cada mes" : "Dinero al final de cada mes",
    height + mm(20),
    goods ? "Miles de euros, sin inmuebles ni vehículos" : "Miles de euros",
  );
  sheet.legend(
    invested
      ? [
          ["Dinero en cuentas", OUTFLOW],
          ["Inversiones", INVESTED],
        ]
      : [["Dinero en cuentas", OUTFLOW]],
  );
  sheet.y -= mm(2);
  linesChart(
    sheet,
    [
      { values: thousands(months, ({ money }) => money), color: OUTFLOW },
      ...(invested
        ? [{ values: thousands(months, ({ invested: value }) => value), color: INVESTED }]
        : []),
    ],
    { height },
  );
  sheet.paragraph(
    "El dinero en cuentas resta lo que se debe en las tarjetas. Las inversiones son las acciones, las Letras y la previsión.",
  );
}

const hasSome = (change: YearChange, group: InvestedGroup) =>
  !isNothing(change.closing.groups[group]) || !isNothing(change.closing.contributed[group]);

const investedGroups = (changes: YearChange[]): InvestedGroup[] =>
  INVESTED_GROUPS.filter((group) => changes.some((change) => hasSome(change, group)));

/** Names over pairs of columns, such as «Acciones» over what was put and what it is worth. */
function overline(sheet: Sheet, columns: Column[], names: { name: string; at: number }[]): void {
  const all = sum(columns.map(({ width }) => width));
  const x = (index: number) =>
    LEFT + (sheet.content * sum(columns.slice(0, index).map(({ width }) => width))) / all;
  for (const { name, at } of names) {
    sheet.text((x(at) + x(at + 2)) / 2, sheet.y, name, {
      size: 8,
      bold: true,
      color: MUTED,
      align: "center",
    });
    sheet.line(sheet.y - mm(1.3), MUTED, 0.4, x(at) + mm(3), x(at + 2) - mm(1));
  }
  sheet.y -= mm(4.6);
}

function drawPut(sheet: Sheet, changes: YearChange[], groups: InvestedGroup[]): void {
  if (groups.length === 0) return;
  const shown = changes.filter((change) => groups.some((group) => hasSome(change, group)));
  const put = ({ closing }: YearChange) => sum(groups.map((group) => closing.contributed[group]));
  const worth = ({ closing }: YearChange) => sum(groups.map((group) => closing.groups[group]));
  const ifAny = (value: number) => (isNothing(value) ? "" : whole(value));
  const table = yearly(shown, [
    ...groups.flatMap((group) => [
      {
        title: "Aportado",
        width: 22,
        cell: ({ closing }: YearChange) => ifAny(closing.contributed[group]),
      },
      { title: "Vale", width: 22, cell: ({ closing }: YearChange) => ifAny(closing.groups[group]) },
    ]),
    {
      title: "Ganado en total",
      width: 26,
      cell: (change: YearChange) => signedWhole(worth(change) - put(change)),
    },
  ]);
  const height = mm(26);
  // The chart, its table and what they mean, together.
  sheet.heading(
    "Lo puesto frente a lo que vale",
    height + mm(35) + Sheet.tableHeight(table),
    "Miles de euros, al cierre de cada año",
  );
  sheet.legend([
    ["Aportado", PUT],
    ["Lo que vale", INVESTED],
  ]);
  sheet.y -= mm(2);
  columnChart(
    sheet,
    shown.map((change) => ({
      label: closingLabel(change.closing.day),
      values: [put(change) / 1000, worth(change) / 1000],
    })),
    [PUT, INVESTED],
    { height },
  );
  overline(
    sheet,
    table.columns,
    groups.map((name, index) => ({ name, at: 1 + index * 2 })),
  );
  sheet.table(table);
  sheet.paragraph(
    "Aportado es lo que ha entrado en cada inversión menos lo que ha salido, como lo cuenta Wealthfolio. Euros, sin céntimos.",
  );
}

/** Whole years, whose average means something. */
const averagedOf = (changes: YearChange[]) =>
  changes.filter(({ closing, totals }) => totals.whole && isOver(closing.day));

/** The values of each year, and their average when there are two whole years or more. */
function withAverageOf(changes: YearChange[]) {
  const over = averagedOf(changes);
  const averaged = over.length > 1;
  return {
    averaged,
    values: (value: (change: YearChange) => number) => [
      ...changes.map(value),
      ...(averaged ? [sum(over.map(value)) / over.length] : []),
    ],
  };
}

/** The sources with a name of their own; the rest go together. */
const NAMED = 6;
const SMALL = 0.02;

function drawSources(sheet: Sheet, used: YearChange[]): void {
  const totals = new Map<string, number>();
  for (const { totals: year } of used) {
    for (const [name, amount] of year.sources) totals.set(name, (totals.get(name) ?? 0) + amount);
  }
  const income = sum(used.map(({ totals: year }) => year.income));
  const names = [...totals]
    .filter(([, amount]) => Math.abs(amount) >= 0.5)
    .sort((a, b) => b[1] - a[1])
    .map(([name]) => name);
  const named = names.filter(
    (name, index) => index < NAMED && totals.get(name)! >= SMALL * Math.abs(income),
  );
  const rest = names.filter((name) => !named.includes(name));
  if (named.length === 0 && rest.length === 0) return;
  const { averaged, values } = withAverageOf(used);
  const of = (names: string[]) => (change: YearChange) =>
    sum(names.map((name) => change.totals.sources.get(name) ?? 0));
  shadedTable(sheet, {
    title: "De dónde viene el dinero cada año",
    note: "Euros, sin céntimos. Más oscuro, más dentro de cada fila",
    first: "Origen",
    columns: [...used.map(({ year }) => String(year)), ...(averaged ? ["Media"] : [])],
    rows: [
      ...named.map((name) => ({ name, values: values(of([name])) })),
      ...(rest.length > 0 ? [{ name: "Los demás", values: values(of(rest)) }] : []),
    ],
    totals: values(({ totals: year }) => year.income),
    shaded: used.length,
  });
  const apart = used.filter(({ totals: year }) => !isNothing(year.extraordinaryIncome));
  const notes = [
    rest.length > 0 ? `Los demás: ${list(rest.map((name) => name.toLowerCase()))}.` : "",
    apart.length > 0
      ? `Sin los ingresos extraordinarios: ${list(apart.map(({ year, totals: { extraordinaryIncome } }) => `${euros(extraordinaryIncome)} en ${year}`))}.`
      : "",
    partial(used, averaged),
  ].filter(Boolean);
  if (notes.length > 0) sheet.paragraph(notes.join(" "));
}

/** What to say of a year that is not over. */
function partial(used: YearChange[], averaged: boolean): string {
  const { closing } = used.at(-1)!;
  return isOver(closing.day)
    ? ""
    : `${yearOf(closing.day)} llega hasta el ${dayAndMonth(closing.day)}${averaged ? " y no entra en la media" : ""}.`;
}

function drawFixed(sheet: Sheet, earning: YearChange[], fixed: string[]): void {
  const used = earning.filter(({ totals }) => totals.outflow > 0);
  if (!used.some(({ fixed: value }) => value >= 0.5)) return;
  const height = mm(32);
  sheet.y -= mm(2);
  sheet.heading(
    "Gastos fijos y variables",
    height + mm(20),
    "Miles de euros; encima, la parte fija del gasto",
  );
  sheet.legend([
    ["Fijos", INCOME],
    ["Variables", OUTFLOW],
  ]);
  sheet.y -= mm(2);
  columnChart(
    sheet,
    used.map(({ closing, fixed: value, totals: { outflow } }) => ({
      label: closingLabel(closing.day),
      values: [value / 1000, (outflow - value) / 1000],
      caption: percent(value / outflow),
    })),
    [INCOME, OUTFLOW],
    { height, stacked: true },
  );
  const share = (value: (change: YearChange) => number) => (change: YearChange) =>
    change.totals.income > 0 ? percent(value(change) / change.totals.income) : "";
  block(
    sheet,
    "Lo que se lleva cada uno de los ingresos",
    yearly(used, [
      { title: "Fijos", width: 24, cell: ({ fixed: value }) => euros(value) },
      { title: "Variables", width: 24, cell: ({ fixed: value, totals }) => euros(totals.outflow - value) },
      { title: "Total", width: 24, cell: ({ totals }) => euros(totals.outflow) },
      { title: "% fijos", width: 18, cell: share(({ fixed: value }) => value) },
      { title: "% variables", width: 18, cell: share(({ fixed: value, totals }) => totals.outflow - value) },
      { title: "% ahorro", width: 18, cell: share(({ totals }) => totals.income - totals.outflow) },
    ]),
    "Porcentajes sobre los ingresos habituales",
  );
  const apart = used.some(({ totals }) => !isNothing(totals.extraordinaryExpenses));
  sheet.paragraph(
    `Fijos son las categorías que hay que pagar en cualquier caso, según los Ajustes: ${list(fixed)}.` +
      (apart ? " Sin los gastos extraordinarios." : ""),
  );
}

/** Past this, the columns would leave the rest too small to read. */
const MOST_MONTHS = 24;

function drawCovered(sheet: Sheet, changes: YearChange[]): void {
  const used = changes.filter(({ totals }) => totals.whole && totals.outflow > 0);
  if (used.length === 0) return;
  const monthly = ({ totals, months }: YearChange) => totals.outflow / months;
  const covered = (change: YearChange) => change.closing.groups.Cuentas / monthly(change);
  const cut = used.some((change) => covered(change) > MOST_MONTHS);
  const table = yearly(used, [
    { title: "Dinero en cuentas", width: 30, cell: ({ closing }) => euros(closing.groups.Cuentas) },
    { title: "Gasto al mes", width: 30, cell: (change) => euros(monthly(change)) },
    { title: "Meses cubiertos", width: 30, cell: (change) => number(covered(change), 1) },
  ]);
  const height = mm(26);
  sheet.y -= mm(2);
  sheet.heading(
    "Meses de gasto cubiertos al cierre de cada año",
    height + mm(16) + Sheet.tableHeight(table),
    cut ? `El gráfico se corta en ${MOST_MONTHS}` : undefined,
  );
  sheet.y -= mm(2);
  columnChart(
    sheet,
    used.map((change) => ({
      label: closingLabel(change.closing.day),
      values: [Math.min(covered(change), MOST_MONTHS)],
      caption: number(covered(change), 1),
    })),
    [INCOME],
    { height },
  );
  sheet.table(table);
  sheet.paragraph("El dinero de las cuentas al cierre, entre lo que se gastó de media al mes ese año.");
}

function drawLoans(sheet: Sheet, changes: YearChange[]): void {
  const loans = changes.flatMap(({ closing, loans: each }) =>
    each.map((loan) => ({ label: closingLabel(closing.day), ...loan })),
  );
  if (loans.length === 0) return;
  sheet.y -= mm(2);
  block(
    sheet,
    "Préstamos",
    {
      columns: [
        { title: "Año", width: 16 },
        { title: "Préstamo", width: 40 },
        right("Al empezar", 26),
        right("Pagado", 26),
        right("De ello, intereses", 30),
        right("Al cierre", 26),
      ],
      rows: loans.map(({ label, name, owed, lent, paid, interest, left }) => [
        label,
        name,
        euros(owed + lent),
        euros(paid),
        interest == null ? "" : euros(interest),
        euros(left),
      ]),
      ...DENSE,
    },
    "Lo que se debía, solo los años en que había deuda",
  );
  const notes = [
    "Lo pagado es lo que bajó la deuda más los intereses, con las cancelaciones.",
    loans.some(({ lent }) => lent > 0) ? "El año en que empieza un préstamo cuenta desde lo prestado." : "",
    loans.some(({ interest }) => interest == null)
      ? "Sin intereses en los préstamos que Wealthfolio no calcula: de ellos solo se conocen los saldos."
      : "",
  ].filter(Boolean);
  sheet.paragraph(notes.join(" "));
}

/** Houses and cars are worth what their owner says; the rest is money or close to it. */
function drawClosings(sheet: Sheet, closings: Snapshot[]): void {
  const height = mm(46);
  const things = ({ groups, loans }: Snapshot) =>
    sum(
      (["Inmuebles", "Vehículo", "Otros bienes"] as const).map(
        (group) => groups[group] - loans[group],
      ),
    );
  const goods = closings.some(({ groups }) => groups["Otros bienes"] > 0);
  sheet.heading("Patrimonio neto al cierre de cada año", height + mm(20), "Miles de euros");
  sheet.legend([
    [goods ? "Inmuebles, vehículo y otros bienes" : "Inmuebles y vehículo", INCOME],
    ["Dinero e inversiones", OUTFLOW],
  ]);
  sheet.y -= mm(2);
  columnChart(
    sheet,
    closings.map((closing) => ({
      label: closingLabel(closing.day),
      values: [things(closing) / 1000, (closing.total - things(closing)) / 1000],
      caption: number(closing.total / 1000, 0),
    })),
    [INCOME, OUTFLOW],
    { height, stacked: true },
  );
}

const CAUSES: [string, (causes: Causes) => number][] = [
  ["Ahorro", ({ saved }) => saved],
  ["Extraordin.", (causes) => causes.extraordinaryIncome + causes.extraordinaryExpenses],
  ["Inversiones", ({ investments }) => investments],
  ["De fuera", ({ outside }) => outside],
  ["Inmuebles", ({ property }) => property],
  ["Vehículo", ({ vehicle }) => vehicle],
  ["Otros bienes", ({ goods }) => goods],
  ["Otras", ({ rest }) => rest],
];

/** What each column says, for the ones that are not plain. */
const EXPLAINED: Record<string, string> = {
  "Extraordin.": "Extraordin.: los ingresos y gastos que has marcado en los Ajustes.",
  "De fuera":
    "De fuera: lo que entra en las inversiones y en la previsión sin pasar por tus cuentas, como lo que pone la empresa.",
  Vehículo: "Los inmuebles y el vehículo descuentan lo que quedaba por pagar de sus préstamos.",
  Otras: "Otras: cuentas que no están en el control de gastos y traspasos entre dos años.",
};

function drawCauses(sheet: Sheet, changes: YearChange[], grown: number): void {
  const used = CAUSES.filter(([, value]) =>
    changes.some(({ causes }) => Math.abs(value(causes)) >= 0.5),
  );
  block(
    sheet,
    "De dónde viene el cambio de cada año",
    {
      columns: [right("Año", 16), ...used.map(([name]) => right(name, 19)), right("Cambio", 21)].map(
        (column, index) => (index === 0 ? { ...column, align: "left" } : column),
      ),
      rows: changes.map(({ before, closing, causes }) => [
        closingLabel(closing.day),
        ...used.map(([, value]) => signedWhole(value(causes))),
        signedWhole(closing.total - before.total),
      ]),
      total: [
        "Total",
        ...used.map(([, value]) => signedWhole(sum(changes.map(({ causes }) => value(causes))))),
        signedWhole(grown),
      ],
      ...DENSE,
    },
    "Euros, sin céntimos",
  );
  const notes = used.flatMap(([name]) => EXPLAINED[name] ?? []);
  if (notes.length > 0) sheet.paragraph(notes.join(" "));
}

function drawSavingRate(sheet: Sheet, changes: YearChange[]): void {
  const rates = changes.filter(({ totals }) => totals.whole && totals.income > 0);
  if (rates.length === 0) return;
  const height = mm(36);
  sheet.y -= mm(2);
  sheet.heading(
    "Qué parte de los ingresos he ahorrado",
    height + mm(14),
    changes.some(({ totals }) => totals.extraordinaryIncome)
      ? "Porcentaje de los ingresos habituales"
      : "Porcentaje",
  );
  sheet.y -= mm(2);
  columnChart(
    sheet,
    rates.map(({ closing, totals: { income, outflow } }) => {
      const rate = (income - outflow) / income;
      return { label: closingLabel(closing.day), values: [rate * 100], caption: percent(rate) };
    }),
    [INCOME],
    { height },
  );
}

/** A table with a row for each year and the total below. */
function yearly(
  changes: YearChange[],
  columns: { title: string; width: number; cell: (change: YearChange) => string; total?: string }[],
): Table {
  return {
    columns: [{ title: "Año", width: 18 }, ...columns.map(({ title, width }) => right(title, width))],
    rows: changes.map((change) => [
      closingLabel(change.closing.day),
      ...columns.map(({ cell }) => cell(change)),
    ]),
    ...(columns.some(({ total }) => total) && changes.length > 1
      ? { total: ["Total", ...columns.map(({ total = "" }) => total)] }
      : {}),
    ...DENSE,
  };
}

function drawTotals(sheet: Sheet, changes: YearChange[]): void {
  const used = changes.filter(({ totals }) => totals.income || totals.outflow);
  if (used.length === 0) return;
  const ifAny = (value: number) => (isNothing(value) ? "" : euros(value));
  const add = (value: (change: YearChange) => number) => sum(used.map(value));
  const saved = ({ totals }: YearChange) => totals.income - totals.outflow;
  const columns = [
    {
      title: "Ingresos",
      width: 26,
      cell: ({ totals }: YearChange) => euros(totals.income),
      total: euros(add(({ totals }) => totals.income)),
    },
    {
      title: "Gastos",
      width: 26,
      cell: ({ totals }: YearChange) => euros(totals.outflow),
      total: euros(add(({ totals }) => totals.outflow)),
    },
    {
      title: "Gasto al mes",
      width: 24,
      // A year whose records begin halfway would give a false figure.
      cell: (change: YearChange) =>
        change.totals.whole ? euros(change.totals.outflow / change.months) : "",
    },
    {
      title: "Ahorro",
      width: 26,
      cell: (change: YearChange) => euros(saved(change), true),
      total: euros(add(saved), true),
    },
    ...(
      [
        ["Extra cobrado", "extraordinaryIncome"],
        ["Extra pagado", "extraordinaryExpenses"],
      ] as const
    )
      .map(([title, key]) => ({
        title,
        width: 27,
        cell: ({ totals }: YearChange) => ifAny(totals[key]),
        total: ifAny(add(({ totals }) => totals[key])),
      }))
      .filter(({ total }) => total),
  ];
  block(sheet, "Ingresos, gastos y ahorro", yearly(used, columns));
}

function drawGains(sheet: Sheet, changes: YearChange[]): void {
  const ifAny = (value: number) => (isNothing(value) ? "" : euros(value, true));
  const groups = INVESTED_GROUPS.filter((group) =>
    changes.some(({ gains }) => !isNothing(gains[group])),
  );
  if (groups.length === 0) return;
  block(
    sheet,
    "Lo que han ganado las inversiones",
    yearly(changes, [
      ...groups.flatMap((group) => [
        {
          title: group,
          width: 26,
          cell: ({ gains }: YearChange) => ifAny(gains[group]),
          total: ifAny(sum(changes.map(({ gains }) => gains[group]))),
        },
        {
          title: "Rentab.",
          width: 17,
          cell: ({ returns, gains }: YearChange) => {
            const ratio = returns[group];
            return ratio == null || isNothing(gains[group]) ? "" : percent(ratio, true);
          },
        },
      ]),
      {
        title: "Total",
        width: 28,
        cell: ({ causes }: YearChange) => ifAny(causes.investments),
        total: ifAny(sum(changes.map(({ causes }) => causes.investments))),
      },
    ]),
    "Subidas y bajadas, dividendos e intereses, menos comisiones e impuestos",
  );
  sheet.paragraph(
    "La rentabilidad es lo ganado en el año sobre lo que había al empezarlo más lo que se añadió, contando la fecha. Con importes pequeños o puestos a mitad de año los porcentajes se disparan.",
  );
}

function drawGroups(sheet: Sheet, changes: YearChange[]): void {
  sheet.y -= mm(2);
  const used = ([...WEALTH_GROUPS, "Deudas"] as WealthGroup[]).filter((group) =>
    changes.some(({ closing }) => Math.abs(closing.groups[group]) >= 0.5),
  );
  block(
    sheet,
    "Cierre de cada año",
    yearly(changes, [
      ...used.map((group) => ({
        title: group,
        width: 18,
        cell: ({ closing }: YearChange) => whole(closing.groups[group]),
      })),
      { title: "Neto", width: 20, cell: ({ closing }: YearChange) => whole(closing.total) },
    ]),
    "Euros, sin céntimos",
  );
}

function drawSpending(sheet: Sheet, changes: YearChange[]): void {
  const used = changes.filter(({ totals }) => totals.outflow > 0);
  if (used.length === 0) return;
  // A year that is not whole would bring the average down.
  const over = used.filter(({ closing, totals }) => totals.whole && isOver(closing.day));
  const averaged = over.length > 1;
  const withAverage = (value: (change: YearChange) => number) => [
    ...used.map(value),
    ...(averaged ? [sum(over.map(value)) / over.length] : []),
  ];
  const names = [...new Set(used.flatMap(({ totals }) => [...totals.categories.keys()]))];
  const rows = names
    .map((name) => ({ name, values: withAverage(({ totals }) => totals.categories.get(name) ?? 0) }))
    .filter(({ values }) => values.some((value) => Math.abs(value) >= 0.5))
    .sort((a, b) => sum(b.values.slice(0, used.length)) - sum(a.values.slice(0, used.length)));

  sheet.startPage(TITLE, "En qué he gastado cada año");
  shadedTable(sheet, {
    title: "Gasto de cada año por categoría",
    note: "Euros, sin céntimos. Más oscuro, más gasto dentro de cada fila",
    first: "Categoría",
    columns: [...used.map(({ year }) => String(year)), ...(averaged ? ["Media"] : [])],
    rows,
    totals: withAverage(({ totals }) => totals.outflow),
    shaded: used.length,
  });
  const { closing } = used.at(-1)!;
  const notes = [
    isOver(closing.day)
      ? ""
      : `El gasto de ${yearOf(closing.day)} llega hasta el ${dayAndMonth(closing.day)}${averaged ? " y no entra en la media" : ""}.`,
    used.some(({ totals }) => totals.extraordinaryExpenses)
      ? "Los gastos extraordinarios no están en la tabla."
      : "",
  ].filter(Boolean);
  if (notes.length > 0) sheet.paragraph(notes.join(" "));
}
