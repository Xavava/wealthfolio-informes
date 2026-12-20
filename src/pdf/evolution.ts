import type { Causes } from "../lib/causes";
import { dayAndMonth, daysBetween, longDate, shortDate, yearEnd, yearOf, yearStart, type Day } from "../lib/dates";
import type { YearChange } from "../lib/evolution";
import { euros, number, percent, whole } from "../lib/format";
import { sum } from "../lib/settings";
import { WEALTH_GROUPS, type Snapshot, type WealthGroup } from "../lib/wealth";
import { INCOME, OUTFLOW, columnChart, shadedTable } from "./charts";
import { block, footerFor, isNothing } from "./common";
import { Sheet, mm, type Column, type Table } from "./sheet";

const TITLE = "Evolución financiera";
const DENSE = { size: 8, rowHeight: mm(4.8) };

const isOver = (day: Day) => day.endsWith("-12-31");

/** A year, or the day when it is not over. */
const closingLabel = (day: Day) =>
  isOver(day) ? day.slice(0, 4) : `${shortDate(day).slice(0, 6)}${day.slice(2, 4)}`;

const right = (title: string, width: number): Column => ({ title, width, align: "right" });

/** The change of each year in whole euros, with a dot where there is nothing. */
const signedWhole = (value: number) => (Math.abs(value) < 0.5 ? "·" : number(value, 0, true));

export async function evolutionPdf(changes: YearChange[]): Promise<Uint8Array> {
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

  sheet.startPage(TITLE, "El detalle de cada año");
  drawTotals(sheet, changes);
  drawGains(sheet, changes);
  drawGroups(sheet, changes);
  drawSpending(sheet, changes);
  return sheet.save();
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
  const months = ({ closing: { day }, year }: YearChange) =>
    isOver(day)
      ? 12
      : (12 * (daysBetween(yearStart(year), day) + 1)) /
        (daysBetween(yearStart(year), yearEnd(year)) + 1);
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
        change.totals.whole ? euros(change.totals.outflow / months(change)) : "",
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
  const column = (group: keyof YearChange["gains"]) => ({
    title: group,
    width: 28,
    cell: ({ gains }: YearChange) => ifAny(gains[group]),
    total: ifAny(sum(changes.map(({ gains }) => gains[group]))),
  });
  const returns = {
    title: "Rentabilidad",
    width: 26,
    cell: ({ shareReturn }: YearChange) => (shareReturn == null ? "" : percent(shareReturn, true)),
  };
  const groups = (["Acciones", "Letras", "Previsión"] as const).filter((group) =>
    changes.some(({ gains }) => !isNothing(gains[group])),
  );
  if (groups.length === 0) return;
  const shares = groups.includes("Acciones");
  block(
    sheet,
    "Lo que han ganado las inversiones",
    yearly(changes, [
      ...groups.flatMap((group) => (group === "Acciones" ? [column(group), returns] : [column(group)])),
      {
        title: "Total",
        width: 30,
        cell: ({ causes }: YearChange) => ifAny(causes.investments),
        total: ifAny(sum(changes.map(({ causes }) => causes.investments))),
      },
    ]),
    "Subidas y bajadas, dividendos e intereses, menos comisiones e impuestos",
  );
  if (shares) {
    sheet.paragraph(
      "La rentabilidad de las acciones es lo ganado en el año sobre lo que valían al empezarlo más lo que se añadió, contando la fecha. Con importes pequeños los porcentajes se disparan.",
    );
  }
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
