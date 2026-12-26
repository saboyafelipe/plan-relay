---
name: run
description: Conduz um plano de agent_plans/ em piloto automático no Antigravity: pré-voo com o dono, uma task por subagente em paralelo (invoke_subagent), decisões não críticas registradas para revisão e bastão quando necessário. Usar quando o usuário pedir para conduzir um plano em piloto automático.
---

# Run — conduzir um plano (Antigravity)

Esta sessão é a **condutora**: escolhe, reclama, lança, recolhe e registra. Nunca executa uma task ela própria — cada task roda num subagente em background via `invoke_subagent`, e à condutora só volta o relatório final.

O plano é uma pasta `agent_plans/<nome>/` com `plan.json`. Sem argumento, listar `agent_plans/`, ler cada `plan.json` e perguntar com `{{AGENT_ASK_TOOL}}` qual conduzir. Abaixo, `<pasta>` é `agent_plans/<nome>`.

As peças do plugin: `summary.sh` (estado), `boundary.sh` (onde o piloto para pelo dono), `check.sh --json` (ambiente), `<plugin>/skills/run/workflow.py` (orquestrador determinístico para `run_workflow`), `<plugin>/skills/run/WORKER.md` (prompt dos subagentes) e `<plugin>/skills/run/JOURNAL.md` (formato do diário).

## Comandos

Antes do primeiro comando, ler `<plugin>/COMMANDS.md` com `read_file` e segui-lo em cada chamada `run_command`. `<plugin>` é o caminho absoluto da linha `plan-relay plugin root:` no contexto da sessão. Sem essa linha, parar e avisar que o hook `SessionStart` do plugin não rodou.

## A trava

`sh <pasta>/task.sh claim <ID> --run` é a trava. A condutora reclama **antes** de lançar o trabalhador, nunca o trabalhador; o `--run` marca no `## Log` que a task espera um trabalhador (`Worker: pending`). O Antigravity não grava ID de conversa no `claim`: sem `CLAUDE_CODE_SESSION_ID` no ambiente, o `claim` não escreve `Session:`, e as tags da conversa já ligam conversa e task.

**Plano de `scripts_version` abaixo de 27:** o `task.sh` recusa o `--run` e o verbo `timeline` com a linha de uso. Na recusa do `claim … --run`, reclamar com `sh <pasta>/task.sh claim <ID>`; na recusa de um `timeline`, dizer numa linha que este plano não registra a linha do tempo e seguir sem o verbo, sem repetir o comando. Nunca parar por isso. No modo `share`, a condutora commita o `claim` antes de lançar o worktree e integra os commits do trabalhador antes de aceitar `Status: done` (assim nenhuma task dependente desbloqueia no branch principal antes de o código chegar). Depois de cada retorno, rodar `sh <pasta>/map.sh` porque o trabalhador pode ter criado subtasks.

## 1. Pré-voo

1. Ler `agent_plans/<nome>/README.md` com `read_file`.
2. Rodar em paralelo (uma chamada `run_command` por comando literal):
   - `sh <plugin>/scripts/summary.sh <pasta>`
   - `sh <plugin>/scripts/boundary.sh <pasta>`
   - `sh <plugin>/scripts/check.sh --json`
   - `git rev-parse --is-inside-work-tree`
   - `git check-ignore -q <pasta>`
   - `git status --short`
   Se `run.open` for `true`, ler o diário `run.log`, retomar com as respostas do `## Preflight` (`Paralelo`, `Workspace:` — padrão `inherit` se omitido em diários antigos —, `Decisões` e `Revisão:` — padrão `phase` em `full` e `off` em `lean` se omitido) e ir ao passo 5.
   Se `check.sh` devolver `"ok": false`, parar e mostrar o `detail` de cada verificação obrigatória que falhou.
