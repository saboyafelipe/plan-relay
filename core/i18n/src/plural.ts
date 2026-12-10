// core/i18n plural: the formatter of a string, without the tables, so a screen that brings its own table can use it
// without bundling these. A text holds `{n}` for argument n and `{n|one|other}` for the form of a word that agrees with
// argument n: `{0} {0|task|tasks} run`. The language's plural rules (Intl.PluralRules) choose the form: the first
// for the `one` category, the second for any other.

const RULES = new Map<string, Intl.PluralRules>();

function rulesFor(language: string): Intl.PluralRules {
  let rules = RULES.get(language);
  if (rules === undefined) {
    try {
      rules = new Intl.PluralRules(language);
    } catch {
      // A tag Intl does not take (the x-test language): English rules.
      rules = new Intl.PluralRules('en');
    }
    RULES.set(language, rules);
  }
  return rules;
}

/** The form of `one`/`other` that agrees with `count` in `language`; a count that is not a number takes `other`. */
export function pluralForm(count: string | number, one: string, other: string, language: string): string {
  // Intl gives `other` for NaN, so a text that is not a number needs no case of its own.
  return rulesFor(language).select(Number(count)) === 'one' ? one : other;
}

/**
 * The text with `{n}` replaced by argument n and `{n|one|other}` by the form that agrees with argument n; a marker
 * whose argument is missing stays as it is.
 */
export function format(text: string, args: readonly (string | number)[], language = 'en'): string {
  return text.replace(/\{(\d+)(\|[^{}|]*\|[^{}|]*)?\}/g, (marker, n: string, forms?: string) => {
    const arg = args[Number(n)];
    if (arg === undefined) return marker;
    if (forms === undefined) return String(arg);
    // `forms` is «|one|other»: the second bar splits the two.
    const bar = forms.indexOf('|', 1);
    return pluralForm(arg, forms.slice(1, bar), forms.slice(bar + 1), language);
  });
}
