import { useMemo, useState } from "react";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Input,
} from "@wealthfolio/ui";
import { fileDate, periodRange, shortDate, today, type Period } from "../lib/dates";
import {
  ALL,
  NONE,
  NO_FILTERS,
  NO_SUBCATEGORY,
  categoriesOf,
  choose,
  countBy,
  isChosen,
  matches,
  payeeOf,
  splitCategory,
  type Filters,
} from "../lib/filters";
import { euros, parseNumber } from "../lib/format";
import { COLUMNS, sum, type ColumnId } from "../lib/settings";
import { KINDS, isInvesting, readStatement, type Kind, type Statement } from "../lib/statement";
import { statementPdf } from "../pdf/statement";
import { Field, Picker, TickList, type Tick } from "./controls";
import type { TabProps } from "./InformesPage";

const PERIODS: Record<Period | "custom", string> = {
  "1D": "Último día",
  "1W": "Última semana",
  "1M": "Último mes",
  "3M": "Últimos 3 meses",
  "6M": "Últimos 6 meses",
  YTD: "En lo que va del año",
  "1Y": "Último año",
  "3Y": "Últimos 3 años",
  "5Y": "Últimos 5 años",
  ALL: "Todo el tiempo",
  "this-month": "Este mes",
  "last-month": "Mes pasado",
  "this-quarter": "Este trimestre",
  "last-quarter": "Trimestre pasado",
  "last-year": "Año pasado",
  custom: "Otras fechas",
};

const FORMATS = {
  separate: "Cada cuenta en sus hojas, con su saldo",
  joint: "Todas juntas, por fecha",
};

/** Every category with its subcategories below. Ticking it ticks them all. */
function categoryTicks(counts: [string, number][]): Tick[] {
  const byRoot = new Map<string, [string, number][]>();
  for (const entry of counts) {
    const [root] = splitCategory(entry[0]);
    byRoot.set(root, [...(byRoot.get(root) ?? []), entry]);
  }
  return [...byRoot].flatMap(([root, entries]): Tick[] => [
    {
      value: `root:${root}`,
      label: root,
      count: sum(entries.map(([, count]) => count)),
      values: entries.map(([path]) => path),
    },
    ...entries
      .filter(([path]) => path !== root || entries.length > 1)
      .map(([path, count]) => ({
        value: path,
        label: splitCategory(path)[1] || NO_SUBCATEGORY,
        count,
        nested: true,
      })),
  ]);
}

