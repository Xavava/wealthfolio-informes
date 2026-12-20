import { useState } from "react";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Checkbox,
} from "@wealthfolio/ui";
import { shortDate, today, yearOf } from "../lib/dates";
import { euros, maskNumbers } from "../lib/format";
import type { Extraordinary } from "../lib/settings";
import { readLarge, type LargeMovement } from "../lib/year";
import { YearPicker } from "./controls";
import type { TabProps } from "./InformesPage";

/** The large movements of a year, to tick the ones that go apart. */
function Movements({
  title,
  empty,
  year,
  found,
  marked,
  onChange,
}: {
  title: string;
  empty: string;
  year: number;
  found: LargeMovement[];
  marked: Extraordinary[];
  onChange: (marked: Extraordinary[]) => void;
}) {
  // Also the ones marked before, even if they are no longer in Wealthfolio.
  const gone = marked
    .filter(({ id, day }) => yearOf(day) === year && !found.some((item) => item.id === id))
    .map((item) => ({ ...item, description: "Ya no está en Wealthfolio", detail: "" }));
  const all = [...found, ...gone];
  const toggle = ({ id, day, amount }: Extraordinary) =>
    onChange(
      marked.some((item) => item.id === id)
        ? marked.filter((item) => item.id !== id)
        : [...marked, { id, day, amount }],
    );

  return (
    <fieldset className="min-w-0 space-y-2">
      <legend className="text-sm font-medium">{title}</legend>
      {all.length === 0 ? <p className="text-muted-foreground text-sm">{empty}</p> : null}
      {all.map((item) => (
        <div key={item.id} className="flex items-center gap-2">
          <Checkbox
            id={item.id}
            checked={marked.some(({ id }) => id === item.id)}
            onCheckedChange={() => toggle(item)}
          />
          <label
            htmlFor={item.id}
            className="flex min-w-0 flex-1 items-center justify-between gap-2 text-sm"
          >
            <span className="min-w-0">
              <span className="block truncate">{maskNumbers(item.description)}</span>
              <span className="text-muted-foreground block truncate text-xs">
                {shortDate(item.day)} {item.detail && `· ${item.detail}`}
              </span>
            </span>
            <span className="shrink-0">{euros(item.amount)}</span>
          </label>
        </div>
      ))}
    </fieldset>
  );
}

/** Which incomes and expenses go apart, so that they do not hide the usual ones. */
export function ExtraordinaryCard({ api, years, settings, onSettings, busy, run }: TabProps) {
  const [year, setYear] = useState(years[0]);
  const [large, setLarge] = useState<Awaited<ReturnType<typeof readLarge>>>();
  const { extraordinary, extraordinaryExpenses } = settings;
  const count = extraordinary.length + extraordinaryExpenses.length;

  const search = () => run("large", async () => setLarge(await readLarge(api, year, today())));

  return (
    <Card>
      <CardHeader>
        <CardTitle>Ingresos y gastos extraordinarios</CardTitle>
        <CardDescription>
          Los que marques salen aparte, para que no tapen los de siempre ni el ahorro de cada año.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center gap-2">
          <YearPicker
            label="Año"
            years={years}
            value={year}
            onChange={(next) => {
              setYear(next);
              setLarge(undefined);
            }}
          />
          <Button
            variant="outline"
            className="shrink-0"
            disabled={busy !== undefined}
            onClick={() => void search()}
          >
            {busy === "large" ? "Buscando…" : "Ver los más grandes"}
          </Button>
        </div>
        {large ? (
          <>
            <Movements
              title="Ingresos"
              empty="Ese año no hay ingresos de 1.000 € o más, aparte de las nóminas."
              year={year}
              found={large.incomes}
              marked={extraordinary}
              onChange={(marked) => onSettings({ ...settings, extraordinary: marked })}
            />
            <Movements
              title="Gastos"
              empty="Ese año no hay gastos de 1.000 € o más."
              year={year}
              found={large.expenses}
              marked={extraordinaryExpenses}
              onChange={(marked) => onSettings({ ...settings, extraordinaryExpenses: marked })}
            />
          </>
        ) : null}
        {count > 0 ? (
          <p className="text-muted-foreground text-sm">
            {count === 1 ? "Hay uno marcado" : `Hay ${count} marcados`} entre todos los años.
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
