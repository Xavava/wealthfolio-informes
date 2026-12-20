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
import { readEvolution } from "../lib/evolution";
import { readFinancialState, readWealth } from "../lib/wealth";
import { readYear } from "../lib/year";
import { evolutionPdf } from "../pdf/evolution";
import { financialStatePdf } from "../pdf/state";
import { yearPdf } from "../pdf/year";
import { Field, YearPicker } from "./controls";
import type { TabProps } from "./InformesPage";

/** The years the charts show well; the user can ask for more. */
const USUAL_YEARS = 9;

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
      const pdf = await evolutionPdf(await readEvolution(api, wealth, since));
      await save(pdf, `Evolución financiera ${since}-${yearOf(now)}`);
    });

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Report
        title="Estado financiero"
        description="Qué tienes hoy, cuándo puedes usarlo y por qué ha cambiado en el año."
        busy={busy === "state"}
        waiting={waiting}
        onSave={() => void state()}
      />
      <Report
        title="Resumen anual"
        description="En qué has gastado, qué ha cambiado frente a otros años y adónde ha ido el ahorro."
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
        description="De dónde viene el cambio de tu patrimonio cada año: ahorro, inversiones e inmuebles."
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
