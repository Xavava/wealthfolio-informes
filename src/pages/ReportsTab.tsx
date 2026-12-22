import { useEffect, useState, type ReactNode } from "react";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@wealthfolio/ui";
import { monthIndex, monthName, today, yearOf } from "../lib/dates";
import { readEvolution } from "../lib/evolution";
import { readGoods } from "../lib/goods";
import { readPension } from "../lib/pension";
import { listShares, readShares, type ListedShare } from "../lib/shares";
import { readFinancialState, readWealth } from "../lib/wealth";
import { readMonth } from "../lib/month";
import { readYear } from "../lib/year";
import { evolutionPdf } from "../pdf/evolution";
import { goodsPdf } from "../pdf/goods";
import { monthPdf, monthTitle } from "../pdf/month";
import { pensionPdf } from "../pdf/pension";
import { sharesPdf } from "../pdf/shares";
import { financialStatePdf } from "../pdf/state";
import { yearPdf } from "../pdf/year";
import { Field, Picker, TickList, YearPicker } from "./controls";
import type { TabProps } from "./InformesPage";

/** The whole year, or one month: «m0» is January. */
type Span = "year" | `m${number}`;

/** The months that can be chosen: in the current year, up to this one. */
function spansOf(year: number, now: string): Record<Span, string> {
  const last = year === yearOf(now) ? monthIndex(now) : 11;
  const months = Array.from({ length: last + 1 }, (_, month) => [
    `m${month}`,
    month === monthIndex(now) && year === yearOf(now)
      ? `${capital(monthName(month))} (en curso)`
      : capital(monthName(month)),
  ]);
  return { year: "Año entero", ...Object.fromEntries(months) } as Record<Span, string>;
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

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

export function ReportsTab({ api, accounts, years, settings, busy, run, save }: TabProps) {
  const [year, setYear] = useState(years[0]);
  const [span, setSpan] = useState<Span>("year");
  const spans = spansOf(year, today());
  // A month of the current year that has not come yet cannot be chosen.
  const chosenSpan: Span = span in spans ? span : "year";
  const [since, setSince] = useState(years[Math.min(USUAL_YEARS, years.length) - 1]);
  const [listed, setListed] = useState<ListedShare[]>();
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const waiting = busy !== undefined;

  // Another group for an account may change what there is to choose from.
  useEffect(() => setListed(undefined), [settings.groups]);

  const state = () =>
    run("state", async () => {
      const now = today();
      const wealth = await readWealth(api, settings, now);
      const pdf = await financialStatePdf(await readFinancialState(api, wealth));
      await save(pdf, "Estado financiero");
    });
  const summary = () =>
    run("year", async () => {
      const now = today();
      if (chosenSpan === "year") {
        const pdf = await yearPdf(await readYear(api, settings, year, now), now);
        await save(pdf, `Resumen anual ${year}`);
        return;
      }
      const month = Number(chosenSpan.slice(1));
      const pdf = await monthPdf(await readMonth(api, settings, year, month, now), now);
      await save(pdf, monthTitle(year, month));
    });
  const evolution = () =>
    run("evolution", async () => {
      const now = today();
      const wealth = await readWealth(api, settings, now);
      const pdf = await evolutionPdf(await readEvolution(api, wealth, since));
      await save(pdf, `Evolución financiera ${since}-${yearOf(now)}`);
    });

  const list = () =>
    run("list", async () => {
      const found = await listShares(api, accounts, settings, today());
      setListed(found);
      setChosen(new Set(found.filter(({ held }) => held).map(({ asset }) => asset)));
    });
  const shares = () =>
    run("shares", async () => {
      const now = today();
      const pdf = await sharesPdf(await readShares(api, settings, now, listed && chosen));
      await save(pdf, "Acciones");
    });
  const pension = () =>
    run("pension", async () => {
      const now = today();
      const pdf = await pensionPdf(await readPension(api, settings, now));
      await save(pdf, "Previsión y ahorro de empresa");
    });
  const goods = () =>
    run("goods", async () => {
      const now = today();
      const pdf = await goodsPdf(await readGoods(api, settings, now));
      await save(pdf, "Viviendas y vehículos");
    });
  const tick = (assets: string[], ticked: boolean) => {
    const rest = [...chosen].filter((asset) => !assets.includes(asset));
    setChosen(new Set(ticked ? [...rest, ...assets] : rest));
  };

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Report
        title="Estado financiero"
        description="Qué tienes hoy, cuándo puedes usarlo y por qué ha cambiado en el año. Frente a hace un año, cómo está repartido y lo que vence en los próximos doce meses."
        busy={busy === "state"}
        waiting={waiting}
        onSave={() => void state()}
      />
      <Report
        title="Resumen anual"
        description="En qué has gastado, qué ha cambiado frente a otros años y adónde ha ido el ahorro. Del año entero, con los fijos mes a mes y los meses raros, o de un mes."
        busy={busy === "year"}
        waiting={waiting}
        onSave={() => void summary()}
      >
        <div className="grid grid-cols-2 gap-3">
          <Field label="Año">
            {(id) => <YearPicker id={id} years={years} value={year} onChange={setYear} />}
          </Field>
          <Field label="Periodo">
            {(id) => <Picker id={id} value={chosenSpan} options={spans} onChange={setSpan} />}
          </Field>
        </div>
      </Report>
      <Report
        title="Evolución financiera"
        description="De dónde viene el cambio de tu patrimonio cada año: ahorro, inversiones e inmuebles. Mes a mes, de dónde viene el dinero, gastos fijos, rentabilidad de cada inversión y préstamos."
        busy={busy === "evolution"}
        waiting={waiting}
        onSave={() => void evolution()}
      >
        <Field label="Desde">
          {(id) => <YearPicker id={id} years={years} value={since} onChange={setSince} />}
        </Field>
      </Report>
      <Report
        title="Acciones"
        description="Cuánto ha ganado cada valor desde el principio, sumando todas las cuentas: subida, dividendos, ventas y comisiones. Año a año, con su rentabilidad, su dividendo sobre lo que costó y su peso."
        busy={busy === "shares"}
        waiting={waiting}
        onSave={() => void shares()}
      >
        {listed ? (
          <TickList
            title="Valores"
            ticks={listed.map(({ asset, name, held }) => ({
              value: asset,
              label: held ? name : `${name} (ya no quedan)`,
            }))}
            isTicked={(asset) => chosen.has(asset)}
            onTick={tick}
            onAll={(ticked) => tick(listed.map(({ asset }) => asset), ticked)}
          />
        ) : (
          <div className="space-y-2">
            <p className="text-muted-foreground text-sm">Salen todos los que tienes ahora.</p>
            <Button variant="outline" disabled={waiting} onClick={() => void list()}>
              {busy === "list" ? "Buscando…" : "Elegir otros"}
            </Button>
          </div>
        )}
      </Report>
      <Report
        title="Previsión y ahorro de empresa"
        description="Cuánto hay en tu plan de pensiones y en otros ahorros, quién lo ha puesto y cuánto ha ganado. Las aportaciones frente al límite que desgrava."
        busy={busy === "pension"}
        waiting={waiting}
        onSave={() => void pension()}
      />
      <Report
        title="Viviendas y vehículos"
        description="Lo que valen frente a lo que costaron, y lo que cuesta cada uno al año y al mes. Año a año, su valor y su préstamo, y lo que ha costado en total."
        busy={busy === "goods"}
        waiting={waiting}
        onSave={() => void goods()}
      />
    </div>
  );
}
