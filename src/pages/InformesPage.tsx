import { useCallback, useEffect, useState } from "react";
import type { Account, HostAPI, SpendCategory } from "@wealthfolio/addon-sdk";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@wealthfolio/ui";
import { today, yearOf } from "../lib/dates";
import { pdfName } from "../lib/format";
import { listGoods, type NamedGood } from "../lib/goods";
import { readAccounts, readFirstYear } from "../lib/host";
import { loadSettings, saveSettings, type Settings } from "../lib/settings";
import { expenseCategories } from "../lib/spending";
import { ReportsTab } from "./ReportsTab";
import { SettingsTab } from "./SettingsTab";
import { StatementsTab } from "./StatementsTab";

/** What every tab needs to know and do. */
export interface TabProps {
  api: HostAPI;
  accounts: Account[];
  /** From the current one to the one with the first movement. */
  years: number[];
  /** The ones of the expenses. */
  categories: SpendCategory[];
  /** Houses and vehicles. */
  goods: NamedGood[];
  settings: Settings;
  onSettings: (settings: Settings) => void;
  /** What is being done, if anything: the rest waits for it. */
  busy: string | undefined;
  /** Does something that may take a while, and shows the problem if it fails. */
  run: (task: string, work: () => Promise<void>) => Promise<void>;
  save: (pdf: Uint8Array, name: string) => Promise<void>;
}

interface Loaded {
  accounts: Account[];
  years: number[];
  categories: SpendCategory[];
  goods: NamedGood[];
}

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : typeof error === "string" ? error : JSON.stringify(error);

export function InformesPage({ api }: { api: HostAPI }) {
  const [loaded, setLoaded] = useState<Loaded>();
  const [settings, setSettings] = useState<Settings>();
  const [busy, setBusy] = useState<string>();
  const [problem, setProblem] = useState<string>();

  const run = useCallback(async (task: string, work: () => Promise<void>) => {
    setBusy(task);
    setProblem(undefined);
    try {
      await work();
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setBusy(undefined);
    }
  }, []);

  useEffect(() => {
    void run("load", async () => {
      const accounts = await readAccounts(api);
      const [firstYear, categories, goods] = await Promise.all([
        readFirstYear(api, accounts),
        api.spending.getCategories(),
        listGoods(api),
      ]);
      const now = yearOf(today());
      setSettings(await loadSettings(api.storage));
      setLoaded({
        accounts: [...accounts].sort((a, b) => a.name.localeCompare(b.name, "es")),
        categories: expenseCategories(categories),
        goods,
        years: Array.from({ length: Math.max(1, now - firstYear + 1) }, (_, index) => now - index),
      });
    });
  }, [api, run]);

  const onSettings = useCallback(
    (next: Settings) => {
      setSettings(next);
      saveSettings(api.storage, next).catch((error: unknown) => setProblem(errorText(error)));
    },
    [api],
  );

  const save = useCallback(
    async (pdf: Uint8Array, name: string) => {
      // It gives false when the user closes the window without choosing a place.
      if (await api.files.openSaveDialog(pdf, pdfName(name, today()))) api.toast.success("PDF guardado.");
    },
    [api],
  );

  return (
    <div className="space-y-4 p-6">
      <div>
        <h1 className="text-xl font-semibold">Informes</h1>
        <p className="text-muted-foreground text-sm">
          Se guardan en PDF, para imprimirlos o archivarlos. No cambian nada en Wealthfolio.
        </p>
      </div>

      {problem ? (
        <Alert variant="error">
          <AlertTitle>No se ha podido terminar</AlertTitle>
          <AlertDescription>
            <p>{problem}</p>
          </AlertDescription>
        </Alert>
      ) : null}

      {loaded && settings ? (
        <Tabs defaultValue="reports">
          <TabsList>
            <TabsTrigger value="reports">Informes</TabsTrigger>
            <TabsTrigger value="statements">Extractos</TabsTrigger>
            <TabsTrigger value="settings">Ajustes</TabsTrigger>
          </TabsList>
          {(
            [
              ["reports", ReportsTab],
              ["statements", StatementsTab],
              ["settings", SettingsTab],
            ] as const
          ).map(([value, Tab]) => (
            // Kept in the page when hidden, so what was chosen in it is not lost.
            <TabsContent key={value} value={value} keepMounted>
              <Tab
                api={api}
                {...loaded}
                settings={settings}
                onSettings={onSettings}
                busy={busy}
                run={run}
                save={save}
              />
            </TabsContent>
          ))}
        </Tabs>
      ) : null}
    </div>
  );
}
