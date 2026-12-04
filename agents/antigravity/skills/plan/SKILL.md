---
name: plan
description: Ponto de entrada de um plano de agent_plans/: progresso, o que está em andamento e o que roda em paralelo; executa ou retoma uma task (F1-03…); cria task ou subtask; cancela, desiste e reabre. Usar quando perguntarem o que há para fazer num plano, quando nomearem uma task, ou pedirem para continuar, criar, cancelar, desistir de ou reabrir uma task.
---

# Plan

Uma skill para todos os planos do projeto: `{{AGENT_PLUGIN_SKILL_PREFIX}}plan <plano> [ID]`. O plano vive em `agent_plans/<plano>/`; o protocolo está no `README.md` dessa pasta e é a única fonte. Esta skill escolhe o plano e o ramo e põe o protocolo para andar.

## Comandos

A primeira chamada desta skill é `read_file` de `<plugin>/COMMANDS.md`, e ele vale para cada chamada `run_command`. `<plugin>` é o caminho absoluto da linha que começa por `plan-relay plugin root:` no contexto da sessão; sem essa linha, seguir mesmo assim, com um comando literal por chamada.

## 0. Escolher o plano

O argumento é `<plano> [ID]`. `<plano>` é o nome de uma pasta de `agent_plans/` ou o caminho dela (`agent_plans/<nome>`).

- **Com `<plano>`:** ler `agent_plans/<plano>/plan.json` com `read_file`. Se não existir, listar os planos existentes e parar.
- **Só um ID** (`F<n>-<nn>`): escolher o plano como no caso sem argumento.
- **Sem argumento:** `ls agent_plans` e `read_file` de cada `agent_plans/<pasta>/plan.json` em paralelo.
  - Um plano só: usar esse.
  - Mais de um: rodar `sh agent_plans/<plano>/status.sh --json` de cada um em paralelo e perguntar com `{{AGENT_ASK_TOOL}}` qual plano abrir.
  - Nenhum: avisar que não há plano e que um documento vira plano com `{{AGENT_PLUGIN_SKILL_PREFIX}}map <caminho do .md>`.

Um pedido de conduzir o plano inteiro em piloto automático é da skill `{{AGENT_PLUGIN_SKILL_PREFIX}}run <plano>`.

## O estado

O estado é sempre o que os scripts do plano dizem:
- `sh agent_plans/<plano>/status.sh --json` — estado completo em JSON (`progress`, `phases[]`, `tasks[]`, `parallel`).
- `sh agent_plans/<plano>/task.sh claim <ID>`, `close <ID>`, `release <ID>`, `cancel <ID>`, `giveup <ID>` ou `reopen <ID>` — a única forma de mudar `Status:`.
- `sh agent_plans/<plano>/map.sh` — reescreve o `MAP.md` depois de criar ou renomear tasks.

**As opções** são as tasks `available` (da que mais desbloqueia para a que menos), seguidas das `owner`.

Roteamento:
- Pedido de **cancelar** → Ramo 5.
- Pedido de **desistir** / abandonar → Ramo 6.
- Pedido de **reabrir** → Ramo 7.
- Com **ID** → Ramo 2.
- Com «continua» / «retoma» sem ID → Ramo 3.
- Pedido de **criar** task ou subtask → Ramo 4.
- Sem nada disso → Ramo 1.

## Ramo 1 — sem task nomeada: briefing e escolha

1. Rodar `sh agent_plans/<plano>/status.sh --json` (se `plan-relay plugin root:` estiver no contexto, rodar em paralelo `sh <plugin>/scripts/bridge-register.sh` para alimentar o painel em RAM).
2. Escrever o briefing curto: Progresso, Em andamento, Em paralelo (`{{AGENT_PLUGIN_SKILL_PREFIX}}plan <plano> <ID>`), Precisa de você (`owner`), Atenção (`invalid` ou `(?)`). Se o dono pedir visão do grafo de dependências ou caminho crítico, chamar `show_plan_graph` com `plan`; para revisar o fechamento de uma corrida ou telemetria, chamar `show_run_summary` com `plan`; se o painel ajudar o dono a acompanhar ou escolher, chamar `open_plan_relay` com `focusPlan` e `tab: "plans"`.
3. Perguntar com `{{AGENT_ASK_TOOL}}` qual task iniciar (até 4 opções, primeira com `(Recommended)`). Com nenhuma opção, dizer o que está em andamento/bloqueado.
4. Com a resposta, seguir o Ramo 2.

