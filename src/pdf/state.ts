import { longDate, shortDate, yearOf } from "../lib/dates";
import { euros, number, percent, quantity } from "../lib/format";
import { sum } from "../lib/settings";
import type { FinancialState, Part, Position } from "../lib/wealth";
import { INCOME, OUTFLOW, segmentedBar, signedBars } from "./charts";
import { block, causeRows, columnTotal, days, footerFor, isNothing, list, optional } from "./common";
import { Sheet, hex, mm } from "./sheet";

const TITLE = "Estado financiero";

/** From what can be used right away to what has to be sold first. */
const COLORS = {
  Ya: hex("#0b4a94"),
  "En unos días": hex("#257de0"),
  "En una fecha": hex("#6fabf0"),
  Bloqueado: hex("#f2a600"),
  "Habría que venderlo": hex("#b9c3cf"),
};

interface Tier {
  when: keyof typeof COLORS;
  what: string;
  value: number;
}

const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function tiersOf({ now: { groups }, locked, bills }: FinancialState): Tier[] {
  const waiting = sum(locked.map(({ value }) => value));
  const next = bills[0]?.day;
  const named = (names: [string, number][]) =>
    capitalized(list(names.filter(([, value]) => !isNothing(value)).map(([name]) => name)));
  const tiers: Tier[] = [
    { when: "Ya", what: "Cuentas", value: groups.Cuentas },
    {
      when: "En unos días",
      what: waiting > 0 ? "Acciones que se pueden vender" : "Acciones",
      value: groups.Acciones - waiting,
    },
    {
      when: "En una fecha",
      what: `Letras del Tesoro${next ? `, la próxima el ${shortDate(next)}` : ""}`,
      value: groups.Letras,
    },
    {
      when: "Bloqueado",
      what: named([
        ["acciones que aún no se pueden vender", waiting],
        ["previsión", groups.Previsión],
      ]),
      value: waiting + groups.Previsión,
    },
    {
      when: "Habría que venderlo",
      what: named([
        ["inmuebles", groups.Inmuebles],
        ["vehículo", groups.Vehículo],
        ["otros bienes", groups["Otros bienes"]],
      ]),
      value: groups.Inmuebles + groups.Vehículo + groups["Otros bienes"],
    },
  ];
  return tiers.filter(({ value }) => !isNothing(value));
}

export async function financialStatePdf(state: FinancialState): Promise<Uint8Array> {
  const { now, lastYear, causes, monthlyExpenses, home } = state;
  const sheet = await Sheet.create(TITLE, footerFor(now.day));
  sheet.startPage(TITLE, `Qué tengo y de qué puedo disponer, a ${longDate(now.day)}`);

  const change = now.total - lastYear.total;
  const cash = now.groups.Cuentas;
  sheet.figures([
    { label: "Patrimonio neto", value: euros(now.total), note: `${euros(change, true)} este año` },
    ...(home == null
      ? []
      : [
          {
            label: "Sin la vivienda habitual",
            value: euros(now.total - home),
            note: `${percent((now.total - home) / now.total)} del total`,
          },
        ]),
    {
      label: "Puedo usarlo ya",
      value: euros(cash),
      note: `${percent(cash / now.assets)} de lo que tengo`,
    },
    ...(monthlyExpenses > 0
      ? [
          {
            label: "Meses de gasto cubiertos",
            value: number(cash / monthlyExpenses, 0),
            note: `A ${number(monthlyExpenses, 0)} € al mes de media`,
          },
        ]
      : []),
  ]);

  const tiers = tiersOf(state);
  sheet.y -= mm(4);
  segmentedBar(
    sheet,
    tiers.map(({ when, value }) => ({
      value,
      text: percent(value / now.assets),
      color: COLORS[when],
      light: when === "Ya",
    })),
  );
  const debts = now.groups.Deudas;
  sheet.table({
    columns: [
      { title: "Cuándo puedo usarlo", width: 44 },
      { title: "Qué es", width: 80 },
      { title: "Importe", width: 32, align: "right" },
      { title: "Del total", width: 20, align: "right" },
    ],
    rows: [
      ...tiers.map(({ when, what, value }) => [
        when,
        what,
        euros(value),
        percent(value / now.assets),
      ]),
      ...(isNothing(debts) ? [] : [["Deudas", list(state.debts), euros(debts), ""]]),
    ],
    total: ["Patrimonio neto", "", euros(now.total), ""],
    colors: COLORS,
  });

  const apart = state.extraordinaryDays;
  signedBars(
    sheet,
    `Por qué ha cambiado en ${yearOf(now.day)}`,
    causeRows(causes),
    { name: `Cambio desde el ${shortDate(lastYear.day)}`, value: change },
    {
      up: INCOME,
      down: OUTFLOW,
      note: apart.length > 0 ? `Lo extraordinario: ${days(apart)}` : undefined,
    },
  );
  drawDates(sheet, state);
  drawDetail(sheet, state);
  return sheet.save();
}