3. Ler as tasks livres (`available`) da primeira onda e as da fronteira do dono. Conferir a elegibilidade de `Workspace: "share"`: exige repositório git válido (`true`) e `<pasta>` fora do `.gitignore` (`git check-ignore -q <pasta>` com saída diferente de 0). Se `git status --short` tiver pendências, alertar no briefing que `share` exige working tree limpo antes de lançar (worktrees nascem do `HEAD` e edições locais bloqueiam `cherry-pick`).
   Ler `forecast`, o tempo e os tokens que o que falta do plano leva. Vem pronta do `summary.sh`: lê-se, nunca se calcula. Cobre todas as tasks que faltam no plano inteiro, incluídas as que não estão em `tasks[]` e as em andamento. A chave falta quando nenhuma task que falta tem faixa válida, ou quando os scripts do plano são anteriores à versão 29.
   - `workers`: uma linha por número de trabalhadores, a partir de 1, com o tempo em intervalo (`minutes.min` a `minutes.max`). As linhas acabam onde mais um trabalhador já não encurta o tempo. Um número sem linha lê a última linha de número menor; `widest_layer` pode ser um desses.
   - `tokens`: um intervalo só (`min` a `max`), o mesmo para qualquer número de trabalhadores.
   - `owner`: os IDs das tasks `human` e `decision` que faltam. O tempo delas não está na previsão.
   - `unsized`: os IDs das outras tasks que faltam e não têm faixa válida, também fora da previsão.
   - `corrected`: em `minutes` e em `tokens`, os níveis cujos números já levam o que as tasks concluídas gastaram de verdade.
   - `table`: `default`, `project` (`agent_plans/_sizes.tsv`) ou `invalid` (esse arquivo está malformado e foi ignorado).
4. Quando `<Artifact Directory Path>` estiver no contexto da sessão, criar o Artifact de pré-voo `<Artifact Directory Path>/run-preflight-<nome>.md` via `write_file` (`Overwrite: true`, `ArtifactMetadata: { UserFacing: true, RequestFeedback: true, Summary: "Pré-voo do piloto para <nome>: ondas elegíveis, modelos por tier e modos de execução" }`) resumindo ondas elegíveis (`available`), modelos por `Tier:` (`junior`/`mid`/`senior`), modos de execução (`workflow` vs `conversa`, elegibilidade de `share` vs `inherit` e estado do working tree, `prepare` vs `decide`, `review_mode`: `off | por fase | por task`) e fronteira do dono (`owner`/perguntas em aberto). Escrever um briefing conciso no chat apontando para o Artifact (ou apresentando os dados no chat se `<Artifact Directory Path>` não estiver disponível), informando quantas tasks alcançáveis restam e se `share` é elegível, terminando na tabela de troca abaixo, e perguntar numa única chamada `{{AGENT_ASK_TOOL}}` (para o dono configurar as opções e confirmar com **"Proceed"** ou resposta antes de disparar a primeira onda):
   - **Tabela de troca:** a última parte do briefing no chat, mesmo com o Artifact, só com `forecast` no `summary.sh` (passo 3). Sem `forecast`, o pré-voo fica sem tabela, sem intervalo nos rótulos e sem aviso sobre isso. Os minutos escrevem-se em horas e minutos (`45 min`, `2 h 40 min`), em intervalo, nunca como hora de fim. Nesta ordem:
     - uma linha por opção que a pergunta «Paralelo» vai oferecer: o número de trabalhadores e o intervalo dele;
     - uma linha com o intervalo de `tokens`, que não depende do número de trabalhadores;
     - uma linha com as tasks de `owner`, por ID e título (o `boundary.sh` dá os títulos): o tempo delas não está na tabela, e a corrida para nelas (com `decide`, só nas `human`);
     - uma linha com as tasks de `unsized`: quantas, quais, e que não estão na tabela;
     - com `table` em `invalid`: o `agent_plans/_sizes.tsv` está malformado e foi ignorado, e vale a tabela padrão;
     - com algum nível em `corrected`: os números já levam o que as tasks concluídas gastaram de verdade;
     - sempre: a previsão conta só as tasks que já existem, e as subtasks criadas durante a corrida somam-se a ela.

     `owner` ou `unsized` vazio fica sem linha.
   - **Execução:** `workflow` (`run_workflow` via `<plugin>/skills/run/workflow.py` — recomendado para planos grandes com 6 ou mais tasks restantes, mantendo o loop fora da janela de contexto do LLM) ou `conversa` (`invoke_subagent` onda a onda na conversa — recomendado para planos curtos ou acompanhamento passo a passo). Sempre responder ao `{{AGENT_ASK_TOOL}}` antes de chamar `run_workflow`, pois workflows não podem perguntar ao dono.
   - **Paralelo:** quantos subagentes ao mesmo tempo — `2 (Recommended)`, `1`, `3`. Num plano largo (`shape` `wide` no `summary.sh`), o `Owns:` garante que as tasks que correm juntas não tocam os mesmos arquivos e o paralelo pode passar de 3: a sugestão é o menor entre `widest_layer` (a camada mais larga do plano, que o `summary.sh` calcula) e 16, no mínimo 1, e as opções são `<sugestão> (Recommended)` e, sem repetir, `1`, `2` e `3`. O dono pode baixar ou subir o número na resposta; 16 é o teto sugerido, o mesmo do Workflow do Claude Code. Num plano estreito, nunca mais de 3. **Com `forecast`,** o rótulo de cada opção leva o intervalo dela, porque há onde só o rótulo apareça: `2 (Recommended): 2 h 40 min a 5 h 50 min`. Uma opção com o mesmo intervalo de uma menor diz que não encurta o tempo: `3: 2 h 40 min a 5 h 50 min, não encurta em relação a 2`. A opção recomendada continua a ser a das regras acima, com uma exceção: quando ela tem o mesmo intervalo de uma opção menor, a recomendada passa a ser a menor opção com esse intervalo, e o briefing diz por quê.
   - **Isolamento (`Workspace`):** `inherit (Recommended)` (padrão seguro por `Repos:`, sem worktrees) ou `share` (um worktree isolado por trabalhador compartilhando o repositório local; permite paralelizar tasks do mesmo repo e integra commits na condutora). Incluir esta pergunta apenas quando `share` for elegível pelo passo 3; fora disso, assumir `inherit`.
   - **Decisões (`type: decision`):** `prepare (Recommended)` (levanta opções para o dono decidir no fim) ou `decide` (escolhe a recomendação e registra com `[autopilot]`).
   - **Revisor (`review_mode`, em `workflow`):** `por fase (Recommended)` (padrão em planos `full`, mapeado para `"phase"` — revisor multi-turno persistente por fase), `por task` (mapeado para `"task"` — revisa cada worker concluído com até 1 rodada de correção antes de integrar em `share`) ou `off` (padrão em planos `lean` — sem revisor automático).
   - **Agora:** se houver tasks `owner` livres agora, quais resolver antes de largar (multi-select, com última opção «Nenhuma agora — adiar para o fim»).
   Terminar o turno e esperar a resposta do dono.