## Ramo 2 — task nomeada: executar ou retomar

1. Ler `agent_plans/<plano>/README.md` e o arquivo da task com `read_file`.
2. `ready`: rodar `sh agent_plans/<plano>/task.sh claim <ID>` (se `plan-relay plugin root:` estiver no contexto, rodar em paralelo `sh <plugin>/scripts/bridge-register.sh`); se recusar, mostrar a razão e voltar ao Ramo 1. Após o `claim` (ou ao retomar), chamar `pr_annotate_conversation` com `plan`, `taskId` e o `conversationId` da sessão atual (`Conversation ID:` no contexto) quando a tool MCP estiver disponível para aplicar título padronizado, tags e grupo do plano. `in-progress`: retomar do `Next step:`. `cancelled`: informar e oferecer `Replaced by:`. `abandoned`: informar que o dono desistiu (reabrir só no Ramo 7 se pedido).
3. Abrir a entrada da sessão no `## Log` da task com `edit_file` antes de qualquer outra edição (incluindo o link clicável `[sessão](conversation://<conversation-id>)` usando o `Conversation ID:` do contexto da sessão, quando presente) e iniciar `update_steps` em paralelo espelhando os itens de `## Done when` (ou o ciclo Claim → Implementar → Verificar → Autocrítica → Close quando houver menos de 3 itens), marcando o passo ativo como `in_progress`.
4. Seguir a «Sessão de trabalho» do `README.md` (Ler → Implementar/Verificar → Autocrítica), atualizando `update_focus` a cada transição de fase da sessão e avançando `update_steps` em paralelo com a primeira chamada de cada etapa.
5. Fechar: completar o `## Log`, marcar todos os `- [x]` de `## Done when` que foram provados, concluir `update_steps` (todos `done`) e rodar `sh agent_plans/<plano>/task.sh close <ID>`. Se interrompida: escrever `Next step:` no `## Log` e manter `in-progress`.
6. Rodar `sh agent_plans/<plano>/status.sh --json` e dizer o que ficou livre (opcionalmente chamando `open_plan_relay` com `focusPlan` e `focusTaskId` quando o dono se beneficiar de ver a task atualizada no painel).

## Ramo 3 — "continua" sem ID

Uma task `in-progress`: Ramo 2 com ela. Várias: perguntar com `{{AGENT_ASK_TOOL}}`. Nenhuma: Ramo 1.

## Ramo 4 — criar task ou subtask

Seguir «Subtasks» do `README.md` do plano (incluindo `Tier:` salvo `human`), rodar `sh agent_plans/<plano>/map.sh` e conferir `sh agent_plans/<plano>/status.sh --json` sem `invalid` nem `(?)`.

## Ramo 5 — cancelar uma task (só por substituição)

1. Ler a task e escrever o motivo numa frase (sem `$`, crases ou aspas duplas dentro).
2. Se o trabalho ainda precisa ser feito doutra forma, criar a substituta pelo Ramo 4.
3. Rodar `sh agent_plans/<plano>/task.sh cancel <ID> --reason "<motivo>"` (com `--replaced-by <substituta>` quando houver). Se recusar por dependentes vivas, religar `Blocked by:` em cada dependente nomeada com `edit_file` e rodar de novo com `--replaced-by`.
4. Rodar `sh agent_plans/<plano>/map.sh` e `sh agent_plans/<plano>/status.sh --json`.

## Ramo 6 — desistir de uma task (só a pedido do dono)

O agente nunca desiste por conta própria. Só quando o dono pedir explicitamente:
1. Rodar a prévia: `sh agent_plans/<plano>/task.sh giveup <ID> --json`. Se recusar, mostrar a mensagem e parar.
2. Mostrar o grafo inteiro de `falls` e `abandoned_phases`.
3. Pedir o motivo se ainda não foi dado e confirmar com `{{AGENT_ASK_TOOL}}` («Sim, desistir» / «Não»).
4. Só com confirmação explícita: `sh agent_plans/<plano>/task.sh giveup <ID> --reason "<motivo>"` e `sh agent_plans/<plano>/map.sh`.

## Ramo 7 — reabrir uma desistência (só a pedido do dono)

1. Rodar `sh agent_plans/<plano>/task.sh reopen <ID> --json` (prévia) e mostrar o grupo que volta.
2. Confirmar com `{{AGENT_ASK_TOOL}}` e, com o sim, rodar `sh agent_plans/<plano>/task.sh reopen <ID>` e `sh agent_plans/<plano>/map.sh`.
