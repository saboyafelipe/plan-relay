# O diário

`<pasta>/notes/run-<AAAA-MM-DD>.md`, um por corrida (sufixo `-2`, `-3`… se já existir um fechado nesse dia). Os títulos `## Preflight`, `## Tasks`, `## Closing` e `## Handoff`, a entrada `### <HH:MM> <ID> - <RESULT>`, a linha de lançamento `- <HH:MM> lançou <ID>, <ID>` (`relançou` num relançamento; vários lançamentos numa linha separam-se por `;`), o `Modo: Workflow` do pré-voo e os valores `prepare`/`decide` são contrato (o `status.sh`, a retomada e o hook de Stop os procuram: o hook não cobra `Next step:` de task lançada e ainda não coletada); o texto das linhas segue a língua do plano. O diário tem no máximo um `## Handoff`, escrito pela skill `handoff`, e nenhum depois de ter `## Closing`.

```
# Piloto — <pasta> — <AAAA-MM-DD>

## Preflight
- Paralelo: <n> · Workspace: inherit|share · Decisões: prepare|decide · Janela de 5 h: <limiar> % | sem portão (<status ou «desligar»>)
- Modo: Workflow (<ID da corrida>) · Revisão: off|phase|task · Teste de fumaça: <comando> | — || subagentes (<por quê: sem a ferramenta Workflow | escolha do dono | a chamada falhou ou foi recusada>)
- Peças opcionais em falta: <peça — frase do briefing>, uma por linha | —
- Progresso no início: <done> de <total> (<pct> %)
- Fronteira do dono: <ID — ação esperada>, uma por linha
- Resolvidas no pré-voo: <ID — resultado>

## Tasks
- <HH:MM> lançou <ID>, <ID> (<nível>, <modelo>)
### <HH:MM> <ID> - <RESULT>
- Nível: <tier> (<modelo>)
- Tokens: <n>
- Feito: …
- Decisões [autopilot]: [autopilot] <decisão> — <por quê>, uma após a outra | —
- Espera do dono: … | —
- Commits: …
- Canceladas: <ID → substituta — motivo> | —
- Imprevistos: …
- Escalada: escalou de <tier>: <motivo> | —
- Revisão: <veredito> · Achados: … · Correções: … (modo Workflow, revisão por task)

#### <HH:MM> Revisão de fase (<pasta da fase>)
- Revisão: <veredito>
- Achados: <texto (destino)>, um após o outro | —
- Correções: … | —
- Commits: …
- Espera do dono: … | —

#### <HH:MM> Regressão nos testes de fumaça
- … (onde falhou, os commits e a saída)
- Correções: … | —
- Espera do dono: <ação> | — (corrigida na rodada <n>)

## Closing
- Progresso: <done> de <total> (<pct> %) → <done> de <total> (<pct> %)

### Para o dono
**Decisões [autopilot]**
- <ID> — <decisão> — <por quê>, uma por linha | —
**Tasks à espera**
- <ID> — <ação concreta>, uma por linha | —
**Commits por fazer push**
- branch <plan/nome>: <hash> <primeira linha>, … | —

### Imprevistos
- …
```

As linhas em negrito e o `### Imprevistos` do fecho são o que a revisão do run lê para encher as listas: ficam como estão escritas, mesmo quando a lista embaixo é só `—`. Um conflito de cherry-pick que a rodada de rebase não resolveu vai em **Tasks à espera**, com a ação; a revisão já lê o conflito na entrada da task.

Cada decisão da linha `Decisões [autopilot]:` começa com o marcador `[autopilot]`, e as decisões seguem-se separadas por `; `. O marcador é que separa uma decisão da seguinte: um `;` dentro de uma decisão fica nela. Uma linha sem marcador conta como uma decisão só.

Decisão é uma escolha entre alternativas que o dono pode querer rever: o quê, por quê e a alternativa descartada. Seguir a task, o `README.md` do plano ou o prompt do trabalhador (fazer commit por caminho, não pôr trailer, usar a pasta que a task nomeia) não é decisão e não entra na linha, que sem decisão é `—`. A lista **Decisões [autopilot]** do fecho traz todas as decisões das entradas, sem filtrar nem juntar várias numa, uma por linha com o ID da task; só é `—` quando todas as entradas têm `—`. O mod mostra como «a revisar» o que está nas entradas: o fecho e a resposta final ao dono não dizem menos do que elas.

A linha «Nível:» tem sempre a forma `<nível> (<modelo>)`, também numa execução relançada: o nível é o da task (a chave `tier` do `summary.sh`), e o modelo é aquele em que esta execução rodou (`junior (opus)` para uma task `junior` relançada em sênior). Que ela foi relançada, e por quê, vai só na «Escalada:». O mod e a telemetria por modelo leem a linha nessa forma. A «Escalada:» é texto livre.

A linha «Tokens:» é um número inteiro, sem unidade e sem `k`: o `subagent_tokens` do bloco `<usage>` da `<task-notification>` que trouxe o relatório do trabalhador. Cada entrada leva os tokens do lançamento que ela relata, mais os de um lançamento da mesma task que morreu sem relatório antes dele; um relançamento depois de uma entrada `INTERRUPTED` ganha entrada própria, com os seus tokens. O resumo do run soma as entradas e mostra «—» na entrada sem a linha. No modo Workflow é o script que a escreve: o hook `SubagentStop` do plugin grava os tokens de cada agente do workflow (a mesma conta do `subagent_tokens`) sob a task que o rótulo dele nomeia, e cada entrada leva o que os agentes da sua task gastaram desde a leitura anterior do estado — o trabalhador e os agentes de correção, revisão, rebase e checagem na raiz daquela task. Os agentes da onda (leitura, claim, integração, fumaça) não contam para task nenhuma. Sem o hook (um Claude Code mais antigo), as entradas do workflow vêm sem a linha. Uma notificação sem `subagent_tokens` também deixa a linha de fora, nunca `0` nem `—`.

Uma pausa (`WORKFLOW.md`, «O resultado», passo 4; no modo de subagentes, o passo 6 do «2. Ciclo» do `SKILL.md`) aparece no diário assim: a entrada de uma task pausada tem «Espera do dono: —» (quem ela espera é o fix, não o dono) e, em «Imprevistos:», `paused until <fix> closes`; o relançamento depois do fix é uma entrada própria, com «Escalada: —», porque não gasta a escalada para sênior. Cada item de `pauses` e de `outsideOwns` é uma linha do `### Imprevistos` do fecho (o fix, as pausadas e as subtasks de reverificação; o pedido e a subtask que ele ganhou). Uma pausa ainda aberta na parada e um pedido sem subtask vão em **Tasks à espera**, com a ação que o `waitingOnOwner` traz, que manda remover a linha de `<pasta>/.pause` quando ela existe. No modo de subagentes não há `pauses` nem `outsideOwns`: a condutora tira as mesmas linhas das entradas desta corrida e das linhas abertas de `<pasta>/.pause`.

No modo Workflow as entradas e as notas vêm prontas no `journal` do resultado do workflow, e a condutora as copia tal como vieram (`WORKFLOW.md`). Uma nota `####` não é entrada de task: fecha a entrada de cima, e as linhas dela nunca contam como daquela task. O espaço vai na linha do pré-voo também no modo de subagentes (`inherit`), porque é ali que o reader o procura.
