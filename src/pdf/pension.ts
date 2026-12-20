import { longDate, shortDate, yearOf, type Day } from "../lib/dates";
import { euros, number, percent, quantity } from "../lib/format";
import {
  addOrigins,
  originKeys,
  type Origin,
  type PensionReport,
  type PensionYear,
  type Product,
} from "../lib/pension";
import { sum } from "../lib/settings";
import { INCOME, OUTFLOW, columnChart, segmentedBar } from "./charts";
import { block, footerFor, isNothing, optional, some } from "./common";
import { Sheet, hex, mm, type Column } from "./sheet";

const TITLE = "Previsión y ahorro de empresa";

const NAMES: Record<keyof Origin, string> = {
  before: "Lo que ya había al empezar",
  company: "Puesto por la empresa",
  me: "Puesto por mí",
  earned: "Lo que ha ganado",
  taken: "Lo que he sacado",
};
const COLORS: Partial<Record<keyof Origin, ReturnType<typeof hex>>> = {
  before: hex("#b9c3cf"),
  company: INCOME,
  me: OUTFLOW,
  earned: hex("#16967a"),
};
/** The products that fit beside each other. */
const MOST_PRODUCTS = 3;

const right = (title: string, width: number): Column => ({ title, width, align: "right" });
const latest = ({ years }: Product): PensionYear => years.at(-1)!;

export async function pensionPdf({ now, products }: PensionReport): Promise<Uint8Array> {
  const sheet = await Sheet.create(TITLE, footerFor(now));
  sheet.startPage(TITLE, `Cuánto hay, quién lo ha puesto y cuánto ha ganado, a ${longDate(now)}`);
  const value = sum(products.map((product) => latest(product).value));
  const origin = addOrigins(products.map((product) => latest(product).until));
  const put = origin.company + origin.me;
  const last = products.map((product) => product.last).sort()[0];
  const figure = (label: string, key: "company" | "me") =>
    isNothing(origin[key])
      ? []
      : [
          {
            label,
            value: euros(origin[key]),
            note: `${percent(origin[key] / put)} de las aportaciones`,
          },
        ];
  sheet.figures([
    { label: "Vale hoy", value: euros(value), note: `Con datos hasta el ${shortDate(last)}` },
    ...figure("Ha puesto la empresa", "company"),
    ...figure("He puesto yo", "me"),
    { label: "Ha ganado", value: euros(origin.earned, true), note: "Intereses y cambio de valor" },
  ]);

  const keys = originKeys.filter((key) => !isNothing(origin[key]));
  const colors = Object.fromEntries(
    keys.flatMap((key) => (COLORS[key] ? [[NAMES[key], COLORS[key]]] : [])),
  );
  const positive = sum(keys.map((key) => Math.max(0, origin[key])));
  sheet.y -= mm(4);
  segmentedBar(
    sheet,
    keys.flatMap((key) => {
      const color = COLORS[key];
      const text = percent(origin[key] / positive);
      const light = key === "company" || key === "earned";
      return color ? [{ value: origin[key], text, color, light }] : [];
    }),
  );
  const beside = products.length > 1 && products.length <= MOST_PRODUCTS ? products : [];
  sheet.table({
    columns: [
      { title: "De dónde viene", width: 56 },
      ...beside.map(({ name }) => right(name, 36)),
      right("Total", 34),
      right("Del total", 20),
    ],
    rows: keys.map((key) => [
      NAMES[key],
      ...beside.map((product) => some(latest(product).until[key])),
      euros(origin[key]),
      percent(origin[key] / value),
    ]),
    total: ["Vale hoy", ...beside.map((product) => euros(latest(product).value)), euros(value), ""],
    colors,
  });
  drawYears(sheet, products, now);
  for (const product of products) drawProduct(sheet, product, now);
  sheet.paragraph(
    "La rentabilidad de cada año es lo ganado sobre lo que había al empezarlo más lo que se añadió, contando la fecha. La de este año llega hasta el último dato. Las acciones que da la empresa no están aquí: van en el informe de Acciones. Quién pone cada aportación se elige en los Ajustes.",
  );
  return sheet.save();
}

const nameOf = (day: Day, now: Day) => (day === now ? "Hoy" : String(yearOf(day)));

function drawYears(sheet: Sheet, products: Product[], now: Day): void {
  const days = [...new Set(products.flatMap(({ years }) => years.map(({ day }) => day)))].sort();
  const keys = originKeys.filter((key) => COLORS[key]);
  sheet.heading("Al cierre de cada año", mm(62), "Euros");
  sheet.y -= mm(6);
  columnChart(
    sheet,
    days.map((day) => {
      const then = products.flatMap(({ years }) => years.filter((year) => year.day === day));
      const origin = addOrigins(then.map(({ until }) => until));
      return {
        label: nameOf(day, now),
        caption: number(sum(then.map(({ value }) => value)), 0),
        values: keys.map((key) => origin[key]),
      };
    }),
    keys.map((key) => COLORS[key]!),
    { height: mm(44), stacked: true },
  );
}

function drawProduct(sheet: Sheet, product: Product, now: Day): void {
  const { name, years, unit, last } = product;
  const { until, value } = latest(product);
  const has = (key: keyof Origin) => !isNothing(until[key]);
  const columns = (
    [
      ["company", "Empresa", 28],
      ["me", "Yo", 24],
      ["taken", "Sacado", 26],
    ] as const
  ).filter(([key]) => has(key));
  block(
    sheet,
    name,
    {
      columns: [
        { title: "Año", width: 20 },
        ...columns.map(([, title, width]) => right(title, width)),
        right("Ha ganado", 26),
        right("Rentabilidad", 24),
        ...(unit ? [right("Participaciones", 28)] : []),
        right("Vale al cierre", 30),
      ],
      rows: years.map((year) => [
        nameOf(year.day, now),
        ...columns.map(([key]) => some(year.moved[key])),
        isNothing(year.moved.earned) ? "" : euros(year.moved.earned, true),
        isNothing(year.moved.earned) ? "" : optional(year.yield, (ratio) => percent(ratio, true)),
        ...(unit ? [quantity(year.units ?? 0)] : []),
        euros(year.value),
      ]),
      total: [
        "Total",
        ...columns.map(([key]) => euros(until[key])),
        euros(until.earned, true),
        "",
        ...(unit ? [""] : []),
        euros(value),
      ],
      size: 8,
      rowHeight: mm(4.8),
    },
    unit
      ? `Participación: ${number(unit.price.value, 3)} € el ${shortDate(unit.price.day)}. Pagada de media a ${number(unit.paid, 3)} €`
      : `Último dato del ${shortDate(last)}`,
  );
}
