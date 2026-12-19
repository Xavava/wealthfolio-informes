import { useState, type ReactNode } from "react";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@wealthfolio/ui";
import { today, yearOf } from "../lib/dates";
import { readClosings, readFinancialState, readWealth } from "../lib/wealth";
import { readYear, readYears } from "../lib/year";
import { evolutionPdf, financialStatePdf, yearPdf } from "../pdf/reports";
import { Field, YearPicker } from "./controls";
import type { TabProps } from "./InformesPage";

/** The years a closing chart shows well at first; the user can ask for more. */
const USUAL_YEARS = 10;

function Report({
  title,
  description,
  children,
  busy,
  waiting,
  onSave,
}: {
  title: string;
  description: string;
  children?: ReactNode;
  busy: boolean;
  waiting: boolean;
  onSave: () => void;
}) {
  return (
    <Card className="flex flex-col">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="flex-1">{children}</CardContent>
      <CardFooter>
        <Button disabled={waiting} onClick={onSave}>
          {busy ? "Preparando…" : "Guardar en PDF"}
        </Button>
      </CardFooter>
    </Card>
  );
}

export function ReportsTab({ api, years, settings, busy, run, save }: TabProps) {
  const [year, setYear] = useState(years[0]);
  const [since, setSince] = useState(years[Math.min(USUAL_YEARS, years.length) - 1]);
  const waiting = busy !== undefined;

  const state = () =>
    run("state", async () => {
      const now = today();
      const wealth = await readWealth(api, settings, now);
      const pdf = await financialStatePdf(await readFinancialState(api, wealth));
      await save(pdf, `Estado financiero ${now}`);
    });
  const summary = () =>
    run("year", async () => {
      const now = today();
      const pdf = await yearPdf(await readYear(api, settings, year, now), now);
      await save(pdf, `Resumen anual ${year}`);
    });
  const evolution = () =>
    run("evolution", async () => {
      const now = today();
      const wealth = await readWealth(api, settings, now);
      const closings = await readClosings(api, wealth, since);
      const pdf = await evolutionPdf(closings, await readYears(api, settings, since, now));
      await save(pdf, `Evolución financiera ${since}-${yearOf(now)}`);
    });

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Report
        title="Estado financiero"
        description="Lo que tienes y lo que debes hoy, con el detalle de cada cosa y lo que ha cambiado en el año."
        busy={busy === "state"}
        waiting={waiting}
        onSave={() => void state()}
      />
      <Report
        title="Resumen anual"
        description="Ingresos, gastos y ahorro de un año, por meses y subcategorías, y lo que han dado tus inversiones."
        busy={busy === "year"}
        waiting={waiting}
        onSave={() => void summary()}
      >
        <Field label="Año">
          {(id) => <YearPicker id={id} years={years} value={year} onChange={setYear} />}
        </Field>
      </Report>
      <Report
        title="Evolución financiera"
        description="Tu patrimonio al cierre de cada año, y los ingresos y gastos de todos ellos."
        busy={busy === "evolution"}
        waiting={waiting}
        onSave={() => void evolution()}
      >
        <Field label="Desde">
          {(id) => <YearPicker id={id} years={years} value={since} onChange={setSince} />}
        </Field>
      </Report>
    </div>
  );
}
