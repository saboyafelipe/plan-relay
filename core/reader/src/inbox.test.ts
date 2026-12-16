import type { Files } from './files';
import { parseDecisionDetails, parseHumanDetails, parseOwnerTask, readPlanInboxFromFiles } from './inbox';
import { readStatus } from './status';

function inMemory(tree: Record<string, string | null>): Files {
  return {
    join: (...parts) => parts.join('/'),
    async list(folder) {
      const children = new Map<string, boolean>();
      let exists = false;
      for (const [path, content] of Object.entries(tree)) {
        if (path === folder) exists = true;
        if (!path.startsWith(folder + '/')) continue;
        exists = true;
        const rest = path.slice(folder.length + 1).split('/');
        children.set(rest[0] ?? '', rest.length > 1 || content === null);
      }
      return exists ? [...children].map(([name, directory]) => ({ name, directory })) : undefined;
    },
    async read(file) {
      const v = tree[file];
      return typeof v === 'string' ? v : undefined;
    },
  };
}

describe('parseDecisionDetails', () => {
  it('extracts structured options, cost, consequence and recommendation from ## Log in prepare mode (pt-BR)', () => {
    const md = `Status: in-progress
Type: decision
Track: arch
Tier: senior

# F1-02 - Escolher estratégia de transporte

## Objetivo

Definir como a webview recebe atualizações.

## Passos

1. Levantar alternativas.
2. Registrar opções para o dono.

## Log

### 2026-12-03 — sessão 1 (piloto)
- Feito: Opções levantadas para decisão do dono.
- Opções:
  - **A (recomendada).** Polling leve com revisão — simples e compatível com sandbox. Custo: baixo. Consequência: latência máxima de 500 ms.
  - **B.** WebSocket local dedicado — push instantâneo. Custo: alto. Consequência: bloqueado em sandbox restrito.
- Recomendação: A
- Next step: Waiting on owner: escolher entre A (polling leve) e B (WebSocket).
`;

    const details = parseDecisionDetails(md);
    expect(details.source).toBe('log');
    expect(details.prepared).toBe(true);
    expect(details.allowCustom).toBe(true);
    expect(details.recommendation).toBe('A');
    expect(details.waitingOnOwner).toBe('escolher entre A (polling leve) e B (WebSocket).');
    expect(details.options).toHaveLength(2);
    expect(details.options[0]).toEqual({
      id: 'a',
      label: 'A',
      description: 'Polling leve com revisão — simples e compatível com sandbox.',
      cost: 'baixo',
      consequence: 'latência máxima de 500 ms',
      recommended: true,
    });
    expect(details.options[1]).toEqual({
      id: 'b',
      label: 'B',
      description: 'WebSocket local dedicado — push instantâneo.',
      cost: 'alto',
      consequence: 'bloqueado em sandbox restrito',
      recommended: false,
    });
  });

  it('extracts inline semicolon-separated options and English log options', () => {
    const inlinePt = `Status: in-progress
Type: decision

# F2-01 - Canal de relato

## Log

### 2026-12-03 — sessão 1 (piloto)
- Opções R16: (a) e-mail dedicado (recomendada) — usa alias público; (b) relato privado — sem e-mail exposto; (c) e-mail pessoal — expõe contato
- Next step: Waiting on owner: escolher entre (a), (b) ou (c)
`;
    const ptDetails = parseDecisionDetails(inlinePt);
    expect(ptDetails.source).toBe('log');
    expect(ptDetails.options.map((o) => [o.id, o.recommended])).toEqual([
      ['a', true],
      ['b', false],
      ['c', false],
    ]);

    const enMd = `Status: in-progress
Type: decision

# F2-02 - Storage backend

## Log

### 2026-12-03 — session 1 (autopilot)
- Options:
  - **Option 1 (recommended):** Store in JSON file — zero dependencies. Cost: low. Consequence: single-writer lock needed.
  - **Option 2:** SQLite database — fast queries. Cost: medium. Consequence: native binary dependency.
- Recommendation: Option 1
- Next step: Waiting on owner: choose between Option 1 and Option 2
`;
    const enDetails = parseDecisionDetails(enMd);
    expect(enDetails.source).toBe('log');
    expect(enDetails.recommendation).toBe('Option 1');
    expect(enDetails.options).toHaveLength(2);
    expect(enDetails.options[0]).toMatchObject({
      id: 'option-1',
      recommended: true,
      cost: 'low',
      consequence: 'single-writer lock needed',
    });
  });

  it('falls back to body options section and next-step options, ignoring plain execution steps', () => {
    const withBodyOptions = `Status: ready
Type: decision

# F1-04.1 - Verbo do painel

## As opções (levantadas na F1-04)

- **A (recomendada).** Desistir e reabrir: mantém paridade.
- **B.** Cancelar e reabrir: diverge do protocolo.

## Passos

1. Levar escolhas ao dono.
2. Registrar resposta em spec/decisions.md.
`;
    const bodyDetails = parseDecisionDetails(withBodyOptions);
    expect(bodyDetails.source).toBe('body');
    expect(bodyDetails.prepared).toBe(true);
    expect(bodyDetails.options.map((o) => o.id)).toEqual(['a', 'b']);
    expect(bodyDetails.options[0]?.recommended).toBe(true);

    const withNextStepOnly = `Status: in-progress
Type: decision

# F5-03 - Forma do pacote

## Passos

1. Avaliar nomes do pacote.

## Log

### 2026-12-03 — sessão 1 (piloto)
- Next step: Waiting on owner: escolher entre (a) pacote único multilíngue (recomendada), (b) dois pacotes separados
`;
    const nextDetails = parseDecisionDetails(withNextStepOnly);
    expect(nextDetails.source).toBe('next-step');
    expect(nextDetails.options.map((o) => [o.id, o.recommended])).toEqual([
      ['a', true],
      ['b', false],
    ]);

    const minimal =
      'Status: ready\r\nType: decision\r\n\r\n# F1-03 - Decidir depois\r\n\r\n## Passos\r\n\r\n1. Ler spec.\r\n2. Perguntar.\r\n';
    const minDetails = parseDecisionDetails(minimal);
    expect(minDetails.source).toBe('none');
    expect(minDetails.prepared).toBe(false);
    expect(minDetails.allowCustom).toBe(true);
    expect(minDetails.options).toEqual([]);
  });

  it('handles multiline/unclosed HTML comments, option syntax variants, duplicate IDs, and separate recommendation lines', () => {
    const rich = `Status: in-progress
Type: decision

## Goal

<!-- hidden start
hidden end -->
First paragraph
continued here.

Second paragraph.

## Options

Empty section without list items.

## Log

### 2026-12-02 — session 1
- Options:
  - Old option

### 2026-12-03 — session 2
- Options:
  - **---.** Punctuation label — fallback id. Cost: .

  - Option A: recomendada — fast path. Cost: free. Reason: simplest. Consequences: none extra
  - Op\u00e7\u00e3o B — manual fallback. Cost: low.
  - C. letter choice
  - Hybrid: split colon
  - Plain standalone choice
  - **A.** Duplicate base id
  - **A.** Second collision
  -    
Unrelated log note ending options list
- Recommendation: Option B
- Next step: Waiting on owner:   
<!-- unclosed comment at EOF`;

    const details = parseDecisionDetails(rich);
    expect(details.source).toBe('log');
    expect(details.prompt).toBe('First paragraph continued here.');
    expect(details.waitingOnOwner).toBeNull();
    expect(details.options.map((o) => o.id)).toEqual([
      'option-1',
      'option-a',
      'opcao-b',
      'c',
      'hybrid',
      'plain-standalone-choice',
      'a',
      'a-2',
    ]);
    expect(details.options[0]?.cost).toBeNull();
    expect(details.options[1]?.recommended).toBe(true);
    expect(details.options[1]?.consequence).toBe('simplest');
    expect(details.options[2]?.cost).toBe('low');

    // Separate recommendation marks matching option when no inline marker exists.
    const sepRec = `Status: in-progress
Type: decision

# F9-02 - Pick cache

## Log

### 2026-12-03 — session 1
- Options:
  - A. In-memory
  - B. Disk cache
- Recommendation: B
- Next step: Waiting on owner: single narrative without semicolon or parens
`;
    const sepDetails = parseDecisionDetails(sepRec);
    expect(sepDetails.source).toBe('log');
    expect(sepDetails.options[0]?.recommended).toBe(false);
    expect(sepDetails.options[1]?.recommended).toBe(true);

    // Recommendation that matches no option is still preserved.
    const unmatchedRec = `Status: ready
Type: decision

# F9-03 - No matching recommendation

## Options
- **X.** Cost: low. Consequence: fast.
- Plain option two

- Recommendation: Custom hybrid
- Next step: Complete design doc
`;
    const unmatched = parseDecisionDetails(unmatchedRec);
    expect(unmatched.source).toBe('body');
    expect(unmatched.recommendation).toBe('Custom hybrid');
    expect(unmatched.options.every((o) => !o.recommended)).toBe(true);
    expect(unmatched.options[0]).toMatchObject({ cost: 'low', consequence: 'fast' });

    // Body options without recommendation, and empty inline option in log.
    const inlineSingle = `Status: ready
Type: decision

## Log
- Options: single inline option
`;
    const singleDetails = parseDecisionDetails(inlineSingle);
    expect(singleDetails.source).toBe('log');
    expect(singleDetails.options).toHaveLength(1);
    expect(singleDetails.recommendation).toBeNull();

    expect(parseDecisionDetails('').prompt).toBeNull();
  });
});

