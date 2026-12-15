// The glob rules of owns.ts: the table of the contract (the same 64 pairs the shell checks through status.sh)
// in both directions, and the validity reasons.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { globCheck, globsOverlap, listsOverlap, ownsOverlap, validOwns } from './owns';

const TABLE = resolve(import.meta.dirname, '..', '..', 'contract', 'conformance', 'overlap.json');
const { pairs } = JSON.parse(readFileSync(TABLE, 'utf8')) as {
  pairs: { left: string; right: string; overlap: 'yes' | 'no' | 'invalid' }[];
};

describe('owns overlap (core/contract/conformance/overlap.json)', () => {
  it('holds the sixty-four pairs', () => {
    expect(pairs).toHaveLength(64);
  });

  it.each(pairs.map((p) => [`${p.left} | ${p.right}`, p] as const))('%s', (_name, p) => {
    expect(ownsOverlap(p.left, p.right)).toBe(p.overlap);
    // Symmetric: for yes and no the swapped pair gives the same; an invalid right list is not in the table.
    if (p.overlap !== 'invalid') expect(ownsOverlap(p.right, p.left)).toBe(p.overlap);
  });
});

describe('globCheck', () => {
  it.each([
    ['/a', 'absolute'],
    ['a//b', 'empty-segment'],
    ['a/', 'empty-segment'],
    ['a/./b', 'dot-segment'],
    ['../a', 'dot-segment'],
    ['a/[x]', 'unsupported-character'],
    ['a\\b', 'unsupported-character'],
    ['a**.ts', 'double-star'],
    ['**.ts', 'double-star'],
    ['***', 'double-star'],
    ['/a//b', 'absolute'],
  ] as const)('%s is %s', (glob, reason) => {
    expect(globCheck(glob)).toBe(reason);
  });

  it('accepts a valid glob', () => {
    expect(globCheck('core/**/*.test.ts')).toBeUndefined();
    expect(globCheck('README.md')).toBeUndefined();
  });
});

describe('lists', () => {
  it('validOwns is empty for no item and for one invalid glob', () => {
    expect(validOwns([])).toStrictEqual([]);
    expect(validOwns(['a/**', '[x]'])).toStrictEqual([]);
    expect(validOwns(['a/**', 'b'])).toStrictEqual(['a/**', 'b']);
  });

  it('listsOverlap gives the first pair, the first list in order', () => {
    expect(listsOverlap(['x/*', 'a/**'], ['a/b', 'x/y'])).toStrictEqual(['x/*', 'x/y']);
    expect(listsOverlap(['a'], ['b'])).toBeUndefined();
  });

  it('globsOverlap letter case is ignored and ** matches zero segments', () => {
    expect(globsOverlap('Core/*.TS', 'core/a.ts')).toBe(true);
    expect(globsOverlap('core/reader/**', 'core/reader')).toBe(true);
  });
});
