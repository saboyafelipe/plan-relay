// Small helpers shared across the reader, and through its index by the panel and the host (the one package both
// may import). No imports.

/** The text of a caught error: its message, or the value itself as text. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A plain object (not `null`, not an array): the shape of a JSON object. */
export function isRecord(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

// Scanning helpers. The parsers read text an agent or a person wrote, so they walk it once with these instead of
// matching a regular expression whose repetitions overlap (which backtracks polynomially on long runs).

/** A space or a tab. */
export function isBlank(ch: string | undefined): boolean {
  return ch === ' ' || ch === '\t';
}

/** Any whitespace character, as `\s` reads it. */
export function isSpace(ch: string | undefined): boolean {
  return ch !== undefined && /\s/.test(ch);
}

/** An ASCII digit, as `\d` reads it. */
export function isDigit(ch: string | undefined): boolean {
  return ch !== undefined && ch >= '0' && ch <= '9';
}

/** The first index at or after `from` whose character fails `test` (the length of the text when all pass). */
export function skipWhile(text: string, from: number, test: (ch: string | undefined) => boolean): number {
  let at = from;
  while (at < text.length && test(text[at])) at++;
  return at;
}

/** The text without the trailing run of the characters in `chars`. */
export function stripEnd(text: string, chars: string): string {
  let end = text.length;
  while (end > 0 && chars.includes(text[end - 1]!)) end--;
  return text.slice(0, end);
}

/** Whether the text holds a line terminator, the characters `.` does not match. */
export function hasLineBreak(text: string): boolean {
  return /[\n\r\u2028\u2029]/.test(text);
}

/** Whether `word` (given in lower case) is at `at`, in any letter case. */
export function hasWordAt(text: string, at: number, word: string): boolean {
  return text.slice(at, at + word.length).toLowerCase() === word;
}

/**
 * The text after `[ \t]*<separator>` at the start of `tail`, where the separator is one character of `separators`.
 * Null when the tail does not start that way, or when what follows the separator holds a line break.
 */
export function afterSeparator(tail: string, separators: string): string | null {
  const at = skipWhile(tail, 0, isBlank);
  const separator = tail[at];
  if (separator === undefined || !separators.includes(separator)) return null;
  const rest = tail.slice(at + 1);
  return hasLineBreak(rest) ? null : rest;
}

/** Free text as a lowercase ASCII slug: accents dropped, every other run of characters as one hyphen, none at the ends. */
export function slugify(input: string): string {
  const dashed = input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');
  // Each run became a single hyphen, so each end holds one at most.
  return dashed.slice(dashed.startsWith('-') ? 1 : 0, dashed.endsWith('-') ? -1 : undefined);
}
