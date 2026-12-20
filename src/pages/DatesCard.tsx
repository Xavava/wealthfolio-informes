import { useState, type KeyboardEvent } from "react";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
} from "@wealthfolio/ui";
import { shortDate, today } from "../lib/dates";
import { parseNumber, quantity as units } from "../lib/format";
import { pendingReleases, sum, type Release } from "../lib/settings";
import { readUnits } from "../lib/wealth";
import { Field, Picker } from "./controls";
import type { TabProps } from "./InformesPage";

type Held = Omit<Release, "day">;

/** Until when some shares are locked, and when each group of Letras falls due. */
export function DatesCard({ api, accounts, settings, onSettings, busy, run }: TabProps) {
  const [held, setHeld] = useState<Held[]>();
  const [asset, setAsset] = useState("");
  const [amount, setAmount] = useState("");
  const [day, setDay] = useState("");

  const now = today();
  const pending = pendingReleases(settings, now);
  const leftOf = ({ asset: id, quantity }: Held) =>
    quantity - sum(pending.filter((item) => item.asset === id).map((item) => item.quantity));

  const start = () =>
    run("units", async () => {
      const found = await readUnits(api, accounts, settings);
      setHeld(found);
      setAsset((found.find((item) => leftOf(item) > 0) ?? found[0])?.asset ?? "");
    });

  const chosen = held?.find((item) => item.asset === asset);
  const left = chosen ? Math.max(0, leftOf(chosen)) : 0;
  const quantity = parseNumber(amount);
  const isRight =
    chosen !== undefined &&
    quantity !== undefined &&
    quantity > 0 &&
    quantity <= left + 1e-6 &&
    day > now;

  // Only the ones still to come are kept: the rest have nothing more to say.
  const keep = (releases: Release[]) => onSettings({ ...settings, releases });
  const add = () => {
    if (!isRight) return;
    keep([...pending, { asset: chosen.asset, name: chosen.name, quantity, day }]);
    setAmount("");
    setDay("");
  };
  const addOnEnter = ({ key }: KeyboardEvent) => {
    if (key === "Enter") add();
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Acciones bloqueadas y vencimiento de las Letras</CardTitle>
        <CardDescription>
          Wealthfolio no guarda estas fechas. Las que apuntes salen en el estado financiero, y se
          quitan solas cuando llega el día.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {pending.map((release, index) => (
          <div key={index} className="flex items-center justify-between gap-2">
            <span className="min-w-0 text-sm">
              <span className="block truncate">{release.name}</span>
              <span className="text-muted-foreground block text-xs">
                {units(release.quantity)} hasta el {shortDate(release.day)}
              </span>
            </span>
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Quitar ${release.name} hasta el ${shortDate(release.day)}`}
              onClick={() => keep(pending.filter((item) => item !== release))}
            >
              Quitar
            </Button>
          </div>
        ))}

        {held === undefined ? (
          <Button variant="outline" disabled={busy !== undefined} onClick={() => void start()}>
            {busy === "units" ? "Buscando…" : "Añadir una fecha"}
          </Button>
        ) : held.length === 0 ? (
          <p className="text-muted-foreground text-sm">No tienes acciones ni Letras.</p>
        ) : (
          // Not a form: Wealthfolio runs the add-ons where the browser does not send them.
          <div className="space-y-4">
            <Field label="Inversión">
              {(id) => (
                <Picker
                  id={id}
                  value={asset}
                  options={Object.fromEntries(held.map((item) => [item.asset, item.name]))}
                  onChange={setAsset}
                />
              )}
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Cuántas">
                {(id) => (
                  <Input
                    id={id}
                    inputMode="decimal"
                    value={amount}
                    onChange={(event) => setAmount(event.target.value)}
                    onKeyDown={addOnEnter}
                  />
                )}
              </Field>
              <Field label="Hasta el día">
                {(id) => (
                  <Input
                    id={id}
                    type="date"
                    value={day}
                    onChange={(event) => setDay(event.target.value)}
                    onKeyDown={addOnEnter}
                  />
                )}
              </Field>
            </div>
            <div className="flex items-center justify-between gap-2">
              <p className="text-muted-foreground text-sm">Sin fecha: {units(left)}</p>
              <Button disabled={!isRight} onClick={add}>
                Guardar la fecha
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
