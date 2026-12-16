// The text of a screen string with its arguments in place: `{n}` takes argument n and `{n|one|other}` the form that
// agrees with it, by the plural rules of the table's language. The screens' tables are the JSON of ./i18n, so the
// language is the table's identity: the pt-BR one, or English for any other.
import { format } from '../../../../core/i18n/src/plural.ts';
import barPtBR from './i18n/pt-BR.json';

/** The language whose plural rules a screen table follows. */
export function tableLanguage(strings: object): string {
  return strings === barPtBR ? 'pt-BR' : 'en';
}

/** `strings[key]` with `{n}` and `{n|one|other}` filled from `args`. */
export function fill<K extends string>(strings: Readonly<Record<K, string>>, key: K, ...args: (string | number)[]): string {
  return format(strings[key], args, tableLanguage(strings));
}
