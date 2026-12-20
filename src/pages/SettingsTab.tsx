import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@wealthfolio/ui";
import { ACCOUNT_GROUPS, groupOf, isCard, type AccountGroup } from "../lib/settings";
import { isTop } from "../lib/spending";
import { ContributorsCard } from "./ContributorsCard";
import { Picker, TickList } from "./controls";
import { CostsCard } from "./CostsCard";
import { DatesCard } from "./DatesCard";
import { ExtraordinaryCard } from "./ExtraordinaryCard";
import type { TabProps } from "./InformesPage";

const GROUPS = Object.fromEntries(ACCOUNT_GROUPS.map((group) => [group, group])) as Record<
  AccountGroup,
  string
>;

export function SettingsTab(props: TabProps) {
  const { accounts, categories, settings, onSettings } = props;
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <ExtraordinaryCard {...props} />

      <Card>
        <CardHeader>
          <CardTitle>Gastos fijos</CardTitle>
          <CardDescription>
            Los que hay que pagar de todas formas. El resumen anual los separa de los variables.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <TickList
            title="Categorías"
            ticks={categories.filter(isTop).map(({ name }) => ({ value: name, label: name }))}
            isTicked={(name) => settings.fixed.includes(name)}
            onTick={(names, ticked) => {
              const rest = settings.fixed.filter((name) => !names.includes(name));
              onSettings({ ...settings, fixed: ticked ? [...rest, ...names] : rest });
            }}
          />
        </CardContent>
      </Card>

      <DatesCard {...props} />
      <CostsCard {...props} />
      <ContributorsCard {...props} />

      <Card>
        <CardHeader>
          <CardTitle>Grupo de cada cuenta</CardTitle>
          <CardDescription>
            En qué apartado del estado financiero y de la evolución va cada una. Los informes de
            acciones y de previsión llevan las de su grupo.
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
    </div>
  );
}
