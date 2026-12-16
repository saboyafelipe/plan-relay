// The `Owns:` globs of a task header: the validity check and the overlap rule of the contract
// (core/contract/contract.md, «Owns: globs» and «Overlap»). The reference is core/template/owns.awk; the table
// core/contract/conformance/overlap.json fixes the result of each pair. Both walk the characters and the segments
// with a table of reachable states, with no regular expression, so a glob never turns into a pattern.

/** The reason words of an invalid glob, as in the contract. */
export type GlobReason = 'absolute' | 'empty-segment' | 'dot-segment' | 'unsupported-character' | 'double-star';

/** `undefined` when the glob is valid, else the first reason, checked in the order of the contract. */
export function globCheck(glob: string): GlobReason | undefined {
  if (glob.startsWith('/')) return 'absolute';
  for (const segment of glob.split('/')) {
    if (segment === '') return 'empty-segment';
    if (segment === '.' || segment === '..') return 'dot-segment';
    if (segment === '**') continue;
    for (let k = 0; k < segment.length; k++) {
      const c = segment[k];
      if (c === '[' || c === ']' || c === '{' || c === '}' || c === '\\') return 'unsupported-character';
      if (c === '*' && segment[k + 1] === '*') return 'double-star';
    }
  }
  return undefined;
}

/** The list when it has at least one item and every item is a valid glob; `[]` otherwise (the task has no `Owns:`). */
export function validOwns(list: readonly string[]): string[] {
  const items = list.filter((g) => g !== '');
  return items.length > 0 && items.every((g) => globCheck(g) === undefined) ? items : [];
}

/** True when some single segment matches both segment patterns (neither is `**`). */
function segmentsMeet(a: string, b: string): boolean {
  const reached = new Set<number>();
  const key = (i: number, j: number) => i * (b.length + 1) + j;
  reached.add(key(0, 0));
  for (let i = 0; i <= a.length; i++) {
    for (let j = 0; j <= b.length; j++) {
      if (!reached.has(key(i, j))) continue;
      const ca = i < a.length ? a.charAt(i) : '';
      const cb = j < b.length ? b.charAt(j) : '';
      if (ca === '*') reached.add(key(i + 1, j));
      if (cb === '*') reached.add(key(i, j + 1));
      if (ca === '' || cb === '') continue;
      if (ca === '*' && cb === '*') continue;
      if (ca !== '*' && ca !== '?' && cb !== '*' && cb !== '?' && ca.toLowerCase() !== cb.toLowerCase()) continue;
      reached.add(key(ca === '*' ? i : i + 1, cb === '*' ? j : j + 1));
    }
  }
  return reached.has(key(a.length, b.length));
}

/** True when some path matches both globs. Both must be valid. */
export function globsOverlap(g: string, h: string): boolean {
  const A = g.split('/');
  const B = h.split('/');
  const reached = new Set<number>();
  const key = (i: number, j: number) => i * (B.length + 1) + j;
  reached.add(key(0, 0));
  for (let i = 0; i <= A.length; i++) {
    for (let j = 0; j <= B.length; j++) {
      if (!reached.has(key(i, j))) continue;
      const sa = i < A.length ? (A[i] ?? '') : '';
      const sb = j < B.length ? (B[j] ?? '') : '';
      if (sa === '**') reached.add(key(i + 1, j));
      if (sb === '**') reached.add(key(i, j + 1));
      if (sa === '' || sb === '') continue;
      if (sa === '**' && sb === '**') continue;
      if (sa === '**') {
        reached.add(key(i, j + 1));
        continue;
      }
      if (sb === '**') {
        reached.add(key(i + 1, j));
        continue;
      }
      if (segmentsMeet(sa, sb)) reached.add(key(i + 1, j + 1));
    }
  }
  return reached.has(key(A.length, B.length));
}

/** The first overlapping pair of two lists of valid globs (the first list in order, and for each the second), or `undefined`. */
export function listsOverlap(left: readonly string[], right: readonly string[]): [string, string] | undefined {
  for (const g of left) {
    for (const h of right) if (g !== '' && h !== '' && globsOverlap(g, h)) return [g, h];
  }
  return undefined;
}

/**
 * Whether two `Owns:` lists, as written (comma-separated), overlap: `invalid` when the left list is invalid as a
 * whole, as in overlap.json.
 */
export function ownsOverlap(left: string, right: string): 'yes' | 'no' | 'invalid' {
  const split = (v: string) => v.replace(/[ \t]/g, '').split(',');
  const l = split(left);
  if (l.some((g) => g !== '' && globCheck(g) !== undefined)) return 'invalid';
  return listsOverlap(l, split(right)) ? 'yes' : 'no';
}
