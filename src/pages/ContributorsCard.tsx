import { useState } from "react";
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from "@wealthfolio/ui";
import { today } from "../lib/dates";
import { euros } from "../lib/format";
import { readContributionKinds, type ContributionKind } from "../lib/pension";
import { CONTRIBUTORS, groupOf, type Contributor } from "../lib/settings";
import { Picker } from "./controls";
import type { TabProps } from "./InformesPage";

const OPTIONS: Record<Contributor, string> = CONTRIBUTORS;

/** Who puts each contribution to the pensions, when its text does not say it well. */
export function ContributorsCard({ api, accounts, settings, onSettings, busy, run }: TabProps) {
  const [kinds, setKinds] = useState<ContributionKind[]>();
  if (!accounts.some((account) => groupOf(account, settings) === "Previsión")) return null;

  const search = () =>
    run("contributions", async () =>
      setKinds(await readContributionKinds(api, accounts, settings, today())),
    );

  return (
    <Card>
      <CardHeader>
        <CardTitle>Quién pone cada aportación</CardTitle>
        <CardDescription>
          Para el informe de previsión. Al principio lo deduce de su concepto: «promotor» y
          «empresa» son de la empresa, y lo demás, tuyo.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {kinds?.length === 0 ? (
          <p className="text-muted-foreground text-sm">No hay ninguna aportación.</p>
        ) : null}
        {kinds?.map(({ key, text, account, count, amount, who }) => (
          <div key={key} className="grid grid-cols-2 items-center gap-2">
            <span className="min-w-0 text-sm">
              <span className="block truncate" title={text}>
                {text}
              </span>
              <span className="text-muted-foreground block truncate text-xs">
                {account} · {count === 1 ? euros(amount) : `${count} por ${euros(amount)}`}
              </span>
            </span>
            <Picker
              label={`Quién pone ${text}`}
              value={settings.contributors[key] ?? who}
              options={OPTIONS}
              onChange={(next) =>
                onSettings({
                  ...settings,
                  contributors: { ...settings.contributors, [key]: next },
                })
              }
            />
          </div>
        ))}
        {kinds ? null : (
          <Button variant="outline" disabled={busy !== undefined} onClick={() => void search()}>
            {busy === "contributions" ? "Buscando…" : "Ver las aportaciones"}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
