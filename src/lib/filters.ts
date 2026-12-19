import { euros } from "./format";
import { KINDS, type Kind, type Move } from "./statement";

/**
 * The boxes ticked in a list: all of them or none, except for some. A value that
 * was not there before follows the rest: with «none except Panadería», the next
 * period still shows only Panadería.
 */
export interface Choice {
  all: boolean;
  except: ReadonlySet<string>;
}

export const ALL: Choice = { all: true, except: new Set() };
export const NONE: Choice = { all: false, except: new Set() };

export const isChosen = ({ all, except }: Choice, value: string): boolean =>
  all !== except.has(value);

export function choose(choice: Choice, values: string[], chosen: boolean): Choice {
  const except = new Set(choice.except);
  for (const value of values) {
    if (chosen === choice.all) except.delete(value);
    else except.add(value);
  }
  return { ...choice, except };
}

export interface Filters {
  kinds: Choice;
  categories: Choice;
  payees: Choice;
  text: string;
  /** Without their sign, so 50 finds both a payment and an income. */
  min?: number;
  max?: number;
}

export const NO_FILTERS: Filters = { kinds: ALL, categories: ALL, payees: ALL, text: "" };

export const NO_CATEGORY = "Sin categoría";
export const NO_SUBCATEGORY = "Sin subcategoría";
export const NO_PAYEE = "Sin beneficiario";

/** A movement shared out among several categories has all of them. */
export const categoriesOf = ({ categories }: Move): string[] =>
  categories.length > 0 ? categories : [NO_CATEGORY];
export const payeeOf = ({ payee }: Move): string => payee || NO_PAYEE;

/** The top category and the rest of its path: «Alimentación» and «Supermercado». */
export function splitCategory(path: string): [string, string] {
  const [root, ...rest] = path.split(" / ");
  return [root, rest.join(" / ")];
}

/** Looks the same with or without accents and capitals. */
const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

export function matches(move: Move, filters: Filters): boolean {
  const amount = Math.abs(move.amount);
  return (
    isChosen(filters.kinds, move.kind) &&
    isChosen(filters.payees, payeeOf(move)) &&
    categoriesOf(move).some((path) => isChosen(filters.categories, path)) &&
    amount >= (filters.min ?? 0) &&
    amount <= (filters.max ?? Number.POSITIVE_INFINITY) &&
    plain([move.payee, move.concept, move.detail, move.note, move.asset].join(" ")).includes(
      plain(filters.text.trim()),
    )
  );
}

/** How many movements there are of each value, in alphabetical order. */
export function countBy(moves: Move[], values: (move: Move) => string[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const move of moves) {
    for (const value of new Set(values(move))) counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts].sort(([a], [b]) => a.localeCompare(b, "es"));
}

const MOST_NAMES = 6;

const listed = (names: string[]) =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} y ${names.at(-1)}`;

/** «Tipos: Pagos y Compras.» or «Tipos: sin Dividendos.», whichever is shorter. */
function describeChoice(label: string, choice: Choice, names: Map<string, string>): string[] {
  const chosen = new Set<string>();
  const left = new Set<string>();
  for (const [value, name] of names) (isChosen(choice, value) ? chosen : left).add(name);
  if (left.size === 0) return [];
  const [list, without] = chosen.size <= left.size ? [chosen, ""] : [left, "sin "];
  if (list.size === 0) return [`${label}: nada.`];
  if (list.size > MOST_NAMES) return [`${label}: ${chosen.size} de ${names.size}.`];
  return [`${label}: ${without}${listed([...list])}.`];
}

/** The name of each category, or of its top one when all that hangs from it is the same. */
function categoryNames(moves: Move[], choice: Choice): Map<string, string> {
  const paths = countBy(moves, categoriesOf).map(([path]) => path);
  return new Map(
    paths.map((path) => {
      const [root] = splitCategory(path);
      const same = paths
        .filter((other) => splitCategory(other)[0] === root)
        .every((other) => isChosen(choice, other) === isChosen(choice, path));
      return [path, same ? root : path];
    }),
  );
}

/** What is shown and why, so the paper explains itself. */
export function describeShown(moves: Move[], shown: Move[], filters: Filters): string {
  if (moves.length === 0) return "No hay ningún movimiento en estas fechas.";
  const { kinds, categories, payees, text, min, max } = filters;
  const same = (values: [string, number][]) => new Map(values.map(([value]) => [value, value]));
  const reasons = [
    ...describeChoice(
      "Tipos",
      kinds,
      new Map(countBy(moves, ({ kind }) => [kind]).map(([kind]) => [kind, KINDS[kind as Kind]])),
    ),
    ...describeChoice("Categorías", categories, categoryNames(moves, categories)),
    ...describeChoice("Beneficiarios", payees, same(countBy(moves, (move) => [payeeOf(move)]))),
    ...(text.trim() ? [`Con el texto «${text.trim()}».`] : []),
    ...(min == null ? [] : [`Desde ${euros(min)}.`]),
    ...(max == null ? [] : [`Hasta ${euros(max)}.`]),
  ];
  const count =
    shown.length < moves.length
      ? `Se muestran ${shown.length} de ${moves.length} movimientos.`
      : moves.length === 1
        ? "Hay un movimiento."
        : `Están los ${moves.length} movimientos.`;
  return [count, ...reasons].join(" ");
}
