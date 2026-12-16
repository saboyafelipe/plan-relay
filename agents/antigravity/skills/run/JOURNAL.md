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
- Decisões [autopilot]: [autopilot] <decisão> — <por quê>, uma após a outra | —
- Espera do dono: … | —
- Commits: …
- Canceladas: <ID → substituta — motivo> | —
- Imprevistos: …
- Escalada: escalou de <tier>: <motivo> | —
```

Cada decisão da linha `Decisões [autopilot]:` começa com o marcador `[autopilot]`, e as decisões seguem-se separadas por `; `. O marcador é que separa uma decisão da seguinte: um `;` dentro de uma decisão fica nela. Uma linha sem marcador conta como uma decisão só.

Na retomada, se um `## Preflight` antigo omitir `Workspace:`, vale `inherit`. No modo `share`, `- Commits:` registra os hashes integrados (ou o branch/hashes pendentes quando a integração aborta por conflito, junto com `Espera do dono:`). Sempre que houver `Conversation ID:` da condutora ou `conversationId` retornado por `invoke_subagent`, gravar o link clicável `[<label>](conversation://<conversation-id>)` no `## Preflight`, nas entradas de `## Tasks` e nas tabelas do diário (ex.: `[condutora](conversation://<conversation-id>)` ou `[worker <ID>](conversation://<conversation-id>)`).

Uma pausa (`SKILL.md`, «Recolher», **Pausa**) aparece no diário assim: a entrada de uma task pausada tem «Espera do dono: —» (quem ela espera é o fix, não o dono) e, em «Imprevistos:», `paused until <fix> closes`; o relançamento depois do fix é uma entrada própria, com «Escalada: —», porque não gasta a escalada para sênior. Em `## Tasks`, o bloco `#### <HH:MM> Pausa (<fix>)` nomeia as pausadas e as subtasks de reverificação, `#### <HH:MM> Fim da pausa (<fix>)` as relançadas, e `#### <HH:MM> Pedidos fora do Owns (<ID>)` cada pedido com a subtask que ganhou. Uma pausa ainda aberta na parada e um pedido sem subtask vão em **Espera do dono** no fecho, com a ação que manda remover a linha de `<pasta>/.pause` quando ela existe.
