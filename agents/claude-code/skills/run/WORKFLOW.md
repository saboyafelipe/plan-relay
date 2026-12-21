# Modo Workflow

Com a ferramenta `Workflow` na sessão, o ciclo da seção «2. Ciclo» do `<plugin>/skills/run/SKILL.md` roda num script que o plugin entrega, o `{{PLUGIN_NAME}}:autopilot`: a cada onda, um agente lê o estado, outro reclama as tasks, um trabalhador por task roda em paralelo, e o script confere cada relatório, relança e escala como a seção 2, com um revisor e um teste de fumaça que a condutora de subagentes não tem. O laço roda fora do contexto desta sessão. Esta sessão faz o que o script não pode: o pré-voo com o dono, o diário, a limpeza das worktrees, os commits e a mensagem ao dono.

O dono digitou `{{AGENT_PLUGIN_SKILL_PREFIX}}run`, e esta skill manda chamar `Workflow`: é o dono pedindo o workflow.

## Como se detecta e a reserva

- **Como se detecta.** Procurar `Workflow` entre as ferramentas da sessão, carregadas ou adiadas; adiada, carregar o esquema por `ToolSearch` (`select:Workflow`, passo 2 do pré-voo). Ausente: a condutora de subagentes da seção «2. Ciclo», sem perguntar, e o segundo cartão abaixo não entra.
- **Desligado.** O item `workflow-disabled` do `check.sh --json` (lido no passo 2 do pré-voo) com status `warning` quer dizer que o Workflow foi desligado pela variável ou pelas configurações: vale como ausente, mesmo que a ferramenta apareça. O briefing diz isso numa linha, com o `detail` do item, e o segundo cartão não entra.
- **Reserva.** Chamada de `Workflow` que falha ou é recusada, ou resultado com `stop` `bad-args`: dizer isso numa linha (na resposta e no `## Tasks`), não tentar de novo e seguir a seção «2. Ciclo» do `SKILL.md` nesta sessão, no mesmo passo, com as respostas do pré-voo já dadas.

## Pré-voo

1. **Espaço partilhado.** Numa raiz git, cada um na sua chamada: `git rev-parse --show-toplevel` (a raiz absoluta), `git branch --show-current` e `git status --porcelain`. O `share` só é elegível na branch `plan/<nome>` e sem mudança fora da pasta de topo do plano (`agent_plans/`). O script confere de novo antes da primeira onda e cai para `inherit`, dizendo por quê; nunca cria a branch nem faz stash.
2. **Briefing**, no texto do passo 3 do `SKILL.md` (com o `workflow-disabled` em `warning`, só a linha «Workflow: desligado (<detail>); o run usa o modo de subagentes» e nenhuma das linhas abaixo):
   - o modo: o script roda o laço fora do contexto desta sessão, com revisor e, no `share`, teste de fumaça depois de cada integração;
   - fora de auto mode, o app pode pedir aprovação a cada chamada de `Workflow`; a chamada depois de uma espera da janela de 5 h chega sem ninguém para aprovar;
   - o tamanho da corrida: cada onda lança um leitor e um agente de claim (no `share`, também um de worktrees, um de integração e um de verificação por task que deixou um comando para a raiz), um trabalhador por task e os revisores. O runtime roda até 16 agentes ao mesmo tempo por padrão (menos numa máquina com poucas CPUs), e só a variável `CLAUDE_CODE_WORKFLOW_MAX_CONCURRENT_AGENTS` muda esse teto; acima dele, os agentes esperam na fila, sem quebrar a corrida. A «Dynamic workflow size» do `/config` não é teto: é conselho para os workflows que o Claude escreve, e não precisa mudar para este script;
   - rodadas de correção: uma por revisão e por regressão do teste de fumaça.
