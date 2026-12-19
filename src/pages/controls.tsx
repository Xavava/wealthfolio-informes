import { useId, useState, type ReactNode } from "react";
import {
  Button,
  Checkbox,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@wealthfolio/ui";

export function Field({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      {children(id)}
    </div>
  );
}

/** A list where one is chosen. */
export function Picker<T extends string>({
  id,
  label,
  value,
  options,
  onChange,
}: {
  id?: string;
  /** For screen readers, when there is no text beside it. */
  label?: string;
  value: T;
  options: Record<T, string>;
  onChange: (value: T) => void;
}) {
  return (
    <Select items={options} value={value} onValueChange={(next) => onChange(next as T)}>
      <SelectTrigger id={id} aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {(Object.keys(options) as T[]).map((option) => (
          <SelectItem key={option} value={option}>
            {options[option]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function YearPicker({
  years,
  value,
  onChange,
  ...rest
}: {
  id?: string;
  label?: string;
  years: number[];
  value: number;
  onChange: (year: number) => void;
}) {
  // The letter keeps the order: an object puts the keys that look like numbers first.
  const options = Object.fromEntries(years.map((year) => [`y${year}`, String(year)]));
  return (
    <Picker
      {...rest}
      value={`y${value}`}
      options={options}
      onChange={(next) => onChange(Number(next.slice(1)))}
    />
  );
}

export interface Tick {
  value: string;
  label: string;
  count?: number;
  /** Hangs from the one above, like a subcategory. */
  nested?: boolean;
  /** What it ticks, when it stands for several. */
  values?: string[];
}

const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

/** Enough boxes to need a search. */
const MANY = 20;

/** A list of boxes to tick, with a search when it is long. */
export function TickList({
  title,
  ticks,
  isTicked,
  onTick,
  onAll,
}: {
  title: string;
  ticks: Tick[];
  isTicked: (value: string) => boolean;
  onTick: (values: string[], ticked: boolean) => void;
  onAll?: (ticked: boolean) => void;
}) {
  const id = useId();
  const [search, setSearch] = useState("");
  const wanted = plain(search.trim());
  const shown = ticks.filter(({ label }) => plain(label).includes(wanted));
  return (
    <fieldset className="min-w-0 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <legend className="text-sm font-medium">{title}</legend>
        {onAll ? (
          <div className="flex shrink-0 gap-1">
            <Button variant="ghost" size="sm" onClick={() => onAll(true)}>
              Todos
            </Button>
            <Button variant="ghost" size="sm" onClick={() => onAll(false)}>
              Ninguno
            </Button>
          </div>
        ) : null}
      </div>
      {ticks.length > MANY ? (
        <Input
          value={search}
          placeholder="Buscar en la lista"
          aria-label={`Buscar en ${title}`}
          onChange={(event) => setSearch(event.target.value)}
        />
      ) : null}
      <div className="max-h-64 space-y-2 overflow-y-auto rounded-md border p-3">
        {shown.length === 0 ? (
          <p className="text-muted-foreground text-sm">No hay ninguno.</p>
        ) : (
          shown.map(({ value, label, count, nested, values = [value] }, index) => {
            const ticked = values.filter(isTicked).length;
            return (
              <div key={value} className={`flex items-center gap-2 ${nested ? "ps-6" : ""}`}>
                <Checkbox
                  id={`${id}-${index}`}
                  checked={ticked === values.length}
                  indeterminate={ticked > 0 && ticked < values.length}
                  onCheckedChange={(checked) => onTick(values, checked === true)}
                />
                <label
                  htmlFor={`${id}-${index}`}
                  className="flex min-w-0 flex-1 items-center justify-between gap-2 text-sm"
                >
                  <span className="truncate" title={label}>
                    {label}
                  </span>
                  {count == null ? null : (
                    <span className="text-muted-foreground shrink-0 text-xs">{count}</span>
                  )}
                </label>
              </div>
            );
          })
        )}
      </div>
    </fieldset>
  );
}
