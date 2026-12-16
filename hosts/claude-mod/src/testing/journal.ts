// A run journal for the mod's tests: four task entries (one interrupted and run again with an escalation, one blocked on a
// share conflict), three `[autopilot]` decisions, a share conflict and four commits waiting for a push.
export const JOURNAL = `# Piloto — agent_plans/demo — 2026-12-03

## Preflight
- Paralelo: 2 · Workspace: share · Decisões: decide
- Condutora: [condutora](conversation://conv-cond-1)
- Progresso no início: 1 de 6 (17 %)

## Tasks
### 09:10 F1-01 - COMPLETED
- Nível: junior (flash_lite)
- Feito: Criado módulo base e testes.
- Decisões [autopilot]: [autopilot] Usar mapa imutável — evita mutação acidental; [autopilot] Manter assinatura pura — facilita reuso
- Espera do dono: —
- Commits: a1b2c3d, e4f5a6b
- Escalada: —

### 09:10 F1-02 - INTERRUPTED
- Nível: mid (flash)
- Feito: Parser parcial escrito.
- Decisões [autopilot]: —
- Commits: —
- Escalada: —

### 09:22 F1-02 - COMPLETED
- Nível: mid → escalado para pro
- Feito: Testes e integração fechados.
- Decisões [autopilot]: Cobrir entradas CRLF — evita falha no Windows
- Commits: plan-relay 778899a — Finish parser; plan-relay 001122b — Add CRLF coverage
- Escalada: escalou de mid: INTERRUPTED: Limite de contexto atingido.

### 09:30 F1-03 - BLOCKED
- Nível: senior (pro)
- Feito: Implementação no worktree concluída.
- Decisões [autopilot]: —
- Espera do dono: resolver conflito e integrar wf-f1-03
- Commits: 99aabb1
- Imprevistos: merge conflict in src/server.ts, src/index.ts (pending: wf-f1-03)
- Escalada: —

## Closing
- Progresso: 1 de 6 (17 %) → 3 de 6 (50 %)

### Para o dono
**Decisões [autopilot] a revisar**
- F1-01 — Usar mapa imutável
- F1-02 — Cobrir entradas CRLF

**Commits por fazer push**
- a1b2c3d (F1-01), e4f5a6b (F1-01), 778899a (F1-02), 001122b (F1-02)

### Imprevistos
- Conflito pendente em F1-03 (branch wf-f1-03).
`;