3. **Segundo cartão.** Depois das respostas do primeiro, mais um `AskUserQuestion`, com as mesmas regras (rótulos que se bastam, de duas a quatro opções, pergunta com uma opção só não entra):
   - **Modo:** Workflow (recomendado) ou subagentes (seção «2. Ciclo», um subagente em background por task).
   - **Espaço,** só com o `share` elegível: `inherit` (recomendado: os trabalhadores na raiz, em paralelo só entre tasks sem repositório nem `Owns:` em comum) ou `share` (uma worktree por trabalhador, cortada de `plan/<nome>` em `<raiz>-worktrees/<nome>`, e os commits dela trazidos à raiz por cherry-pick na ordem em que os trabalhadores terminaram; a task só fecha depois disso). Quando as tasks `available` têm `repos` vazio e o paralelo é maior que 1, as opções são `share` (recomendado: cada trabalhador faz commit na própria worktree) e `inherit` (os trabalhadores dividem o checkout da raiz, com os riscos que a pergunta «Paralelo» do `SKILL.md` nomeia).
   - **Revisão:** `phase` (o revisor no fim de cada fase), `task` (cada task concluída, antes da integração) ou `off`; o recomendado é `off` num plano de `profile` `lean` e `phase` nos outros.
   - **Teste de fumaça,** só com o `share` elegível e quando o `README.md` do plano nomeia nas convenções as verificações do projeto: «nenhum» e até dois desses comandos, cada um numa linha, como roda a partir da raiz.

   As respostas vão para o cabeçalho do diário (`JOURNAL.md`). Escolhido o modo de subagentes, o resto do cartão não se aplica.

## A chamada

1. Ler o `<plugin>/skills/run/WORKER.md`: o texto abaixo da linha `---`, inteiro, é o `workerTemplate`.
2. `Workflow` com `name`: `{{PLUGIN_NAME}}:autopilot` e `args`:
   - `plan`: o `name` do `plan.json`;
   - `folder`: `<pasta>`;
   - `plugin`: `<plugin>`, por extenso;
   - `decisionMode`: `prepare` ou `decide`, a resposta (nunca um padrão);
   - `parallel`: a resposta de paralelo, um número;
   - `workerTemplate`: o texto do passo 1;
   - `window`: o limiar da janela de 5 h, um número; fora com o portão desligado ou sem dados;
   - `git`: `false` fora de uma raiz git; fora no resto;
   - `workspace`: `inherit` ou `share`;
   - `root`: a saída do `git rev-parse --show-toplevel`, exigida pelo `share`;
   - `reviewMode`: `off`, `phase` ou `task`;
   - `profile`: o `profile` do `plan.json`;
   - `maxReviewRounds`: `1`;
   - `smokeCommand`: o comando escolhido, só no `share`; fora com «nenhum».

   Nenhuma hora vai nos `args`: o script não tem relógio, e as horas do diário vêm dos agentes dele.
3. A chamada volta na hora, com o ID da corrida (`wf_…`). Gravá-lo no cabeçalho do diário, terminar a resposta e esperar a notificação com o resultado: nada de sondar nem de lançar `Agent`. O dono acompanha a corrida em `/workflows`.

**A sessão e a linha do tempo** (a seção de mesmo nome do `SKILL.md`): o `run-start` e o `run-end` continuam da condutora, nos mesmos pontos do diário que no modo de subagentes, o passo 5 do pré-voo e o passo 2 do fecho. O agente de claim do script reclama com `--run` quando o `scripts_version` do resumo é 27 ou mais, e sem ele abaixo disso; não leva `--desktop-session`, que é da sessão da condutora e não do agente.

## O resultado

A notificação traz um objeto: `stop`, `journal` (textos na língua do plano), `entries`, `waitingOnOwner`, `refusedCommands`, `notes`, `reviews`, `regressions`, `rootChecks`, `conflicts`, `pauses`, `outsideOwns`, `workspace`, `worktrees` e `progress`.