5. Resolver ou adiar as tasks escolhidas em «Agora». Se o dono escolheu `share` com working tree sujo (`git status --short` não vazio), avisar para commitar ou limpar antes de seguir (sem `git add -A` nem descartar trabalho) ou confirmar troca para `inherit`.
6. Ler `<plugin>/skills/run/JOURNAL.md` e criar/atualizar o diário em `<pasta>/notes/run-<AAAA-MM-DD>.md` com `## Preflight` registrando `Paralelo`, `Workspace: inherit|share`, `Decisões`, `Revisão: off|phase|task` e o link `[condutora](conversation://<conversation-id>)` com o `Conversation ID:` da sessão atual. Se a tool MCP `pr_annotate_conversation` estiver disponível, chamá-la com `plan`, `pinned: true` e o `conversationId` da sessão atual (sem `taskId`) para rotular, agrupar e fixar a conversa da condutora. Numa corrida nova (não na retomada do passo 2), depois de escrito o `## Preflight`, rodar `sh <pasta>/task.sh timeline run-start --ref notes/run-<AAAA-MM-DD>.md`, com a data do diário.

## 2. Ciclo

Se o dono escolheu **`workflow`** no pré-voo (ou em planos grandes com 6 ou mais tasks alcançáveis após o pré-voo):

1. Chamar `run_workflow` uma vez com:
   - `ScriptPath`: `"<plugin>/skills/run/workflow.py"`
   - `Description`: `"Conduzir <pasta> em modo <inherit|share>"`
   - `Args`: objeto JSON com `plan_folder` (`"<pasta>"`), `plugin_root` (`"<plugin>"`), `parallel_limit` (número inteiro do pré-voo), `workspace_mode` (`"inherit"` ou `"share"`), `decision_mode` (`"prepare"` ou `"decide"`), `review_mode` (`"off"`, `"phase"` ou `"task"`, padrão `"phase"` em `full` e `"off"` em `lean`), e opcionalmente `smoke_command` (ex.: `["npm", "test"]` quando houver suíte de fumaça rápida para validar integrações concorrentes em `share`).
