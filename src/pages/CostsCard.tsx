import { useState } from "react";
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from "@wealthfolio/ui";
import { today, yearStart } from "../lib/dates";
import { NO_SUBCATEGORY, splitCategory } from "../lib/filters";
import { costsOf } from "../lib/goods";
import type { Costs } from "../lib/settings";
import { isTop, readPayees } from "../lib/spending";
import { Picker, TickList, type Tick } from "./controls";
import type { TabProps } from "./InformesPage";

/** Which expenses belong to each house and vehicle. Each one can only be of one of them. */
export function CostsCard(props: TabProps) {
  const { api, accounts, years, categories, goods, settings, onSettings, busy, run } = props;
  const [good, setGood] = useState(goods[0]?.id ?? "");
  const [payees, setPayees] = useState<Tick[]>();
  if (goods.length === 0) return null;

  const costs = costsOf(goods, categories, settings);
  /** «Gasolina · Coche» when it already belongs to another one. */
  const labelled = (kind: keyof Costs, id: string, name: string) => {
    const other = goods.find((item) => item.id !== good && costs[item.id]?.[kind].includes(id));
    return other ? `${name} · ${other.name}` : name;
  };
  const tick = (kind: keyof Costs) => (ids: string[], ticked: boolean) => {
    const next = Object.fromEntries(
      goods.map((item) => {
        const own = costs[item.id] ?? { categories: [], payees: [] };
        const rest = own[kind].filter((id) => !ids.includes(id));
        const changed = ticked && item.id === good ? [...rest, ...ids] : rest;
        return [item.id, { ...own, [kind]: changed }];
      }),
    );
    onSettings({ ...settings, costs: next });
  };
  const ticks = categories.flatMap((category): Tick[] => {
    const { categoryId: id, path } = category;
    const [root, rest] = splitCategory(path);
    if (!isTop(category))
      return [{ value: id, label: labelled("categories", id, rest), nested: true }];
    const inside = categories.filter((other) => splitCategory(other.path)[0] === root);
    if (inside.length === 1) return [{ value: id, label: labelled("categories", id, root) }];
    return [
      { value: root, label: root, values: inside.map(({ categoryId }) => categoryId) },
      { value: id, label: labelled("categories", id, NO_SUBCATEGORY), nested: true },
    ];
  });
  const search = () =>
    run("payees", async () => {
      const found = await readPayees(
        api,
        accounts.map(({ id }) => id),
        { from: yearStart(years.at(-1)!), to: today() },
      );
      setPayees(found.map(({ id, name, count }) => ({ value: id, label: name, count })));
    });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Gastos de cada vivienda y vehículo</CardTitle>
        <CardDescription>
          Los que salen en su informe. Al principio, los habituales de una casa van a la vivienda
          habitual, y los de un coche al único vehículo que haya.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <Picker
          label="Vivienda o vehículo"
          value={good}
          options={Object.fromEntries(goods.map(({ id, name }) => [id, name]))}
          onChange={setGood}
        />
        <TickList
          title="Categorías"
          ticks={ticks}
          isTicked={(id) => costs[good]?.categories.includes(id) ?? false}
          onTick={tick("categories")}
        />
        {payees ? (
          <TickList
            title="Beneficiarios"
            ticks={payees.map((payee) => ({
              ...payee,
              label: labelled("payees", payee.value, payee.label),
            }))}
            isTicked={(id) => costs[good]?.payees.includes(id) ?? false}
            onTick={tick("payees")}
          />
        ) : (
          <Button variant="outline" disabled={busy !== undefined} onClick={() => void search()}>
            {busy === "payees" ? "Buscando…" : "Elegir también por beneficiario"}
          </Button>
        )}
        <p className="text-muted-foreground text-sm">
          Si un gasto encaja por los dos, cuenta el beneficiario.
        </p>
      </CardContent>
    </Card>
  );
}
