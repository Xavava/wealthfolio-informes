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
import { ACCOUNT_GROUPS, groupOf, isCard, type AccountGroup } from "../lib/settings";
import { readLargeIncomes, type LargeIncome } from "../lib/year";
import { Picker, YearPicker } from "./controls";
import { DatesCard } from "./DatesCard";
import type { TabProps } from "./InformesPage";

const GROUPS = Object.fromEntries(ACCOUNT_GROUPS.map((group) => [group, group])) as Record<
  AccountGroup,
  string
>;

export function SettingsTab(props: TabProps) {
  const { api, accounts, years, settings, onSettings, busy, run } = props;
  const [year, setYear] = useState(years[0]);
  const [incomes, setIncomes] = useState<LargeIncome[]>();

  const search = () =>
    run("incomes", async () => setIncomes(await readLargeIncomes(api, year, today())));

  const marked = settings.extraordinary;
  // Also the ones marked before, even if they are no longer in Wealthfolio.
  const gone = marked.filter(
    ({ id, day }) =>
      incomes && yearOf(day) === year && !incomes.some((income) => income.id === id),
  );
  const toggle = ({ id, day, amount }: { id: string; day: string; amount: number }) =>
    onSettings({
      ...settings,
      extraordinary: marked.some((income) => income.id === id)
        ? marked.filter((income) => income.id !== id)
        : [...marked, { id, day, amount }],
    });

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>Ingresos extraordinarios</CardTitle>
          <CardDescription>
            Los que marques salen aparte, para que no tapen los ingresos de siempre ni el ahorro de
            cada mes.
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
                setIncomes(undefined);
              }}
            />
            <Button
              variant="outline"
              className="shrink-0"
              disabled={busy !== undefined}
              onClick={() => void search()}
            >
              {busy === "incomes" ? "Buscando…" : "Ver los más grandes"}
            </Button>
          </div>
          {incomes?.length === 0 && gone.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              Ese año no hay ingresos de más de 1.000 €.
            </p>
          ) : null}
          {[
            ...(incomes ?? []),
            ...gone.map((income) => ({
              ...income,
              description: "Ya no está en Wealthfolio",
              accountName: "",
            })),
          ].map((income) => (
            <div key={income.id} className="flex items-center gap-2">
              <Checkbox
                id={income.id}
                checked={marked.some(({ id }) => id === income.id)}
                onCheckedChange={() => toggle(income)}
              />
              <label
                htmlFor={income.id}
                className="flex min-w-0 flex-1 items-center justify-between gap-2 text-sm"
              >
                <span className="min-w-0">
                  <span className="block truncate">{maskNumbers(income.description)}</span>
                  <span className="text-muted-foreground block truncate text-xs">
                    {shortDate(income.day)} {income.accountName && `· ${income.accountName}`}
                  </span>
                </span>
                <span className="shrink-0">{euros(income.amount)}</span>
              </label>
            </div>
          ))}
          {marked.length > 0 ? (
            <p className="text-muted-foreground text-sm">
              {marked.length === 1 ? "Hay uno marcado" : `Hay ${marked.length} marcados`} entre
              todos los años.
            </p>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Grupo de cada cuenta</CardTitle>
          <CardDescription>
            En qué apartado del estado financiero y de la evolución va cada una.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {accounts
            .filter((account) => !isCard(account))
            .map((account) => (
              <div key={account.id} className="grid grid-cols-2 items-center gap-2">
                <span className="truncate text-sm" title={account.name}>
                  {account.name}
                </span>
                <Picker
                  label={`Grupo de ${account.name}`}
                  value={groupOf(account, settings) as AccountGroup}
                  options={GROUPS}
                  onChange={(group) =>
                    onSettings({
                      ...settings,
                      groups: { ...settings.groups, [account.id]: group },
                    })
                  }
                />
              </div>
            ))}
          <p className="text-muted-foreground text-sm">Las tarjetas van siempre en las deudas.</p>
        </CardContent>
      </Card>

      <DatesCard {...props} />
    </div>
  );
}