1. **Diário.** Acrescentar cada texto de `journal` ao `## Tasks`, na ordem e tal como veio: as entradas de task na forma do `JOURNAL.md` e as notas de revisão e de teste de fumaça (`#### <HH:MM> …`). Cada linha de `notes` vai para os imprevistos do fecho; um `workspace` diferente do pedido é um deles, com a razão que as notas dão.
2. **Canceladas.** O script confere cada `COMPLETED` contra o cabeçalho, mas não vê as tasks canceladas. Para cada entrada com «Canceladas:» diferente de `—`, `Read` do cabeçalho da cancelada: `Status: cancelled` e `Replaced by:` com a substituta. Senão é imprevisto, como no passo 5 da seção 2.
3. **Recusas.** Cada item de `refusedCommands` segue a seção «Recusas de permissão» do `SKILL.md`.
4. **Pausa.** O script já a fez; a condutora só a relata. Um trabalhador que devolve `CONTRACT-BREAK: <fix> — affects: <IDs>` ganha, assim que acaba e enquanto os outros ainda rodam, um agente que põe o fix no `Blocked by:` das tasks em andamento que dependem do contrato (pelas arestas da task a que o fix pertence, unidas à lista do trabalhador), escreve a linha `<fix> <IDs> -` em `<pasta>/.pause` (o hook do plugin a transforma num aviso de pausa para todo trabalhador, e o de uma task listada para no seu `Next step:`) e cria, para cada `done`, a subtask `<ID>.n` do tipo `review` «reverificar contra o fix <fix>», bloqueada pelo fix e pela própria task e com o `Owns:` dela. O trabalhador que relatou e não completou também espera pelo fix, com ele no `Blocked by:` e sem linha no `.pause`: não é relançado como falha nem escalado. Uma pausada que acaba não é relançada nem parada; a que completa ganha a mesma subtask de reverificação de uma `done`. Quando o fix sai do resumo (fechado e, no `share`, integrado), um agente faz o rebase das worktrees das pausadas sobre `plan/<nome>` (`share`; um conflito vai ao trabalhador de rebase sênior), remove a linha do `.pause` (o arquivo some quando fica vazio) e o script relança cada uma com «O contrato mudou no commit <hash> (fix <ID>): releia <arquivos> antes de seguir o `Next step:`»; esse relançamento não gasta a escalada para sênior. Cada pedido de `OUTSIDE-OWNS:` vira uma subtask da task cujo `Owns:` cobre o caminho, ou da task com `Role: assembly`; um trabalhador que não completou espera por ela do mesmo jeito, sem linha no `.pause`. `pauses` (fix, tipo, quem achou, IDs pausados, subtasks de reverificação, estado `open`, `resumed`, `stuck` ou `none`) e `outsideOwns` (um item por pedido, com a subtask) vão para os imprevistos do fecho, uma linha cada. Uma pausa ainda `open` ou `stuck` na parada mantém a linha no `.pause` e vem em `waitingOnOwner`: a condutora não remove a linha nem relança as tasks por conta própria.
5. **Parada.** Pelo valor de `stop`:

- `idle` — nada mais para lançar: o fecho. Antes de parar assim, o script procura ciclos de `Blocked by:` entre as tasks abertas e, para cada um, um agente corta uma aresta (primeiro a de uma subtask que espera a própria mãe) e a onda lê o estado de novo; um ciclo sem aresta que a corrida possa cortar vai para `waitingOnOwner`, e os cortes vão para `notes`.
- `window` — a janela de 5 h chegou ao limiar: `sh <plugin>/scripts/window.sh --wait` com `run_in_background: true`, a espera no diário, e quando acabar uma chamada nova (passo 2 de «A chamada») com os mesmos `args`, sem `resumeFromRunId`: uma corrida retomada devolveria a mesma parada.
- `max-waves` — o limite de ondas: o fecho, e o «Para o dono» diz para conduzir o plano de novo.
- `bad-args` — a chamada saiu errada: a reserva acima, com os problemas das `notes` no diário.
- `reader-failed` — o agente que lê o estado não respondeu: o fecho, com a nota.
- `claim-failed` — o agente de claim não respondeu: o fecho, com a nota.
- `integrate-failed` — a integração parou, e a raiz pode ter ficado no meio de um cherry-pick: `git status --porcelain` uma vez, e o fecho diz ao dono o que a nota manda conferir. A condutora não aborta nem resolve.
- `smoke-regression` — o teste de fumaça ainda falha depois das rodadas de correção: o fecho, e o «Para o dono» diz para corrigir a regressão em `plan/<nome>` (a nota traz a saída).