2. Encerrar o turno e aguardar a notificação do `run_workflow`. O script executa o loop determinístico fora do contexto do LLM (`summary.sh` → `task.sh claim <ID> --run`, ou sem o `--run` num plano abaixo de 27, + entrada inicial no `## Log` para compatibilidade com o hook `Stop` → `parallel` com `type_name="self"` e schema `finish`, isolando exceções com `try/except`, minerando erros via `await trajectory(...)` ao escalar uma única vez para `{{AGENT_TIER_SENIOR}}` ou investigar regressão de fumaça → revisor persistente por fase via `reviewer = agent(...)` com ciclo limitado `Worker → Reviewer → Fix` antes do `cherry-pick` em `share` no modo `"task"` ou ao fechar cada fase no modo `"phase"` → `map.sh` → entradas em `notes/run-*.md`). Em `decision_mode: "prepare"`, tasks `decision` (bem como `human` e bloqueadas) ficam na fronteira do dono sem serem lançadas; em `"decide"`, são lançadas normalmente.
3. Ao receber o resumo JSON do `run_workflow`: conferir eventuais `conflicts` (que podem ser resolvidos manualmente com o dono ou via `conflitos-de-merge` se triviais), `regressions`, `reviews`, `pauses`, `outside_owns`, `blocked_dirty_tree` e `waiting_on_owner`, e seguir para `3. Fecho`. O `workflow.py` aplica sozinho a **Pausa** descrita no passo 4 do modo `conversa`: lê o `contract_break` assim que o worker acaba (os outros ainda rodam), escreve o `.pause` direto no disco, relança cada pausada no início da onda em que o fix aparece `done` e põe em `waiting_on_owner` a pausa ainda aberta na parada.

Se o dono escolheu **`conversa`** (ou em retomada de corrida manual passo a passo), repetir até a condição de parada:

1. **Escolher.** Rodar `sh <plugin>/scripts/summary.sh <pasta>` e pegar até preencher as vagas (limite de paralelo menos trabalhadores ativos):
   - No modo `inherit`: pegar os primeiros IDs de `parallel` (evita `Repos:` compartilhados entre si e com tasks `in-progress`).
   - No modo `share`: pegar as primeiras tasks de `tasks[]` com `group` igual a `available` (já ordenadas por maior `unblocks`), **mesmo que compartilhem `Repos:`**.
   - Em ambos os modos, quando `Decisões` for `prepare` ou `decide`, incluir tasks `owner` de `type` `decision`.
   - Atualizar `update_focus` com o estado macro da onda (ex.: onda ativa e trabalhadores em execução) e `update_steps` refletindo as tasks da onda ativa (marcando múltiplas como `in_progress` em paralelo enquanto rodam, e as seguintes da fila imediata como `pending`).
2. **Reclamar e lançar**, uma a uma:
   - `sh <pasta>/task.sh claim <ID> --run` no workspace principal (num plano abaixo de 27, sem o `--run`, como em «A trava»; se recusar por outro motivo, anotar no diário e seguir para a próxima). No modo `share`, commitar esse `claim` localmente no branch ativo antes de criar o worktree para que o worker já enxergue `Status: in-progress` e o branch principal siga limpo para a integração (`git add <arquivo-da-task>` e `git commit -m "<plano>: claim <ID>"`, em chamadas separadas; se recusado pelo sistema de permissões, parar com `Waiting on owner:`).
   - Lançar subagente via `invoke_subagent`:
     - `TypeName`: `"research"` para tasks `type: research` que precisam da web; `"self"` para todas as outras (`code`, `prototype`, `decision`, `review`).
     - `Model`: pelo `tier` da task — `junior` → `{{AGENT_TIER_JUNIOR}}`, `mid` → `{{AGENT_TIER_MID}}`, `senior` (ou ausente) → `{{AGENT_TIER_SENIOR}}`.
     - `Role`: `<ID> Worker`
     - `Workspace`: `"inherit"` ou `"share"` (conforme `## Preflight`).
     - `Prompt`: o conteúdo de `<plugin>/skills/run/WORKER.md` abaixo da linha `---`, com `{{PLAN}}`, `{{FOLDER}}`, `{{PLUGIN}}`, `{{ID}}`, `{{DECISION_MODE}}`, `{{WORKSPACE_MODE}}` e `{{RESUME}}` preenchidos.
   - Registrar o lançamento no diário (guardando o `conversationId` retornado por `invoke_subagent` para gravar `[worker <ID>](conversation://<conversation-id>)` nas entradas e tabelas do diário).
