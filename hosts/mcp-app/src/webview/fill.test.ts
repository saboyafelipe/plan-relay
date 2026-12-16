import { describe, expect, it } from 'vitest';
import barEn from './i18n/en.json';
import barPtBR from './i18n/pt-BR.json';
import { fill, tableLanguage } from './fill.ts';

describe('screen strings with a count', () => {
  it('the word agrees with the count, by the plural rules of the table language', () => {
    expect([0, 1, 2].map((n) => fill(barEn, 'graph.excludedNote', n))).toEqual([
      '0 cancelled/abandoned tasks omitted',
      '1 cancelled/abandoned task omitted',
      '2 cancelled/abandoned tasks omitted',
    ]);
    expect([0, 1, 2].map((n) => fill(barPtBR, 'summary.paneToReview', n))).toEqual([
      '0 decisão [autopilot] para revisar',
      '1 decisão [autopilot] para revisar',
      '2 decisões [autopilot] para revisar',
    ]);
    expect(fill(barPtBR, 'summary.decisionStats', 2, 1, 0)).toBe('2 pendentes · 1 aprovada · 0 marcada');
    expect(fill(barEn, 'summary.paneSurprise', 1, 'a {0} in the text')).toBe('1 surprise — a {0} in the text');
  });

  it('the language is the table the screen got: pt-BR for its table, English for any other', () => {
    expect(tableLanguage(barPtBR)).toBe('pt-BR');
    expect(tableLanguage(barEn)).toBe('en');
    expect(tableLanguage({ ...barPtBR })).toBe('en');
  });

  it('no screen string writes a plural in parentheses, and each plural marker names an argument the text shows', () => {
    for (const table of [barPtBR, barEn]) {
      expect(Object.entries(table).filter(([, text]) => /\((s|es|ns|ões)\)/.test(text))).toEqual([]);
      for (const [key, text] of Object.entries(table)) {
        for (const m of text.matchAll(/\{(\d+)\|/g)) expect(text, key).toContain(`{${m[1]}}`);
      }
    }
  });

  it('a count never writes a fixed plural noun: «{n} tasks» takes {n|task|tasks}', () => {
    for (const table of [barPtBR, barEn]) {
      expect(Object.entries(table).filter(([, text]) => /\{\d+\} (?:tasks|ideas|ideias|plans|planos)\b/.test(text))).toEqual([]);
    }
    expect([1, 2].map((n) => fill(barEn, 'graph.paneCount', n))).toEqual(['1 task', '2 tasks']);
  });
});