describe('parseHumanDetails', () => {
  it('extracts goal, steps and ## Done when checklist items with exact 1-based lines', () => {
    const md = `Status: ready
Type: human
Track: release

# F4-05 - Checklist de publicação

## Objetivo

Configurar as credenciais e conferir o painel ao vivo antes da primeira release.

## Passos

1. Gerar token no painel do registro.
2. Configurar segredo no repositório.
3. Confirmar fluxo visual no aplicativo.

## Done when

- [x] Token criado e guardado com segurança.
- [ ] Segredo configurado no CI.
  - [ ] Validar em execução de teste.
- [ ] \`## Log\` preenchido.

## Log

<!-- comment -->
`;
    const human = parseHumanDetails(md);
    expect(human.goal).toBe('Configurar as credenciais e conferir o painel ao vivo antes da primeira release.');
    expect(human.steps).toEqual([
      'Gerar token no painel do registro.',
      'Configurar segredo no repositório.',
      'Confirmar fluxo visual no aplicativo.',
    ]);
    expect(human.checklist).toEqual([
      { index: 0, text: 'Token criado e guardado com segurança.', checked: true, line: 19, indented: false },
      { index: 1, text: 'Segredo configurado no CI.', checked: false, line: 20, indented: false },
      { index: 2, text: 'Validar em execução de teste.', checked: false, line: 21, indented: true },
      { index: 3, text: '`## Log` preenchido.', checked: false, line: 22, indented: false },
    ]);
    expect(human.checkedCount).toBe(1);
    expect(human.totalCount).toBe(4);
    expect(human.remainingCount).toBe(3);
    expect(human.readyToClose).toBe(false);
  });

  it('supports English runbooks and marks readyToClose when all top-level boxes are checked', () => {
    const md = `Status: in-progress
Type: human

# F2-09 - Verify manual login

## Goal

Confirm sign-in flow in desktop app.

## Runbook

- Open Preferences -> Accounts.
- Complete login in browser window.

## Done when

- [x] Account connected.
- [X] Verified status check passes.

## Log

- Next step: Waiting on owner: confirm account connected.
`;
    const human = parseHumanDetails(md);
    expect(human.goal).toBe('Confirm sign-in flow in desktop app.');
    expect(human.steps).toEqual(['Open Preferences -> Accounts.', 'Complete login in browser window.']);
    expect(human.checkedCount).toBe(2);
    expect(human.totalCount).toBe(2);
    expect(human.remainingCount).toBe(0);
    expect(human.readyToClose).toBe(true);
    expect(human.waitingOnOwner).toBe('confirm account connected.');

    const empty = parseHumanDetails('Status: ready\nType: human\n\n# F1-01 - Minimal\n');
    expect(empty.checklist).toEqual([]);
    expect(empty.steps).toEqual([]);
    expect(empty.readyToClose).toBe(true);
  });

  it('keeps a fenced block indented under a step with that step, and reads no step from inside the block', () => {
    const md = [
      'Status: ready',
      'Type: human',
      '',
      '# F1-07 - Domain',
      '',
      '## Steps',
      '',
      '1. Point the CNAME.',
      '2. Check the propagation with the command:',
      '',
      '   ```sh',
      '   dig +short www.example.test CNAME',
      '   - not a step',
      '   ```',
      '',
      '3. Wait for the certificate.',
      '',
    ].join('\n');
    expect(parseHumanDetails(md).steps).toEqual([
      'Point the CNAME.',
      'Check the propagation with the command:\n```sh\ndig +short www.example.test CNAME\n- not a step\n```',
      'Wait for the certificate.',
    ]);
  });

  it('closes a fence the file left open at the end of the section', () => {
    const md = 'Type: human\n\n# T\n\n## Steps\n\n1. Run:\n   ```\n   make\n\n## Log\n';
    expect(parseHumanDetails(md).steps).toEqual(['Run:\n```\nmake\n```']);
  });
});