3. **Esperar.** Encerrar o turno sem chamar mais ferramentas: o Antigravity acorda a condutora automaticamente quando cada subagente responder. Nunca fazer polling em loop.
4. **Recolher** cada relatório:
   - **No modo `share`, integrar entregas antes de conferir `Status: done`:**
     - Se `RESULT: COMPLETED` vier com `COMMITS:` vazio (`—`), não aceitar como concluída (o trabalho ficou fora do branch principal): registrar imprevisto no diário e relançar uma vez ou parar com `Waiting on owner:`.
     - Com hashes em `COMMITS:` (em `COMPLETED`, ou commits parciais válidos de `INTERRUPTED`/`BLOCKED`/`WAITING-ON-OWNER`), integrar localmente no branch ativo sem push: rodar `git cherry-pick <hash>` para cada commit em ordem cronológica (ou `git merge --no-ff <branch>` quando o worker reportar um branch dedicado do worktree).
     - Depois de um `cherry-pick` limpo, os commits têm hashes novos no branch ativo (`git log --format=%h%x20%s -n <quantos>` mostra-os): trocar por eles os hashes do worktree que o `## Log` da task cita, fazer commit do arquivo da task e usar os novos no diário. O `workflow.py` faz isso sozinho depois de cada integração. Integrar e conferir trabalho pronto é da condutora, nunca um pedido ao dono.
     - **Se houver conflito no `cherry-pick` ou `merge`:** inspecionar `git status --short` e os commits de origem (`git show <hash>`). Resolver **apenas** conflitos triviais/mecânicos dentro do escopo (como adições independentes no fim de `spec/decisions.md` ou imports adjacentes sem sobreposição lógica), preservando as duas intenções segundo `conflitos-de-merge` (`{{AGENT_PROJECT_SKILLS_DIR}}/conflitos-de-merge/SKILL.md` quando existir no projeto), validar testes afetados e concluir com `git add <arquivo>` e `git cherry-pick --continue` (ou `git commit`). Se houver qualquer ambiguidade de intenção ou falha nos testes pós-reconciliação, abortar com `git cherry-pick --abort` (ou `git merge --abort`), registrar o branch/hashes pendentes e arquivos em conflito no diário, atualizar o `## Log` da task com `Next step: Waiting on owner: resolver conflito e integrar <branch-ou-hashes>` e parar essa task sem relançar nem desbloquear dependentes.
     - Se houve integração concorrente (outro worker já integrou commits no branch enquanto esta task rodava), rodar os testes de fumaça da task ou do projeto após integrar; se falharem, registrar a regressão e os hashes no diário, gravar `Next step: Waiting on owner: investigar regressão após integrar <hashes>` no `## Log` da task e não lançar dependentes.
   - Conferir o cabeçalho da task no workspace principal com `read_file`: `RESULT: COMPLETED` exige `Status: done`.
   - Conferir `CANCELLED:` (se diferente de `—`): `Status: cancelled` + `Replaced by:`.
   - Rodar `sh <pasta>/map.sh`.
   - Registrar a entrada no diário (`### <HH:MM> <ID> - <RESULT>`) incluindo `[worker <ID>](conversation://<conversation-id>)` (com o `conversationId` retornado por `invoke_subagent`, também nas tabelas do diário quando houver).
   - Atualizar `update_steps` com o desfecho da task (`done` quando fechada, `failed` se bloqueada/interrompida em definitivo) e `update_focus` ao fechar a onda ou iniciar a próxima.
   - **Pausa** (`CONTRACT-BREAK:` e `OUTSIDE-OWNS:` diferentes de `—`), logo que o relatório chega, antes de esperar os outros workers:
     - `CONTRACT-BREAK: <fix> — affects: <IDs>`: as afetadas são os IDs do relatório unidos às tasks cujo `Blocked by:` cita a mãe do fix como item inteiro (`grep -l "^Blocked by:.*<mãe>" <pasta>/phase-*/*.md`; a mãe de `F1-03.1` é `F1-03`), sem o fix e a mãe. Cada afetada `in-progress` ganha o fix no `Blocked by:` e entra na linha `<fix> <IDs por vírgula> -` de `<pasta>/.pause` (uma linha por pausa; o hook avisa os workers da corrida, e cada um só para se a própria task está na lista). `ready` e `draft` ganham o fix no `Blocked by:`. Cada `done` ganha a subtask `<ID>.n`, `Type: review`, «reverificar <ID> contra o fix <fix>», com `Blocked by: <fix>, <ID>`, o `Owns:` da task copiado como está quando ela tem um (a task `done` não ocupa arquivo, então a reverificação não colide com nada e pode corrigir o que achar; o `<ID>` no `Blocked by:` é o caminho que o `map.sh` pede para a sobreposição; outra task que ainda sobrepõe sem caminho entra no `Blocked by:` da subtask quando está `done`, e senão os globs que a sobrepõem saem do `Owns:` da subtask) e `Role: verify` quando o plano usa `Role:`. Em `share`, commit dos arquivos do plano que mudaram, nomeando cada um.
     - `OUTSIDE-OWNS: <caminho> — <o que muda>`: cada pedido vira a subtask `<dona>.n` da task cujo `Owns:` cobre o caminho (ou da task `Role: assembly`), com `Owns:` no caminho pedido e o `Role:` da dona quando o plano usa `Role:`; sem dona, vai ao dono. A subtask só fica `Blocked by:` a dona quando a dona está `in-progress` e não espera quem pediu; se a dona não começou ou espera quem pediu (uma montagem), é a subtask que entra no `Blocked by:` da dona. Nunca deixar um ciclo: o `map.sh` o recusa. Quem não completou ganha a subtask no `Blocked by:` e fica pausado até ela fechar.
     - Quem relatou o `CONTRACT-BREAK:` e não devolveu `COMPLETED` também fica pausado pelo fix, mesmo sendo a mãe: o fix entra no `Blocked by:` da task dele (se o worker não o pôs), sem linha no `.pause`, porque o worker já parou. Não é relançado como falha e volta no fim da pausa.
     - A pausada que devolve qualquer coisa além de `COMPLETED` não é escalada: a entrada do diário tem «Espera do dono: —» e `paused until <fix> closes`. A que devolve `COMPLETED` não é relançada e ganha, por cada fix de contrato que a pausou, a subtask de reverificação de uma `done`, com `completed while paused by <fix>: reverify <subtask>`.
     - Quando o fix aparece `done` (em `share`, integrado), remover a linha dele do `.pause` (o arquivo some vazio) e relançar cada pausada em modo retomada, no `Model` que ela já tinha (o relançamento por pausa não gasta a escalada para `{{AGENT_TIER_SENIOR}}`), com `{{RESUME}}` acrescido de «O contrato mudou no commit <hash> (fix <ID>): releia <arquivos do commit> antes de seguir o `Next step:`». Em `share`, um worktree que a pausada deixou é rebaseado antes (`git -C <worktree> rebase --autostash <HEAD do branch ativo>`); um conflito é abortado e vai ao dono.
   - **Retomada / escalada:** se `RESULT: INTERRUPTED` fora de uma pausa (um `INTERRUPTED` com `CONTRACT-BREAK:` espera o fix, como acima), ou se `BLOCKED` sem ação em `WAITING-ON-OWNER:` numa task abaixo de `senior`, relançar uma vez em modo retomada escalando o `Model` para `{{AGENT_TIER_SENIOR}}`. Em `share`, integrar os commits parciais limpos ou copiar `NEXT-STEP` para o `## Log` (com commit do arquivo da task) antes de relançar, para o novo worktree não recomeçar do zero; com conflito pendente, não relançar. Segunda falha → `BLOCKED`.
   - `WAITING-ON-OWNER` e `BLOCKED` finais ficam `in-progress` com `Next step: Waiting on owner:` no `## Log` do workspace principal e saem desta corrida (em `share`, se a atualização do `## Log` não veio integrada por commit, gravá-la no arquivo da task no workspace principal para manter consistência com o hook `Stop`).

