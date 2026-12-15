// describe, it and expect come from the vitest globals (the root vitest.config.mts turns them on for every workspace).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ptBR from '../pt-BR.json';
import xTest from '../x-test.json';
import en from '../en.json';
import { createStrings, format, FALLBACK_LANGUAGE, availableLanguage, stringsFor } from './index';

const ARGUMENT = /\{\d+\}/g;
// The areas tools/script-strings.sh embeds in the sh scripts, whose awk msg() only knows {n}.
const SCRIPT_AREAS = ['status', 'task', 'map', 'selftest', 'copy', 'profile', 'check', 'boundary', 'idea', 'summary'];

describe('core/i18n', () => {
  it('the two tables are flat, made of text, and have the same keys', () => {
    for (const table of [ptBR, xTest]) {
      for (const value of Object.values(table)) expect(typeof value).toBe('string');
    }
    expect(Object.keys(xTest).sort()).toEqual(Object.keys(ptBR).sort());
  });

  it('no key repeats in the file (the repeated one would silently erase the first)', () => {
    for (const file of ['pt-BR.json', 'x-test.json']) {
      const keys = [...readFileSync(join(import.meta.dirname, '..', file), 'utf8').matchAll(/^\s*"([^"]+)":/gm)].map((m) => m[1]);
      expect(
        keys.filter((c, i) => keys.indexOf(c) !== i),
        file,
      ).toEqual([]);
    }
  });

  it('the keys are ASCII, by area with a dot', () => {
    for (const key of Object.keys(ptBR)) expect(key).toMatch(/^[a-z]+\.[A-Za-z-]+$/);
  });

  it('the test language is x-test:<key> followed by the arguments of the pt-BR text', () => {
    for (const [key, text] of Object.entries(ptBR)) {
      const args = text.match(ARGUMENT) ?? [];
      expect(xTest[key as keyof typeof xTest]).toBe([`x-test:${key}`, ...args].join(' '));
    }
  });

  it('format replaces {n} with argument n and leaves what is missing', () => {
    expect(format('há {0} h {1} min', [2, '5'])).toBe('há 2 h 5 min');
    expect(format('{0} e {1}', ['a'])).toBe('a e {1}');
  });

  it('{n|one|other} takes the form that agrees with argument n, by the plural rules of the language', () => {
    const text = '{0} {0|tarefa rodada|tarefas rodadas}';
    expect([0, 1, 2].map((n) => format(text, [n], 'pt-BR'))).toEqual(['0 tarefa rodada', '1 tarefa rodada', '2 tarefas rodadas']);
    const en = '{0} {0|task|tasks} run';
    expect([0, 1, 2].map((n) => format(en, [n], 'en'))).toEqual(['0 tasks run', '1 task run', '2 tasks run']);
    expect(format(en, ['1'], 'en')).toBe('1 task run');
    expect(format(en, ['many'], 'en')).toBe('many tasks run');
    expect(format('{1|a|b}', [1])).toBe('{1|a|b}');
    expect(format('{0} {0|item|items}', [1], 'x-test')).toBe('1 item');
  });

  it('t chooses the plural form in the language of its table', () => {
    expect([0, 1, 2].map((n) => stringsFor('pt-BR').t('run.ran', n))).toEqual(['0 task rodada', '1 task rodada', '2 tasks rodadas']);
    expect([0, 1, 2].map((n) => stringsFor('en').t('run.ran', n))).toEqual(['0 tasks run', '1 task run', '2 tasks run']);
  });

  it('no string writes a plural in parentheses: a count takes {n|one|other}', () => {
    for (const table of [ptBR, en]) {
      expect(Object.entries(table).filter(([, text]) => /\((s|es|ns|ões)\)/.test(text))).toEqual([]);
    }
  });

  it('a count that can be 1 never writes a fixed plural noun: «{n} tasks» takes {n|task|tasks}', () => {
    // Fixed plurals stay only where the text cannot hold a marker (the sh scripts' areas) or where the caller only
    // uses it for more than one (notify.many*, log.events*).
    const FIXED_PLURAL = /\{\d+\} (?:more |open )?(?:tasks|ideas|ideias|plans|planos|questions|perguntas|folders|pastas)\b/;
    const ONLY_MANY = /^(notify\.many|log\.events)/;
    for (const table of [ptBR, en]) {
      const fixed = Object.entries(table).filter(
        ([key, text]) => FIXED_PLURAL.test(text) && !SCRIPT_AREAS.includes(key.slice(0, key.indexOf('.'))) && !ONLY_MANY.test(key),
      );
      expect(fixed).toEqual([]);
    }
  });

  it('a plural marker {n|one|other} names an argument the text shows, and the scripts never get one', () => {
    for (const table of [ptBR, en]) {
      for (const [key, text] of Object.entries(table)) {
        const markers = [...text.matchAll(/\{(\d+)\|/g)].map((m) => m[1]);
        for (const n of markers) expect(text, key).toContain(`{${n}}`);
        if (SCRIPT_AREAS.includes(key.slice(0, key.indexOf('.')))) expect(markers, key).toEqual([]);
      }
    }
  });

  it('t uses the table of the language', () => {
    expect(stringsFor('pt-BR').t('duration.hMin', 2, 5)).toBe('há 2 h 5 min');
    expect(createStrings('x-test', xTest).t('duration.hMin', 2, 5)).toBe('x-test:duration.hMin 2 5');
  });

  it('the host language finds the table ignoring case and by base language; anything else falls back to English', () => {
    expect(FALLBACK_LANGUAGE).toBe('en');
    expect(availableLanguage('pt-br')).toBe('pt-BR');
    expect(availableLanguage('pt')).toBe('pt-BR');
    expect(availableLanguage('pt-PT')).toBe('pt-BR');
    expect(availableLanguage('de')).toBe('en');
    expect(availableLanguage(undefined)).toBe('en');
    expect(stringsFor('fr').language).toBe('en');
  });

  it('with the interface in German, the strings are the English ones', () => {
    expect(stringsFor('de').t('duration.hMin', 2, 5)).toBe('2 h 5 min ago');
    expect(stringsFor().t('duration.hMin', 2, 5)).toBe('2 h 5 min ago');
  });

  it('English has the same keys as pt-BR and the same {n} in each text', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(ptBR).sort());
    for (const [key, text] of Object.entries(ptBR)) {
      const ofEn = en[key as keyof typeof en];
      expect(typeof ofEn, key).toBe('string');
      expect([...(ofEn.match(ARGUMENT) ?? [])].sort(), key).toEqual([...(text.match(ARGUMENT) ?? [])].sort());
    }
  });

  it('no key repeats in en.json', () => {
    const keys = [...readFileSync(join(import.meta.dirname, '..', 'en.json'), 'utf8').matchAll(/^\s*"([^"]+)":/gm)].map((m) => m[1]);
    expect(keys.filter((c, i) => keys.indexOf(c) !== i)).toEqual([]);
  });

  it('English only repeats the pt-BR text where both languages write it the same (explicit list)', () => {
    const SAME = [
      'document.title',
      'ideas.plan',
      'filter.tier',
      'log.updated',
      'status.durationDH',
      'status.durationHMin',
      'status.durationMin',
      'notice.brand',
      'reader.exception',
      'environment.shellPosix',
      'environment.pluginOk',
      'map.taskColumn',
      'panel.progress',
      'tree.task',
      'tree.group',
      'panel.nTasks',
      'detail.tier',
      'detail.repos',
      'detail.owns',
      'detail.role',
      'duration.shortMin',
      'duration.shortH',
      'duration.shortHMin',
      'duration.shortD',
      'duration.shortDH',
      'inbox.kindHuman',
      'inbox.checklistCount',
      'run.tasks',
      'run.branch',
    ];
    const same = Object.keys(ptBR).filter((c) => en[c as keyof typeof en] === ptBR[c as keyof typeof ptBR]);
    expect(same.filter((c) => !SAME.includes(c))).toEqual([]);
  });

  it('English does not use the Portuguese angle quotes', () => {
    expect(Object.entries(en).filter(([, text]) => /[«»]/.test(text))).toEqual([]);
  });

  it('the channel. area is internal codes: in en the text is the code itself, and pt-BR gives each one a Portuguese code', () => {
    const channel = Object.entries(ptBR).filter(([key]) => key.startsWith('channel.'));
    expect(channel.length).toBeGreaterThan(0);
    for (const [key, text] of channel) {
      expect(en[key as keyof typeof en], key).toBe(key.slice('channel.'.length));
      expect(text, key).toMatch(/^[a-z]+(-[a-z]+)*$/);
    }
  });

  it('en and en-US give the en language; fr and pt stay as they were', () => {
    expect(stringsFor('en').language).toBe('en');
    expect(stringsFor('en-US').language).toBe('en');
    expect(availableLanguage('EN-gb')).toBe('en');
    expect(stringsFor('en').t('duration.hMin', 2, 5)).toBe('2 h 5 min ago');
  });

  it('the test language does not enter the runtime: only the tests build it', () => {
    expect(availableLanguage('x-test')).toBe('en');
  });
});