/** When the Letras fall due and the locked shares can be sold. */
function drawDates(sheet: Sheet, { bills, locked }: FinancialState): void {
  const units = ({ quantity: count }: Part) => optional(count, (value) => `${quantity(value)} `);
  const one = ({ quantity: count }: Part) => count === 1;
  const dates = [
    ...bills.map((part) => ({
      ...part,
      what: `${one(part) ? "Vence" : "Vencen"} ${units(part)}${part.name}`,
    })),
    ...locked.map((part) => ({
      ...part,
      what: `Se ${one(part) ? "puede" : "pueden"} vender ${units(part)}${one(part) ? "título" : "títulos"} de ${shortName(part.name)}`,
    })),
  ].sort((a, b) => (a.day ?? "9").localeCompare(b.day ?? "9"));
  if (dates.length === 0) return;
  block(
    sheet,
    "Próximas fechas",
    {
      columns: [
        { title: "Fecha", width: 34 },
        { title: "Qué pasa", width: 100 },
        { title: "Valor de hoy", width: 42, align: "right" },
      ],
      rows: dates.map(({ day, what, value }) => [
        day ? shortDate(day) : "Sin apuntar",
        what,
        euros(value),
      ]),
    },
    "Se apuntan en los Ajustes",
  );
}

function drawDetail(sheet: Sheet, state: FinancialState): void {
  const { now, cash, shares, pensions, goods } = state;
  if ([cash, shares, pensions, goods].every((part) => part.length === 0)) return;
  sheet.startPage(TITLE, `El detalle, a ${longDate(now.day)}`);

  if (cash.length > 0) {
    block(sheet, "Cuentas", {
      columns: [
        { title: "Cuenta", width: 100 },
        { title: "Saldo", width: 40, align: "right" },
        { title: "Del total", width: 28, align: "right" },
      ],
      rows: cash.map(({ name, value }) => [
        name,
        euros(value),
        percent(value / now.groups.Cuentas),
      ]),
      total: ["Total", euros(now.groups.Cuentas), ""],
    });
  }
  if (shares.length > 0) drawShares(sheet, shares, now.groups.Acciones);

  if (pensions.length > 0) {
    const cost = columnTotal(pensions, (product) => product.cost);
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
      rows: pensions.map(({ name, value, cost: paid }) => [
        name,
        euros(value),
        ...difference(value, paid),
      ]),
      total: ["Total", euros(now.groups.Previsión), ...difference(now.groups.Previsión, cost)],
    });
  }

  if (goods.length > 0) {
    const total = sum(goods.map(({ value }) => value));
    const price = columnTotal(goods, (good) => good.price);
    block(sheet, "Inmuebles y otros bienes", {
      columns: [
        { title: "Bien", width: 42 },
        { title: "Valorado el", width: 24, align: "right" },
        { title: "Valor", width: 32, align: "right" },
        { title: "Comprado el", width: 26, align: "right" },
        { title: "Compra", width: 32, align: "right" },
        { title: "Diferencia", width: 34, align: "right" },
      ],
      rows: goods.map((good) => [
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

  sheet.paragraph(
    [
      "Cómo se calcula.",
      "Meses de gasto: el saldo de las cuentas entre el gasto medio de los últimos doce meses.",
      "Aportaciones de fuera: lo que entra en las inversiones y en la previsión sin pasar por tus cuentas, como lo que pone la empresa.",
      "Otras cuentas y movimientos: las que no están en el control de gastos.",
      "El valor de los inmuebles es una estimación, no un precio de venta.",
    ].join(" "),
  );
}

/** The company's form says nothing here: «Acme, S.A.» is «Acme». */
const shortName = (name: string) => name.replace(/,? S\.?A\.?U?\.?$/, "");

function drawShares(sheet: Sheet, shares: Position[], total: number): void {
  const cost = columnTotal(shares, (share) => share.cost);
  const gain = (value: number, paid?: number) => [
    optional(paid, (amount) => euros(value - amount, true)),
    optional(paid, (amount) => percent((value - amount) / amount, true)),
  ];
  block(sheet, "Acciones", {
    columns: [
      { title: "Valor", width: 47 },
      { title: "Sector", width: 27 },
      { title: "Títulos", width: 13, align: "right" },
      { title: "Precio", width: 17, align: "right" },
      { title: "Valor actual", width: 21, align: "right" },
      { title: "Del total", width: 15, align: "right" },
      { title: "Ganancia", width: 21, align: "right" },
      { title: "%", width: 17, align: "right" },
    ],
    rows: shares.map((share) => [
      shortName(share.name),
      share.sector ?? "",
      optional(share.quantity, quantity),
      optional(share.price, (price) => `${number(price, 3)} €`),
      euros(share.value),
      percent(share.value / total),
      ...gain(share.value, share.cost),
    ]),
    total: ["Total", "", "", "", euros(total), "", ...gain(total, cost)],
    size: 8,
  });

  // With two or fewer, the table already says it.
  if (shares.length < 3) return;
  const bySector = new Map<string, number>();
  for (const { sector, value } of shares) {
    if (sector) bySector.set(sector, (bySector.get(sector) ?? 0) + value);
  }
  const [largest] = [...bySector].sort((a, b) => b[1] - a[1]);
  const two = percent((shares[0].value + shares[1].value) / total);
  sheet.paragraph(
    largest
      ? `Concentración: el ${percent(largest[1] / total)} está en un solo sector, ${largest[0]}, y los dos valores mayores suman el ${two}.`
      : `Concentración: los dos valores mayores suman el ${two}.`,
  );
  sheet.y -= mm(3);
}