**Parada:** sem vagas preenchíveis e sem subagentes ativos (só restam tasks do dono, bloqueadas ou todas concluídas), ou quando o dono mandar parar.

## 3. Fecho

1. Rodar `sh <plugin>/scripts/summary.sh <pasta>` e `sh <plugin>/scripts/boundary.sh <pasta>`.
2. Escrever `## Closing` no diário (progresso antes/depois, **Para o dono**: decisões `[autopilot]`, tasks à espera do dono com ação concreta, commits por fazer push, eventuais branches/hashes de worktrees `share` com conflito pendente, e imprevistos) e remover qualquer `## Handoff` antigo do diário. Depois, `sh <pasta>/task.sh timeline run-end --ref notes/run-<AAAA-MM-DD>.md`, com o diário do `## Preflight`.
3. Chamar `show_run_summary` com `plan` para renderizar o card visual inline de fechamento no chat (progresso antes/depois, decisões `[autopilot]`, pendências do dono e telemetria local), e `show_plan_graph` se o dono pedir visão do grafo de dependências; se o painel estiver aberto (ou para destacar o plano atualizado ao dono), chamar `open_plan_relay` com `focusPlan` e `tab: "plans"` (e `focusTaskId` se houver uma task específica esperando o dono) para atualizar a visualização, e entregar o resumo final ao dono.