6. **Limpeza** (`share`). Para cada item de `worktrees` com `removable` em `true`, cada comando na sua chamada: `git worktree remove <path>` e depois `git branch -D <branch>` (depois de um cherry-pick a branch nunca está mesclada, e o `-d` recusa). Nunca as outras: cada uma vai para o «Para o dono» do fecho com o `state`, o `path` e a `branch`. Em `share` o trabalhador não fecha a task: quem a fecha é a integração, depois do cherry-pick, e a cada cherry-pick o `## Log` da task passa a citar o hash de `plan/<nome>`. Um item do `Done when` que o trabalhador não pôde provar na worktree não para a task: ele devolve o comando em `rootChecks`, e o script roda-o na raiz depois de integrar, marca os itens e fecha; um comando que falha ganha um trabalhador de correção antes de a task parar (`rootChecks` do resultado diz o que rodou e em que rodada passou). Um cherry-pick que dá conflito também não para a task: um trabalhador sênior faz o rebase da branch dela sobre `plan/<nome>`, na worktree, juntando os dois lados, e a integração roda de novo (`conflicts` do resultado diz os arquivos, se resolveu e em que rodada). Integrar e conferir trabalho pronto nunca vai para o dono. Uma task em `conflict` é a que o rebase não resolveu, porque os dois lados querem coisas que não cabem juntas ou porque as rodadas acabaram: continua `in-progress`, e o «Para o dono» traz o motivo que o trabalhador deu, que é a decisão a tomar, e a branch. Uma task em `conflict` ou `unclosed` fica com o `Next step: Waiting on owner:` que o trabalhador deixou: depois da decisão do dono, integra-se a branch (`git log --reverse plan/<nome>..<branch>` dá os commits do cherry-pick) e roda-se `sh <pasta>/task.sh close <ID>`. Uma task em `unverified` já está integrada, mas um comando da raiz ainda falha depois da rodada de correção: continua `in-progress`, e o «Para o dono» traz o comando que falha e o `task.sh close`, sem cherry-pick. O «Para o dono» diz isso, nunca `task.sh reopen`, que só desfaz uma desistência. Um comando recusado vai para o «Para o dono» com o comando exato.
7. **Fecho:** seção «3. Fecho» do `SKILL.md`. No `share` os trabalhadores não fazem commit dos arquivos do plano: no passo 3, salvo se o `git check-ignore -q` disse que o plano está ignorado, `git status --porcelain <pasta>` dá os arquivos do plano que esta corrida mudou, e eles vão no commit do diário, cada um nomeado no `git add`.

## Retomada

O diário sem `## Closing` e com `Modo: Workflow (<ID da corrida>)` no `## Preflight` é uma corrida no modo Workflow. No passo 2 do pré-voo, onde o `run.open` manda a corrida direto ao passo 5:

- **Esta conversa tem a chamada de `Workflow` desse ID** (a mesma sessão, também depois de `claude --resume`): `Workflow` com `resumeFromRunId` nesse ID e os mesmos `args`. Os agentes já concluídos devolvem o resultado guardado, e só o resto roda.
- **Senão,** uma corrida nova, pelo passo 1 de «A chamada»: os cabeçalhos das tasks vencem o que a corrida antiga guardou. As entradas da corrida antiga não chegaram ao diário; uma linha no `## Tasks` diz isso e que elas estão no `## Log` de cada task. As tasks que ela deixou `in-progress` aparecem no briefing como em andamento de outra sessão.

## Sessão por task

O modo Workflow também não abre uma sessão do app por task: o trabalhador é um `agent()` do script, que devolve o relatório numa forma fixa para o script conferir, relançar ou escalar. Uma sessão separada devolve só um resumo.

## Bastão

Aviso de contexto enquanto o workflow roda: esperar a notificação, escrever o diário e só então seguir a seção «Bastão» do `SKILL.md`. Não há trabalhador desta sessão para esperar, e o ID da corrida fica no cabeçalho do diário.
