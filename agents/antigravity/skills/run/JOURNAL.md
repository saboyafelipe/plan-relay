# O diário

`<pasta>/notes/run-<AAAA-MM-DD>.md`, um por corrida (sufixo `-2`, `-3`… se já existir um fechado nesse dia). Os títulos `## Preflight`, `## Tasks`, `## Closing` e `## Handoff`, a entrada `### <HH:MM> <ID> - <RESULT>` e os valores `prepare`/`decide` e `inherit`/`share` são contrato (o `status.sh` e a retomada os procuram); o texto das linhas segue a língua do plano. O diário tem no máximo um `## Handoff`, escrito pela skill `handoff`, e nenhum depois de ter `## Closing`.

```
# Piloto — <pasta> — <AAAA-MM-DD>

## Preflight
- Paralelo: <n> · Workspace: inherit|share · Decisões: prepare|decide
- Condutora: [condutora](conversation://<conversation-id>) | —
- Progresso no início: <done> de <total> (<pct> %)
- Fronteira do dono: <ID — ação esperada>, uma por linha
- Resolvidas no pré-voo: <ID — resultado>

## Tasks
### <HH:MM> <ID> - <RESULT>
- Conversa: [worker <ID>](conversation://<conversation-id>) | —
- Nível: <tier> (<modelo>)
- Feito: …
- Decisões [autopilot]: …
- Espera do dono: … | —
- Commits: …
- Canceladas: <ID → substituta — motivo> | —
- Imprevistos: …
- Escalada: escalou de <tier>: <motivo> | —
```

Na retomada, se um `## Preflight` antigo omitir `Workspace:`, vale `inherit`. No modo `share`, `- Commits:` registra os hashes integrados (ou o branch/hashes pendentes quando a integração aborta por conflito, junto com `Espera do dono:`). Sempre que houver `Conversation ID:` da condutora ou `conversationId` retornado por `invoke_subagent`, gravar o link clicável `[<label>](conversation://<conversation-id>)` no `## Preflight`, nas entradas de `## Tasks` e nas tabelas do diário (ex.: `[condutora](conversation://<conversation-id>)` ou `[worker <ID>](conversation://<conversation-id>)`).