describe('parseOwnerTask & readPlanInboxFromFiles', () => {
  it('builds owner inbox snapshot including unblocked owner tasks and in-progress prepare tasks, excluding blocked/draft/done/code', async () => {
    const files = inMemory({
      '/p/plan.json': '{"contract": 1, "name": "p", "source": null, "created": "2026-12-03T00:00Z", "language": "pt-BR"}',
      '/p/phase-1-core/PHASE.md': '# Fase 1\n',
      '/p/phase-1-core/F1-01-done.md': 'Status: done\nType: code\n\n# F1-01 - Base\n',
      '/p/phase-1-core/F1-02-decision.md': `Status: in-progress
Type: decision
Blocked by: F1-01

# F1-02 - Escolher formato

## Log

### 2026-12-03 — sessão 1 (piloto)
- Opções:
  - **A (recomendada).** JSON compacto
  - **B.** YAML
- Next step: Waiting on owner: escolher A ou B
`,
      '/p/phase-1-core/F1-03-human.md': `Status: ready
Type: human
Blocked by: F1-01

# F1-03 - Criar chave

## Passos

1. Criar chave local.

## Done when

- [ ] Chave criada.
`,
      '/p/phase-1-core/F1-04-blocked-human.md': `Status: ready
Type: human
Blocked by: F1-03

# F1-04 - Passo seguinte
`,
      '/p/phase-1-core/F1-05-code.md': 'Status: in-progress\nType: code\n\n# F1-05 - Coding\n',
      '/p/phase-1-core/F1-06-draft-decision.md': 'Status: draft\nType: decision\n\n# F1-06 - Draft\n',
    });

    const status = await readStatus(files, '/p');
    expect('error' in status).toBe(false);
    if ('error' in status) return;

    const inbox = await readPlanInboxFromFiles(files, '/p', status);
    expect('error' in inbox).toBe(false);
    if ('error' in inbox) return;

    expect(inbox.decisions).toBe(1);
    expect(inbox.humans).toBe(1);
    expect(inbox.items.map((i) => [i.id, i.kind, i.inProgress])).toEqual([
      ['F1-02', 'decision', true],
      ['F1-03', 'human', false],
    ]);
    expect(inbox.items[0]?.decision?.options.map((o) => o.id)).toEqual(['a', 'b']);
    expect(inbox.items[1]?.human?.checklist).toHaveLength(1);
    expect(inbox.items[1]?.unblocks).toBe(1);

    const standalone = parseOwnerTask('Status: ready\nType: human\n\n# F9-01 - Manual step\n## Done when\n- [ ] Check\n', {
      id: 'F9-01',
      file: 'phase-9/F9-01.md',
    });
    expect(standalone.phase).toBe('phase-9');
    expect(standalone.kind).toBe('human');

    const rootDecision = parseOwnerTask('Status: in-progress\nType: decision\n', {
      id: 'F0-01',
      title: 'Explicit title',
      type: 'decision',
      status: 'in-progress',
      file: 'F0-01.md',
      unblocks: 2,
      blockedBy: ['F0-00'],
    });
    expect(rootDecision.phase).toBe('');
    expect(rootDecision.title).toBe('Explicit title');
    expect(rootDecision.blockedBy).toEqual(['F0-00']);

    // Unreadable file still creates a degraded inbox entry without failing.
    const missingTaskFile = inMemory({
      '/p/plan.json': '{"contract": 1, "name": "p", "source": null, "created": "2026-12-03T00:00Z"}',
      '/p/phase-1/PHASE.md': '# Phase 1\n',
      '/p/phase-1/F1-01-d.md': 'Status: ready\nType: decision\n\n# F1-01 - Pick\n',
    });
    const st = await readStatus(missingTaskFile, '/p');
    expect('error' in st).toBe(false);
    if (!('error' in st)) {
      const filesWithoutRead = {
        ...missingTaskFile,
        async read() {
          return undefined;
        },
      };
      const emptyReadInbox = await readPlanInboxFromFiles(filesWithoutRead, '/p', st);
      expect(emptyReadInbox.items[0]?.decision?.options).toEqual([]);
    }
  });

  it('returns folderMissing error when plan folder does not exist', async () => {
    const res = await readPlanInboxFromFiles(inMemory({}), '/missing');
    expect(res).toEqual({ error: { code: 'folderMissing', args: ['/missing'] } });
  });
});

