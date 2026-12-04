import { afterSeparator, hasLineBreak, hasWordAt, isBlank, isDigit, isSpace, skipWhile, slugify, stripEnd } from './util';

describe('scanning helpers', () => {
  it('tells blanks, whitespace and digits apart, the end of the text included', () => {
    expect([' ', '\t', '\n', ' ', 'x', undefined].map(isBlank)).toEqual([true, true, false, false, false, false]);
    expect([' ', '\t', '\n', ' ', 'x', undefined].map(isSpace)).toEqual([true, true, true, true, false, false]);
    expect(['0', '9', '/', ':', '١', undefined].map(isDigit)).toEqual([true, true, false, false, false, false]);
  });

  it('skips a run of characters and stops at the end of the text', () => {
    expect(skipWhile('  \tx ', 0, isBlank)).toBe(3);
    expect(skipWhile('  \tx ', 3, isBlank)).toBe(3);
    expect(skipWhile('123', 1, isDigit)).toBe(3);
    expect(skipWhile('123', 7, isDigit)).toBe(7);
  });

  it('strips only the trailing run of the given characters', () => {
    expect(stripEnd('a.:b.:.', '.:')).toBe('a.:b');
    expect(stripEnd('...', '.')).toBe('');
    expect(stripEnd('', '.')).toBe('');
    expect(stripEnd(' a \t\r', ' \t\r')).toBe(' a');
  });

  it('finds the line terminators that `.` does not match', () => {
    expect(['a\nb', 'a\rb', 'a b', 'a b', 'a\tb', ''].map(hasLineBreak)).toEqual([true, true, true, true, false, false]);
  });

  it('matches a word at an index in any letter case', () => {
    expect(hasWordAt('x Min', 2, 'min')).toBe(true);
    expect(hasWordAt('x Min', 1, 'min')).toBe(false);
    expect(hasWordAt('mi', 0, 'min')).toBe(false);
  });

  it('reads the text after a separator and the spaces or tabs before it', () => {
    expect(afterSeparator(' \t— text ', '—-')).toBe(' text ');
    expect(afterSeparator('-', '—-')).toBe('');
    expect(afterSeparator('  ', '—-')).toBeNull();
    expect(afterSeparator('', '—-')).toBeNull();
    expect(afterSeparator(' : text', '—-')).toBeNull();
    expect(afterSeparator(' — text', '—-')).toBeNull();
    expect(afterSeparator('— a b', '—-')).toBeNull();
  });

  it('makes a slug with no hyphen at either end', () => {
    expect(slugify('  Olá, Mundo!  ')).toBe('ola-mundo');
    expect(slugify('--a--b--')).toBe('a-b');
    expect(slugify('abc')).toBe('abc');
    expect(slugify('---')).toBe('');
    expect(slugify('')).toBe('');
    expect(slugify('-'.repeat(50_000) + 'a')).toBe('a');
  });
});