export function StatementsTab({
  api,
  accounts,
  years,
  settings,
  onSettings,
  busy,
  run,
  save,
}: TabProps) {
  const rangeOf = (next: Period) => periodRange(next, today(), years[years.length - 1]);
  const [accountIds, setAccountIds] = useState<ReadonlySet<string>>(new Set());
  const [period, setPeriod] = useState<Period | "custom">("last-month");
  const [dates, setDates] = useState(() => rangeOf("last-month"));
  const [format, setFormat] = useState<keyof typeof FORMATS>("separate");
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [amounts, setAmounts] = useState({ min: "", max: "" });
  const [statement, setStatement] = useState<Statement>();

  const { from, to } = dates;
  const validDates = from !== "" && to !== "" && from <= to;
  const applied = useMemo(
    () => ({ ...filters, min: parseNumber(amounts.min), max: parseNumber(amounts.max) }),
    [filters, amounts],
  );
  const moves = useMemo(
    () => statement?.accounts.flatMap((account) => account.moves) ?? [],
    [statement],
  );
  const shown = useMemo(() => moves.filter((move) => matches(move, applied)), [moves, applied]);
  const ticks = useMemo(
    () => ({
      kinds: countBy(moves, ({ kind }) => [kind]).map(([value, count]) => ({
        value,
        label: KINDS[value as Kind],
        count,
      })),
      categories: categoryTicks(countBy(moves, categoriesOf)),
      payees: countBy(moves, (move) => [payeeOf(move)]).map(([value, count]) => ({
        value,
        label: value,
        count,
      })),
    }),
    [moves],
  );

  /** What was read no longer fits what is asked for. The filters stay. */
  const choosePeriod = (next: Period | "custom") => {
    setPeriod(next);
    if (next === "custom") return;
    setDates(rangeOf(next));
    setStatement(undefined);
  };
  const changeDate = (change: Partial<typeof dates>) => {
    setDates({ ...dates, ...change });
    setStatement(undefined);
  };

  const read = () =>
    run("read", async () => {
      // What is yet to come is not in the balance.
      const now = today();
      const until = to < now ? to : now;
      setStatement(await readStatement(api, { accountIds, from, to: until < from ? to : until }));
    });
  const print = () =>
    run("statement", async () => {
      const joint = format === "joint" && accountIds.size > 1;
      const options = { filters: applied, columns: settings.columns, joint };
      const pdf = await statementPdf(statement!, options, today());
      const who =
        statement!.accounts.length === 1
          ? statement!.accounts[0].account.name
          : `${statement!.accounts.length} cuentas`;
      const [first, last] = [statement!.from, statement!.to].map(fileDate);
      await save(pdf, `Extracto ${who} ${first} a ${last}`);
    });

  const filterList = (
    title: string,
    list: Tick[],
    name: "kinds" | "categories" | "payees",
  ) => (
    <TickList
      title={title}
      ticks={list}
      isTicked={(value) => isChosen(filters[name], value)}
      onTick={(values, ticked) =>
        setFilters({ ...filters, [name]: choose(filters[name], values, ticked) })
      }
      onAll={(ticked) => setFilters({ ...filters, [name]: ticked ? ALL : NONE })}
    />
  );

  const gaps = statement?.accounts.filter(({ account, gap }) => gap !== 0 && !isInvesting(account));
  const total = sum(shown.map(({ amount }) => amount));

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>Cuentas y fechas</CardTitle>
          <CardDescription>
            Elige qué movimientos quieres leer. Después podrás filtrarlos.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          <TickList
            title="Cuentas"
            ticks={accounts.map(({ id, name }) => ({ value: id, label: name }))}
            isTicked={(id) => accountIds.has(id)}
            onTick={([id], ticked) => {
              const next = new Set(accountIds);
              if (ticked) next.add(id);
              else next.delete(id);
              setAccountIds(next);
              setStatement(undefined);
            }}
            onAll={(ticked) => {
              setAccountIds(new Set(ticked ? accounts.map(({ id }) => id) : []));
              setStatement(undefined);
            }}
          />
          <div className="space-y-4">
            <Field label="Periodo">
              {(id) => (
                <Picker id={id} value={period} options={PERIODS} onChange={choosePeriod} />
              )}
            </Field>
            {period === "custom" ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Desde">
                  {(id) => (
                    <Input
                      id={id}
                      type="date"
                      value={from}
                      onChange={(event) => changeDate({ from: event.target.value })}
                    />
                  )}
                </Field>
                <Field label="Hasta">
                  {(id) => (
                    <Input
                      id={id}
                      type="date"
                      value={to}
                      onChange={(event) => changeDate({ to: event.target.value })}
                    />
                  )}
                </Field>
              </div>
            ) : (
              <p className="text-muted-foreground text-sm">
                Del {shortDate(from)} al {shortDate(to)}.
              </p>
            )}
          </div>
        </CardContent>
        <CardFooter>
          <Button
            variant={statement ? "outline" : "default"}
            disabled={busy !== undefined || accountIds.size === 0 || !validDates}
            onClick={() => void read()}
          >
            {busy === "read" ? "Leyendo…" : "Ver movimientos"}
          </Button>
        </CardFooter>
      </Card>

      {gaps?.length ? (
        <Alert variant="warning">
          <AlertTitle>Los movimientos no explican todo el saldo</AlertTitle>
          <AlertDescription>
            {gaps.map(({ account, gap }) => (
              <p key={account.id}>
                En «{account.name}» faltan {euros(gap, true)} para llegar al saldo de Wealthfolio.
              </p>
            ))}
          </AlertDescription>
        </Alert>
      ) : null}

      {statement ? (
        <Card>
          <CardHeader>
            <CardTitle>Qué sale en el extracto</CardTitle>
            <CardDescription>
              {moves.length === 0
                ? "No hay ningún movimiento en estas fechas."
                : `${shown.length} de ${moves.length} movimientos, que suman ${euros(total, true)}.`}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="grid gap-4 lg:grid-cols-3">
              {filterList("Tipos de movimiento", ticks.kinds, "kinds")}
              {filterList("Categorías y subcategorías", ticks.categories, "categories")}
              {filterList("Beneficiarios", ticks.payees, "payees")}
            </div>
            <p className="text-muted-foreground text-sm">
              Wealthfolio solo guarda el beneficiario y la categoría en las cuentas incluidas en el
              control de gastos.
            </p>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Con el texto">
                {(id) => (
                  <Input
                    id={id}
                    value={filters.text}
                    onChange={(event) => setFilters({ ...filters, text: event.target.value })}
                  />
                )}
              </Field>
              <Field label="Importe desde">
                {(id) => (
                  <Input
                    id={id}
                    inputMode="decimal"
                    value={amounts.min}
                    onChange={(event) => setAmounts({ ...amounts, min: event.target.value })}
                  />
                )}
              </Field>
              <Field label="Importe hasta">
                {(id) => (
                  <Input
                    id={id}
                    inputMode="decimal"
                    value={amounts.max}
                    onChange={(event) => setAmounts({ ...amounts, max: event.target.value })}
                  />
                )}
              </Field>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <TickList
                title="Columnas"
                ticks={(Object.keys(COLUMNS) as ColumnId[]).map((id) => ({
                  value: id,
                  label: id === "asset" ? "Valor (acción, fondo…)" : COLUMNS[id],
                }))}
                isTicked={(id) => settings.columns.includes(id as ColumnId)}
                onTick={([id], ticked) =>
                  onSettings({
                    ...settings,
                    columns: ticked
                      ? [...settings.columns, id as ColumnId]
                      : settings.columns.filter((column) => column !== id),
                  })
                }
              />
              <div className="space-y-4">
                {statement.accounts.length > 1 ? (
                  <Field label="Cómo se reparten">
                    {(id) => (
                      <Picker id={id} value={format} options={FORMATS} onChange={setFormat} />
                    )}
                  </Field>
                ) : null}
                <p className="text-muted-foreground text-sm">
                  Las columnas que se queden vacías no salen. Si no caben, la hoja se pone en
                  horizontal. Se recuerdan para la próxima vez.
                </p>
              </div>
            </div>
          </CardContent>
          <CardFooter>
            <Button
              disabled={busy !== undefined || settings.columns.length === 0}
              onClick={() => void print()}
            >
              {busy === "statement" ? "Preparando…" : "Guardar en PDF"}
            </Button>
          </CardFooter>
        </Card>
      ) : null}
    </div>
  );
}