describe('parseDecisionDetails: spacing and separators of an option', () => {
  const option = (line: string) => parseDecisionDetails(`# T\n## Options\n- ${line}\n- last`).options[0]!;
  const fields = (line: string) => {
    const { id, label, description, recommended } = option(line);
    return [id, label, description, recommended];
  };

  it.each([
    ['**Fast path.**   ship now', ['fast-path', 'Fast path', 'ship now', false]],
    ['**Fast (recommended):** ship', ['fast', 'Fast', 'ship', true]],
    ['**Fast..::**\tship', ['fast', 'Fast', 'ship', false]],
    ['(a)  —  first', ['a', '(a)', 'first', false]],
    ['(b)second', ['b', '(b)', 'second', false]],
    ['(c) : third', ['c', '(c)', 'third', false]],
    ['Option A: do it', ['option-a', 'Option A', 'do it', false]],
    ['Option  B (recommended)  —  do that', ['option-b', 'Option  B', 'do that', true]],
    ['Opção 2. faz', ['opcao-2', 'Opção 2', 'faz', false]],
    ['Option C (unclosed: x', ['option-c-unclosed', 'Option C (unclosed', 'x', false]],
    ['Option D x', ['option-d-x', 'Option D x', 'Option D x', false]],
    ['A. first', ['a', 'A', 'first', false]],
    ['B (note) — second', ['b', 'B', 'second', false]],
    ['12: twelfth', ['12', '12', 'twelfth', false]],
    ['C.third', ['c-third', 'C.third', 'C.third', false]],
    ['D first', ['d-first', 'D first', 'D first', false]],
    ['Short label: long text', ['short-label', 'Short label', 'long text', false]],
    ['Label — text', ['label', 'Label', 'text', false]],
    ['Label\t :\ttext', ['label', 'Label', 'text', false]],
    ['Label – text', ['label-text', 'Label – text', 'Label – text', false]],
    ['Label:text', ['label-text', 'Label:text', 'Label:text', false]],
    ['Label: ', ['label', 'Label:', 'Label:', false]],
    [': text', ['text', ': text', 'text', false]],
    ['---weird---: t', ['weird', '---weird---', 't', false]],
    [`${'x'.repeat(40)}   : t`, ['x'.repeat(40), 'x'.repeat(40), 't', false]],
    [`${'x'.repeat(41)}: t`, [`${'x'.repeat(41)}-t`, `${'x'.repeat(41)}: t`, `${'x'.repeat(41)}: t`, false]],
    ['plain text', ['plain-text', 'plain text', 'plain text', false]],
  ])('reads the option «%s»', (line, expected) => {
    expect(fields(line)).toEqual(expected);
  });

  it('leaves the dash that joins a description to its «Cost:» out of the description', () => {
    const details = parseDecisionDetails(
      '# T\n## Options\n- (a) (recommended) — Markdown files, one per recipe — Cost: low — Consequence: easy to diff\n',
    );
    expect(details.options[0]).toMatchObject({
      label: '(a)',
      description: 'Markdown files, one per recipe',
      cost: 'low',
      consequence: 'easy to diff',
      recommended: true,
    });
  });

  it.each([
    ['- **(a) SQLite database — one file next to the site.** Cost: medium. Consequence: a migration.', 'Cost', 'Consequence', false],
    [
      '- **(a) SQLite database — one file next to the site (recommended).** Cost: medium. Consequence: a migration.',
      'Cost',
      'Consequence',
      true,
    ],
    ['- **(a) Banco SQLite — um arquivo ao lado do site.** Custo: médio. Consequência: uma migração.', 'Custo', 'Consequência', false],
    [
      '- **(a) Banco SQLite — um arquivo ao lado do site (recomendada).** Custo: médio. Consequência: uma migração.',
      'Custo',
      'Consequência',
      true,
    ],
  ])('shows the cost and consequence once when the whole description is in the bold (%s)', (line, _c, _q, recommended) => {
    const [option] = parseDecisionDetails(`# T\n## Options\n${line}\n`).options;
    expect(option?.description).toBe('');
    expect(option?.label).not.toMatch(/recommend|recomend/i);
    expect(option?.cost).toBe(line.includes('Custo') ? 'médio' : 'medium');
    expect(option?.consequence).toBe(line.includes('Custo') ? 'uma migração' : 'a migration');
    expect(option?.recommended).toBe(recommended);
  });

  it('drops the closed comments of a line and what follows a comment left open', () => {
    expect(fields('keep <!-- a --> this <!-- b')).toEqual(['keep-this', 'keep  this', 'keep this', false]);
    // A comment that only appears once another one is removed is cut as an open one, never left in the text.
    expect(fields('keep <!<!-- a -->-- that -->')).toEqual(['keep', 'keep', 'keep', false]);
    expect(fields('keep <!--> that')).toEqual(['keep', 'keep', 'keep', false]);
  });

  it('splits inline choices at each semicolon, whatever the spaces around it', () => {
    const details = parseDecisionDetails('# T\n## Log\n- Options: (a) one ;\t(b) two;; (c) three ');
    expect(details.options.map((o) => [o.id, o.label, o.description])).toEqual([
      ['a', '(a)', 'one'],
      ['b', '(b)', 'two'],
      ['c', '(c)', 'three'],
    ]);
  });

  it('reads an option that holds a line separator as plain text', () => {
    const nested = (item: string) => parseDecisionDetails(`# T\n## Log\n- Options:\n  - ${item}\n  - last`).options[0]!;
    expect(nested('(d) x y').label).toBe('(d) x y');
    expect(nested('Option E: a b').label).toBe('Option E: a b');
    expect(nested('F. a b').label).toBe('F. a b');
    expect(nested('Label: a b').label).toBe('Label: a b');
    expect(nested('(d) x y').label).toBe('(d)');
  });

  it('reads long runs of repeated characters in linear time', () => {
    const n = 20_000;
    const started = Date.now();
    for (const line of [
      `**)**${'\t'.repeat(n)} `,
      `(0)${'\t'.repeat(n)} `,
      `Option 0 —${'\t'.repeat(n)} `,
      `A.${'\t'.repeat(n)} `,
      `9:${'\t'.repeat(n)} `,
      `**${'.'.repeat(n)}x**`,
      '-'.repeat(n),
    ]) {
      parseDecisionDetails(`# T\n## Log\n- Options:\n  - ${line}\n- Options: ${'\t;'.repeat(n)}`);
    }
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
