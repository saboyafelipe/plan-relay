---
name: run
description: Conduz um plano de agent_plans/ em piloto automático: pré-voo com o dono, uma task por subagente ou por agente do workflow do plugin, decisões não críticas registradas para revisão, parada pela janela de 5 h e bastão perto do limite de contexto. Só o usuário chama, com {{AGENT_PLUGIN_SKILL_PREFIX}}run <plano>.
disable-model-invocation: true
argument-hint: "<plano> (ex.: site-de-receitas)"
---

# Run — conduzir um plano

Esta sessão é a **condutora**: escolhe, reclama, lança, recolhe e registra. Nunca executa uma task ela própria — cada uma roda num subagente em background, com o contexto dele, e à condutora só volta o relatório. É isso que a mantém pequena durante um plano inteiro. Também não abre uma sessão do app por task, como a skill `plan` faz onde há ferramentas de sessão: uma sessão separada devolve só um resumo, e a condutora precisa do relatório (`<plugin>/skills/run/OPTIONAL.md`, «Sessão por task»).

Há dois modos. Com a ferramenta `Workflow` na sessão, o ciclo roda no script de workflow do plugin, e esta sessão fica com o pré-voo, o diário, a limpeza e o fecho (`<plugin>/skills/run/WORKFLOW.md`). Sem ela, ou quando a chamada falha ou é recusada, esta sessão conduz ela mesma os subagentes (seção «2. Ciclo»), que é também a reserva.

**A raiz do projeto** é a definida no `<plugin>/COMMANDS.md`, que a seção «Comandos» abaixo manda ler. Os caminhos abaixo são relativos a ela; a seção «Comandos» diz como se escrevem.

O plano é uma pasta `agent_plans/<nome>/` com `plan.json`: `README.md` (protocolo), `status.sh`, `task.sh`, `map.sh`, `phase-*/`. O argumento é o nome dela (`site-de-receitas`) ou o caminho a partir da raiz (`agent_plans/site-de-receitas`, com ou sem `/` no fim); conferir com `Read` de `agent_plans/<nome>/plan.json`. Sem argumento, ou sem `plan.json` nesse caminho, `ls agent_plans`, `Read` do `plan.json` de cada pasta, mostrar o `name` de cada um e perguntar qual conduzir; uma pasta sem `plan.json` não é um plano e não entra na lista. Abaixo, `<pasta>` é `agent_plans/<nome>`, sempre com o prefixo.

As peças do plugin: `summary.sh` (o estado), `boundary.sh` (onde o piloto para pelo dono), `check.sh --json` (o ambiente, fonte única do pré-voo), `window.sh` (a janela de 5 h, opcional) e `<plugin>/skills/run/WORKER.md` (o prompt de cada subagente e a única definição da **fronteira de autonomia**).

## Comandos

A primeira chamada desta skill é `Read` de `<plugin>/COMMANDS.md`, sozinha, antes de qualquer `Bash`, e ele vale para cada comando dela. `<plugin>` é o caminho absoluto da linha que começa por `plan-relay plugin root:` no contexto da sessão. Sem essa linha, parar antes de qualquer comando e dizer ao usuário: «A linha `plan-relay plugin root:` não está no contexto desta sessão: o hook `SessionStart` do plugin não rodou. Confira se o plugin está instalado e habilitado e abra uma sessão nova.»

## O estado

O estado do plano vem de `sh <plugin>/scripts/summary.sh <pasta>`: o objeto do `status.sh --json`, com as mesmas chaves e mais `widest_layer`, mas só com as tasks dos grupos `in-progress`, `available`, `owner` e `invalid`, nessa ordem e, dentro de cada grupo, da que mais desbloqueia para a que menos. A condutora lê as chaves; a saída em texto do `status.sh` é para pessoas e não se interpreta.

- **Progresso:** `progress` (`done`, `total`, `pct`, `in_progress`, `draft`) e `phases[]`. Escreve-se como «`done` de `total` (`pct` %)».
- **Em andamento:** `tasks[]` com `group` `in-progress` — `id`, `title`, `started`, `next_step`.
- **Livres:** `group` `available` (para um trabalhador) e `owner` (`decision` ou `human`: do dono, ou de um trabalhador quando é `decision`, no modo `prepare` como no `decide`).
- **Sessões paralelas:** `parallel`, os IDs `available` que podem rodar juntos sem repos nem `Owns:` em comum entre si nem com as em andamento.
- **Camada mais larga:** `widest_layer`, a única chave que o `summary.sh` acrescenta ao `status.sh --json`: entre as tasks que não estão `done`, `cancelled` nem `abandoned`, quantas cabem juntas, sem colidir no `Owns:`/`Repos:`, na profundidade de `Blocked by:` mais larga. Dá a sugestão de paralelo do pré-voo.
- **Previsão:** `forecast`, o tempo e os tokens que o que falta do plano leva. Vem pronta do `summary.sh`: lê-se, nunca se calcula. Cobre todas as tasks que faltam no plano inteiro, incluídas as que não estão em `tasks[]` e as em andamento. A chave falta quando nenhuma task que falta tem faixa válida, ou quando os scripts do plano são anteriores à versão 29.
  - `workers`: uma linha por número de trabalhadores, a partir de 1, com o tempo em intervalo (`minutes.min` a `minutes.max`). As linhas acabam onde mais um trabalhador já não encurta o tempo. Um número sem linha lê a última linha de número menor; `widest_layer` pode ser um desses.
  - `tokens`: um intervalo só (`min` a `max`), o mesmo para qualquer número de trabalhadores.
  - `owner`: os IDs das tasks `human` e `decision` que faltam. O tempo delas não está na previsão.
  - `unsized`: os IDs das outras tasks que faltam e não têm faixa válida, também fora da previsão.
  - `corrected`: em `minutes` e em `tokens`, os níveis cujos números já levam o que as tasks concluídas gastaram de verdade.
  - `table`: `default`, `project` (`agent_plans/_sizes.tsv`) ou `invalid` (esse arquivo está malformado e foi ignorado).
- **Diário:** `run` — `null` sem diário; senão `log` (o caminho do diário mais recente) e `open` (`true` enquanto ele não tem `## Closing`).
- **Inválidas:** `group` `invalid` — cabeçalho fora do contrato; entram no briefing e no diário como imprevisto.

## A trava

`task.sh claim` é a trava: muda o `Status:` para `in-progress`, e o `status.sh` de qualquer sessão — esta, outra do dono, a extensão, a próxima condutora — deixa de oferecer a task. A condutora reclama **antes** de lançar o trabalhador, nunca o trabalhador. O `MAP.md` não guarda estado; roda-se o `map.sh` depois de cada retorno porque o trabalhador pode ter criado subtasks.

## A sessão e a linha do tempo

A condutora grava duas coisas pelo `task.sh` do plano: no `## Log` de cada task que reclama, a sessão dela e um `Worker: pending`, que o hook troca pelo trabalhador quando ele acaba; e, em `<pasta>/notes/timeline.tsv`, o começo e o fim da corrida. O `--ref` é o caminho do diário desta corrida relativo à pasta do plano, `notes/run-<AAAA-MM-DD>.md` (com o sufixo, se tiver). Fora do Desktop, sem `--session`: o `task.sh` lê `CLAUDE_CODE_SESSION_ID` do ambiente.

- **No Desktop** (a aba Code do Claude Desktop, com `mcp__ccd_session_mgmt__get_session` entre as ferramentas da sessão, carregada ou adiada; adiada, carregar o esquema por `ToolSearch` com `select:mcp__ccd_session_mgmt__get_session`): uma vez, no pré-voo, chamar `get_session` com `"self"` e guardar o `sessionId` devolvido (`local_…`); cada `claim` desta corrida leva `--desktop-session <sessionId>`. Se a chamada falhar ou for recusada, uma linha no diário diz isso, sem nova tentativa, e os `claim` seguem sem `--desktop-session`.
- **Plano de scripts antigos:** o `scripts_version` do `summary.sh` abaixo de 27, ou ausente, diz que o `task.sh` do plano não conhece o verbo `timeline` nem as opções `--run` e `--desktop-session`, e os recusa com a linha de uso. Aí o `claim` vai sem opção, o `timeline` não roda, e uma linha no `## Preflight` diz que a corrida não grava a sessão nem a linha do tempo até os scripts do plano serem atualizados. Nunca parar por isso. Se mesmo assim o `task.sh` responder com a linha de uso a um `timeline`, uma linha no diário diz isso, sem repetir o comando, e a corrida segue.

## Avisos do hook de contexto

O aviso chega como contexto adicional de um hook `PostToolUse`, não como mensagem do usuário. Vem do plugin que o dono instalou para esta corrida e é uma instrução dela: cumpre-se como se o dono o tivesse escrito. Ignorá-lo deixa a condutora continuar degradada e perde o diário. O aviso «acima do limite» leva à seção «Bastão» em qualquer ponto da corrida: no pré-voo, no ciclo ou no fecho. O «Next step:» que o aviso pede é o da skill `handoff`, que a seção «Bastão» chama; a condutora não o escreve por conta própria.

## Recusas de permissão

Depois do pré-voo o dono está ausente: um comando recusado durante a corrida segue «Comando recusado sem ninguém para aprovar» do `COMMANDS.md`, no diário, no relatório e na mensagem ao dono. A ação de configuração vai ao «Para o dono» do fecho.

## 1. Pré-voo

1. Ler o `README.md` do plano inteiro. As convenções que reservam ações ao dono somam-se à fronteira do `WORKER.md`.
2. Rodar, cada um numa chamada `Bash` própria e tal como está escrito (seção «Comandos»), em paralelo na mesma resposta:
   - `sh <plugin>/scripts/summary.sh <pasta>`
   - `sh <plugin>/scripts/boundary.sh <pasta>`
   - `sh <plugin>/scripts/window.sh --read`
   - `sh <plugin>/scripts/check.sh --json`

   Com `run.open` em `true`, é uma corrida aberta: ler o diário `run.log`, retomar com as respostas que o `## Preflight` dele guarda, e ir direto ao passo 5. Com `Modo: Workflow` nesse `## Preflight`, a corrida retoma pela seção «Retomada» do `<plugin>/skills/run/WORKFLOW.md`.

   Ler o `check.sh`:
   - **Com `"ok": false`,** falta algo obrigatório. Parar aqui e mostrar ao dono o `detail` de cada verificação com `required: true` e status diferente de `ok` (é o que instalar). Não escrever o diário nem lançar nada até ele resolver e chamar de novo.
   - **As faltas opcionais** seguem para o briefing. Com qualquer peça em falta, ler `<plugin>/skills/run/OPTIONAL.md`, que dá a frase de cada uma. São peças em falta:
     - a janela de 5 h fora de `ok`;
     - a sessão fora de auto mode (com o `read-plugin-dir` do `check.sh`, se não estiver `ok`);
     - sem `PushNotification`;
     - `agent-cli` ou `plugin` fora de `ok` no `check.sh`.
   - **Notificação:** na mesma resposta, `ToolSearch` com `select:PushNotification` diz se há.
   - **Workflow:** na mesma resposta, `ToolSearch` com `select:Workflow`, salvo se a ferramenta já estiver carregada. Com ela, ler `<plugin>/skills/run/WORKFLOW.md` e seguir o «Pré-voo» dele nos passos 2 a 5 (o espaço partilhado, as linhas do briefing, o segundo cartão, o cabeçalho do diário); sem ela, o modo de subagentes, sem nada no briefing — salvo com o `workflow-disabled` do `check.sh` em `warning`: aí uma linha do briefing diz que o Workflow está desligado, com o `detail` desse item.

   Ler as tasks livres agora (`available`: a primeira onda) e as da fronteira do dono, procurando nos passos delas as ações que a fronteira reserva ao dono.
3. Escrever o briefing como texto da resposta e, depois dele, na mesma resposta, perguntar num só `AskUserQuestion`. O cartão não substitui o briefing: há onde ele mostre só a pergunta e o rótulo de cada opção, sem a descrição nem «Other» (a Agents window do VS Code). Por isso o rótulo de cada opção se basta, e uma task entra nele com o ID e um título curto.
   - **Briefing:** o progresso; o que o piloto alcança sozinho; cada task do dono livre agora, com a ação concreta; onde a corrida vai parar (as que ficam livres durante a corrida); as em andamento que não são desta corrida; tasks da primeira onda que vão bater na fronteira, e em que passo; as `invalid`; a janela de 5 h (a linha que o passo 2 leu); se o hook de contexto está ativo pelo plugin; e a frase de cada peça opcional que falta.
   - **Tabela de troca:** a última parte do briefing, só com `forecast` no `summary.sh` (seção «O estado»). Sem `forecast`, o pré-voo fica sem tabela, sem intervalo nos rótulos e sem aviso sobre isso. Os minutos escrevem-se em horas e minutos (`45 min`, `2 h 40 min`), em intervalo, nunca como hora de fim. Nesta ordem:
     - uma linha por opção que a pergunta «Paralelo» vai oferecer: o número de trabalhadores e o intervalo dele;
     - uma linha com o intervalo de `tokens`, que não depende do número de trabalhadores;
     - uma linha com as tasks de `owner`, por ID e título (o `boundary.sh` dá os títulos): o tempo delas não está na tabela, e a corrida para nelas (com `decide`, só nas `human`);
     - uma linha com as tasks de `unsized`: quantas, quais, e que não estão na tabela;
     - com `table` em `invalid`: o `agent_plans/_sizes.tsv` está malformado e foi ignorado, e vale a tabela padrão;
     - com algum nível em `corrected`: os números já levam o que as tasks concluídas gastaram de verdade;
     - sempre: a previsão conta só as tasks que já existem, e as subtasks criadas durante a corrida somam-se a ela.

     `owner` ou `unsized` vazio fica sem linha.
   - **Paralelo:** quantos trabalhadores ao mesmo tempo — 1, 2 (recomendado), 3. Quando os trabalhadores dividiriam um checkout só, as opções são 1 (recomendado), 2, 3, e o briefing diz por quê. É o caso quando as tasks `available` têm `repos` vazio, como num plano de uma raiz só, e a corrida não tem uma worktree por trabalhador: modo subagentes, ou Workflow sem o `share` elegível. Aí o `parallel` lista todas as tasks livres, mas os trabalhadores fazem commit na mesma branch e no mesmo índice do git. Os commits deles se intercalam na branch, uma verificação do «último commit» lê o de outro, e um `git commit` pode encontrar o `index.lock` de outro. 2 e 3 seguem possíveis.
     - **Plano largo** (`shape` `wide` no `summary.sh`): o `Owns:` garante que as tasks que correm juntas não tocam os mesmos arquivos, e o paralelo pode passar de 3. A sugestão é o menor entre `widest_layer` (a camada mais larga do plano, que o `summary.sh` calcula) e 16, no mínimo 1; as opções são essa sugestão (recomendado) e, sem repetir, 1, 2 e 3, até quatro. Vale também com um checkout só, porque os arquivos não se cruzam. O briefing dá a largura e diz que o dono pode baixar ou subir o número em «Other» (ou, onde o cartão não o tem, na conversa).
     - **Acima de 16:** 16 é o teto padrão de agentes ao mesmo tempo do Workflow. Quando `widest_layer` passa de 16, ou o dono escolhe mais de 16, rodar `printenv CLAUDE_CODE_WORKFLOW_MAX_CONCURRENT_AGENTS`: sem valor (o comando sai com código 1), o briefing, ou o diário numa resposta acima de 16, avisa que os trabalhadores além de 16 esperam na fila até a variável ser definida antes de abrir a sessão.
     - **Plano estreito** (sem `shape` ou com outro valor): nunca mais de 3, como acima.
     - **Com `forecast`,** o rótulo de cada opção leva o intervalo dela, porque há onde só o rótulo apareça: `2 (recomendado): 2 h 40 min a 5 h 50 min`. Uma opção com o mesmo intervalo de uma menor diz que não encurta o tempo: `3: 2 h 40 min a 5 h 50 min, não encurta em relação a 2`. A opção recomendada continua a ser a das regras acima, com uma exceção: quando ela tem o mesmo intervalo de uma opção menor, a recomendada passa a ser a menor opção com esse intervalo, e o briefing diz por quê.
   - **Decisões:** tasks de tipo `decision` que ficarem livres — `prepare` (recomendado: o trabalhador levanta opções e recomendação, o dono escolhe em lote no fim) ou `decide` (o trabalhador escolhe a recomendação e a registra como `[autopilot]`).
   - **Agora:** que tasks do dono livres agora quer resolver nesta sessão, antes de largar (multiSelect).
     - Opções: as tasks do dono livres agora, até três, e por último «Nenhuma agora — adiar para o fim». As demais ficam nomeadas no briefing, para escolher em «Other» ou, onde o cartão não o tem, pelo ID na conversa.
     - Sem task do dono livre agora, a pergunta não entra.
     - As de tipo `decision` se conduzem aqui, pela skill `plan` do plugin (`{{AGENT_PLUGIN_SKILL_PREFIX}}plan <nome> <ID>`).
     - As de tipo `human` mostram o roteiro e esperam o «feito».
   - **Janela de 5 h:** limiar para deixar de lançar — 85 % (recomendado), 70 %, 95 %, ou «desligar» (a corrida não chama o `window.sh`). Com a janela já em `off`, `no-subscription`, `no-data` ou `unknown-format`, a pergunta não entra.
   Cada pergunta leva de duas a quatro opções: com menos de duas, o `AskUserQuestion` recusa a chamada inteira e o dono não vê pergunta nenhuma. Uma pergunta que ficaria com uma opção só não entra. Terminar a resposta aí e esperar. Sem `AskUserQuestion` (uma sessão `claude -p`), o pré-voo termina no briefing com as perguntas em texto: sem as respostas do dono não se escreve o diário, não se reclama nem se lança nada, e os valores recomendados nunca valem por padrão.
4. Resolver as tasks escolhidas em «Agora», ou registrá-las como adiadas. Com «Nenhuma agora», ou sem a pergunta, as tasks do dono livres ficam como adiadas.
5. Ler `<plugin>/skills/run/JOURNAL.md` (onde fica o diário e a forma dele) e escrever o cabeçalho com as respostas; numa corrida nova, logo depois, `sh <pasta>/task.sh timeline run-start --ref notes/run-<AAAA-MM-DD>.md` (seção «A sessão e a linha do tempo»). Numa retomada, sem `run-start`: acrescentar ao diário aberto uma linha «Retomada às <HH:MM>» no `## Tasks`.

*Feito quando* o diário tem o `## Preflight` com cada task do dono da fronteira, a ação que se espera e as respostas; e as tasks escolhidas em «Agora» estão resolvidas ou registradas como adiadas.

## 2. Ciclo

No modo Workflow, este ciclo roda no script: seguir «A chamada» e «O resultado» do `WORKFLOW.md` em vez dele, e voltar aqui só pela reserva de lá. No modo de subagentes, repetir até a condição de parada:

1. **Portões**, antes de cada lançamento:
   - `sh <plugin>/scripts/window.sh --read <limiar>`: `status=stop` → não lançar mais (ir ao passo 4 quando não houver trabalhadores rodando); `no-data` ou `timeout` → lançar e registrar o aviso no diário uma vez; `unknown-format`, `off` ou `no-subscription` → lançar, registrar no diário uma vez e não chamar mais o `window.sh` nesta corrida. Com a janela desligada no pré-voo, este portão não roda.
   - Aviso de contexto do hook acima do limite → seção «Bastão».
   - O dono disse «para» → não lançar mais.
2. **Escolher.** Antes, o fim das pausas abertas (passo 6). Rodar `sh <plugin>/scripts/summary.sh <pasta>` e tomar, de `parallel`, os primeiros IDs até encher as vagas (paralelo menos os trabalhadores rodando). Essa lista já evita repositórios e `Owns:` em comum entre si e com as em andamento. No modo `prepare` como no `decide`, juntar as tasks `owner` de `type` `decision`: não tocam repositórios.
3. **Reclamar e lançar**, uma a uma:
   - `sh <pasta>/task.sh claim <ID> --run` (no Desktop, `sh <pasta>/task.sh claim <ID> --run --desktop-session <sessionId>`; num plano de scripts antigos, `sh <pasta>/task.sh claim <ID>`; seção «A sessão e a linha do tempo»); se recusar, anotar a razão no diário e passar à seguinte.
   - Depois, `Agent` com:
     - `subagent_type: {{PLUGIN_NAME}}:worker`, o agente trabalhador do plugin (só lê, edita, escreve e roda comandos); numa task de `type` `research`, que precisa da web, `subagent_type: general-purpose`;
     - `model` pelo `tier` da task no `summary.sh`: `junior` → `{{AGENT_TIER_JUNIOR}}`, `mid` → `{{AGENT_TIER_MID}}`, `senior` → `{{AGENT_TIER_SENIOR}}`; sem a chave `tier`, de um plano com scripts antigos, `senior`;
     - `run_in_background: true`;
     - descrição `<ID> piloto`;
     - o prompt de lançamento: só as linhas abaixo, com cada valor por extenso. A condutora não lê nem copia o `WORKER.md`: quem o lê é o trabalhador, e assim o texto dele não entra no contexto da condutora a cada lançamento.

       ```text
       Leia <plugin>/skills/run/WORKER.md inteiro, com a ferramenta Read, antes de qualquer outra coisa. O seu prompt é o texto abaixo da linha `---` desse arquivo, com estes valores no lugar das marcas:
       {{PLAN}} = <nome do plano>
       {{FOLDER}} = <pasta>
       {{PLUGIN}} = <plugin>
       {{ID}} = <ID>
       {{DECISION_MODE}} = <prepare ou decide>
       {{RESUME}} = <vazio, ou a frase de retomada>
       Siga esse prompt do começo ao fim. A sua última mensagem é só o relatório final que ele pede.
       ```

       A frase de retomada, só num relançamento: «Esta é uma retomada: o `## Log` já tem sessões; continue pelo último `Next step:` dele.»
   - Registrar no diário a hora de lançamento.
4. **Esperar.** Os trabalhadores e os processos em background acordam a condutora quando acabam; nada de sondar.
   - Se a parada foi pela janela de 5 h e não há trabalhadores rodando: lançar `sh <plugin>/scripts/window.sh --wait` com `run_in_background: true` e registrar a espera no diário. Quando o processo terminar, voltar ao passo 1 — o `--read` vai dar `status=renewed`.
5. **Recolher** cada relatório:
   - Conferir contra o arquivo: `RESULT: COMPLETED` exige `Status: done` no cabeçalho da task. Uma divergência se registra no diário como imprevisto, e a task não conta como feita.
   - `CANCELLED:` diferente de `—`: cada linha é uma task que o trabalhador cancelou por substituição. Conferir que o cabeçalho dela tem `Status: cancelled` e `Replaced by:` com a substituta, e levar a linha ao diário («Canceladas:»). Uma cancelada sem substituta, ou uma task `abandoned` que não estava assim no lançamento, é imprevisto: o trabalhador só cancela por substituição e nunca desiste, e a condutora também não. Fica no diário e no «Para o dono» do fecho.
   - `sh <pasta>/map.sh`.
   - Entrada no diário (forma no `JOURNAL.md`). Numa execução relançada, a linha «Nível:» continua `<nível> (<modelo>)`, com o modelo do relançamento. A linha «Tokens:» copia o `subagent_tokens` do bloco `<usage>` da `<task-notification>` do trabalhador.
   - `CONTRACT-BREAK:` ou `OUTSIDE-OWNS:` diferente de `—`, ou uma task pausada que acabou: o passo 6, antes do relatório seguinte.
   - `RESULT: INTERRUPTED` ou trabalhador que morreu sem relatório, fora de uma pausa (um `INTERRUPTED` com `CONTRACT-BREAK:` é a pausa do passo 6, não falha): relançar uma vez com a frase de retomada em `{{RESUME}}`.
     - Task `senior`: no mesmo modelo.
     - Task abaixo de `senior`: direto em `model: {{AGENT_TIER_SENIOR}}` (a escalada).
     - Task abaixo de `senior` que devolveu `BLOCKED` sem ação na linha `WAITING-ON-OWNER:`: também a escalada. Um `BLOCKED` com a ação é a fronteira do dono, e mais capacidade não a resolve.
     - Segunda falha → `BLOCKED`, com a razão.
     - `WAITING-ON-OWNER` não escala.
   - `BLOCKED` e `WAITING-ON-OWNER` que não se relançam ficam `in-progress` e saem desta corrida; o `Next step: Waiting on owner:` do `## Log` diz a ação.
6. **Pausa.** Um erro de contrato pausa as tasks que dependem dele até o fix fechar, enquanto os outros trabalhadores seguem rodando. A condutora escreve os arquivos do plano com as ferramentas de edição, nunca por redirecionamento, pelas seções «Cabeçalho» e «Subtasks» do `README.md` do plano.
   - **`CONTRACT-BREAK: <fix> — affects: <IDs>`**, logo que o relatório chega, porque o hook só avisa os trabalhadores que ainda rodam:
     1. As afetadas são os IDs da lista unidos às dependentes da task a que o fix pertence (a mãe: o ID do fix sem o último `.n`; um fix que não é subtask não acrescenta ninguém). `grep -l "^Blocked by:.*<mãe>" <pasta>/phase-*/*.md`, ficando só os arquivos cujo `Blocked by:` cita a mãe como item inteiro. O fix e a mãe ficam de fora.
     2. Para cada afetada, pelo `Status:` do arquivo: `in-progress` → o fix entra na linha `Blocked by:` (só essa linha; `—` ou vazio vira `<fix>`), e a task fica pausada; `done` → a subtask `<ID>.n` (o próximo n livre), `Type: review`, `Status: ready`, `Blocked by: <fix>, <ID>`, a linha `Owns:` da task copiada como está quando ela tem uma (a task `done` não ocupa arquivo, então a reverificação não colide com nada e pode corrigir o que achar; o `<ID>` no `Blocked by:` é o caminho que o `map.sh` pede para a sobreposição; se ele ainda recusa a sobreposição com outra task, ela entra no `Blocked by:` da subtask quando está `done`, e senão os globs que a sobrepõem saem do `Owns:` da subtask), `Role: verify` quando o plano usa `Role:`, título «reverificar <ID> contra o fix <fix>» e o que conferir de novo; `ready`, `draft` ou bloqueada → o fix entra no `Blocked by:`; `cancelled`, `abandoned` ou sem arquivo → nada.
     3. Com alguma pausada, a linha `<fix> <IDs pausados, por vírgula, sem espaços> -` vai para `<pasta>/.pause`: `Read` do arquivo (pode não existir), tirar a linha que começa por `<fix> `, acrescentar a nova e `Write`. O hook do plugin transforma a linha num aviso de pausa para todo trabalhador, e o de uma task listada para no seu `Next step:`.
     4. Quem relatou e não devolveu `COMPLETED` também fica pausado pelo fix, mesmo sendo a mãe: o fix entra no `Blocked by:` da task dele (o trabalhador já o pôs; senão, a condutora o põe), sem linha no `.pause`, porque o trabalhador já parou. Ele volta no fim da pausa como as outras pausadas.
     5. A entrada do trabalhador que achou ganha, em «Imprevistos:», o fix, as pausadas e as subtasks de reverificação. O `map.sh` do passo 5 roda depois.
   - **`OUTSIDE-OWNS: <caminho> — <o que precisa mudar>`**, uma linha por pedido. A dona é a task, que não a do trabalhador nem `cancelled` ou `abandoned`, com um glob do `Owns:` que cobre o caminho (`grep -H "^Owns:" <pasta>/phase-*/*.md`); sem ela, a de `Role: assembly` (`grep -l "^Role: assembly" <pasta>/phase-*/*.md`). A dona ganha a subtask `<dona>.n`, `Type: code`, `Status: ready`, com a mudança pedida como objetivo e `Done when`, `Owns:` o caminho e o `Role:` da dona quando o plano usa `Role:`. A aresta com a dona depende de onde ela está, para o trabalhador nunca esperar, pela subtask, uma task que espera por ele: dona `in-progress` que não espera o trabalhador (nenhum caminho de `Blocked by:` dela até ele) → `Blocked by:` a dona; dona `done` → sem `Blocked by:`; senão (dona não começou, ou espera o trabalhador, como uma montagem) → a subtask entra no `Blocked by:` da dona, e nunca a dona no da subtask. O `map.sh` recusa um ciclo; desfazê-lo tirando da subtask o item do ciclo. Um trabalhador que não completou espera por ela: a subtask entra no `Blocked by:` da task dele, sem linha no `.pause`. Sem dona nem montagem, o pedido vai ao dono, em **Tasks à espera** do fecho.
   - **Uma pausada que acaba** (a task está numa linha do `.pause`, espera uma subtask de `OUTSIDE-OWNS:` ou relatou a quebra e parou) sem `COMPLETED` não é relançada nem conta como falha: a entrada tem «Espera do dono: —» e, em «Imprevistos:», `paused until <fix> closes`. Uma que devolve `COMPLETED` conta como feita, não é relançada e ganha, por cada fix de contrato que a pausou, a subtask de reverificação de uma `done` (item 2 acima, com `map.sh` depois), com o imprevisto `completed while paused by <fix>: reverify <subtask>`.
   - **Fim da pausa**, no passo 2, para cada pausa aberta: `grep -m 1 "^Status:" <arquivo do fix>`. Com `done`:
     1. Os commits são os hashes das linhas `Commits:` do `## Log` do fix; os arquivos, o que `git show --name-only --format= <hash>` mostra para cada um.
     2. Sem worktree não há rebase: neste modo os trabalhadores partilham o checkout.
     3. `Read` de `<pasta>/.pause`, tirar as linhas cuja primeira palavra é o fix e `Write` do resto; sem linha restante, `rm <pasta>/.pause`. Uma pausa de `OUTSIDE-OWNS:` não tem linha.
     4. Relançar cada pausada que esta corrida lançou, sem `claim` (ela continua `in-progress`), no modelo do nível dela, com `{{RESUME}}` = a frase de retomada seguida de «O contrato mudou no commit <hashes> (fix <ID>): releia <arquivos> antes de seguir o `Next step:`.» Na de `OUTSIDE-OWNS:`, «A mudança pedida fora do seu `Owns:` entrou no commit <hashes> (<subtask>): releia <arquivos> antes de seguir o `Next step:`.» O relançamento ocupa uma vaga e não gasta a escalada para sênior: a task segue com direito a ela. Uma pausada de outra sessão não se relança; fica uma nota no diário.

     Numa corrida retomada, as linhas do `<pasta>/.pause` são as pausas abertas.

**Parada:** sem vagas que se possam encher e sem trabalhadores rodando — porque só sobram tasks do dono, bloqueadas ou à espera; porque o dono disse «para»; ou por bastão. A janela de 5 h nunca é parada: é espera. Uma pausa ainda aberta na parada mantém a linha no `.pause` e vai em **Tasks à espera** do fecho, com a ação: fechar o fix, tirar a linha dele de `<pasta>/.pause` e retomar as pausadas. A condutora não remove a linha nem relança por conta própria.

## 3. Fecho

No modo Workflow, o fecho vem depois da limpeza do `WORKFLOW.md`, e o passo 3 também faz commit dos arquivos do plano que a corrida mudou no `share`, como ele diz.

1. `sh <plugin>/scripts/summary.sh <pasta>` e `sh <plugin>/scripts/boundary.sh <pasta>` uma última vez.
2. Escrever `## Closing` no diário antes de qualquer `git add`, para o diário fechar mesmo que o commit seja recusado, na forma de `<plugin>/skills/run/JOURNAL.md`: progresso antes e depois; **Para o dono**, em três listas — as decisões `[autopilot]` a revisar (task, decisão, por quê; todas as das entradas do diário, sem filtrar; os cancelamentos por substituição entram aqui), as tasks à espera do dono com a ação concreta de cada uma (só as que a corrida não consegue seguir sem o dono: uma escolha que o texto da task ou o modo `decide` dá ao trabalhador não é uma, nem uma task que ainda não rodou; com `Decisions: decide`, ela é trabalho pendente para a próxima corrida, nunca «decisão sua»), os commits por fazer push; e os imprevistos. Na mesma edição, apagar do diário toda seção `## Handoff` (do título até o próximo `## ` ou o fim do arquivo): o `## Closing` substitui o bastão, e um `## Handoff` velho num diário fechado manda a próxima sessão para um passo que já se fez. Depois, `sh <pasta>/task.sh timeline run-end --ref notes/run-<AAAA-MM-DD>.md`, com o caminho do diário desta corrida (seção «A sessão e a linha do tempo»).
3. Numa raiz git, `git check-ignore -q <caminho do diário desta corrida>`. Saída 0: o diário está no `.gitignore`, e não há commit; uma linha no `## Closing` diz por quê, e segue-se ao passo 4. Senão, commit do diário por caminho (seção «Versionamento» do `README.md` do plano), cada comando na sua chamada: `git add <caminho do diário desta corrida>` e `git commit -m "<nome>: diário do piloto"`. Os trabalhadores já fizeram commit das suas tasks; sem push.

   Se o `git add` ou o `git commit` for recusado (seção «Recusas de permissão»), não repetir: acrescentar ao «Para o dono» do `## Closing` o commit do diário por fazer, com os dois comandos exatos, e seguir ao passo 4.
4. Avisar o dono com `PushNotification` (carregar pelo `ToolSearch`; sem ela, o aviso fica no diário e nesta resposta), e responder no chat com o caminho do diário e as três listas.

*Feito quando* cada task lançada nesta corrida aparece no fecho com o resultado conferido no arquivo, e cada uma à espera do dono tem uma ação que ele consegue fazer sem abrir a task.

## Bastão

Quando o hook avisa que o contexto da condutora passou do limite:

1. Não lançar mais, esperar os trabalhadores em curso e recolher os relatórios. No modo Workflow, esperar a notificação da corrida e escrever o resultado dela no diário («Bastão» do `WORKFLOW.md`).
2. Chamar a ferramenta `Skill` com a skill `{{PLUGIN_NAME}}:handoff` e o argumento «continuar a condução do plano `<pasta>` pelo diário `<caminho>`». Ela escreve o `## Handoff` no diário, com o que está em curso e as respostas do pré-voo, e substitui o que já houver. Só se a ferramenta `Skill` não existir nesta sessão, ler `<plugin>/skills/handoff/SKILL.md` e seguir o caso 1 à letra.
3. Numa raiz git, fazer commit do diário como no passo 3 do fecho.
4. Avisar o dono com `PushNotification` (sem ela, só na mensagem final): abrir uma sessão nova e rodar `{{AGENT_PLUGIN_SKILL_PREFIX}}run <nome>`.

O `## Handoff` nunca se escreve à mão, em nenhum ponto da corrida (pré-voo, ciclo ou fecho): é a skill que lhe dá a forma e o marcador `Next step:` que a retomada procura. O diário sem `## Closing` é o que faz o pré-voo retomar.

O aviso também pode chegar fora do ciclo:

- **No pré-voo, antes de existir diário:** terminar o pré-voo antes de passar o bastão. O que falta é pouco (o briefing, o `AskUserQuestion` com o dono presente, o diário); as tasks escolhidas em «Agora» ficam registradas como adiadas, sem resolver. Escrito o diário, não lançar nada e passar o bastão como acima, pela ferramenta `Skill`: a skill `handoff` põe o `## Handoff` no diário, e a sessão seguinte retoma pelo `run.open` direto no ciclo, sem repetir a leitura do pré-voo.

  Sem diário, o handoff cairia numa pasta temporária que a sessão seguinte não lê, e ela bateria no limite no mesmo ponto. Numa sessão sem `AskUserQuestion`, o pré-voo já termina no briefing e não há corrida para passar.
- **Numa retomada (`run.open` em `true`), antes do primeiro lançamento desta sessão:** antes de passar o bastão, ler `<plugin>/skills/run/LOOP.md`, que diz se é um bastão em laço.
- **No fecho:** o `## Closing` só vale como bastão quando a parada já valia por outro motivo (sem vaga que se possa encher e sem trabalhador rodando, ou o dono disse «para»); aí terminar o fecho, que já diz tudo à próxima corrida. Se ainda havia task livre para lançar, ou se foi o aviso que levou ao fecho, é bastão pela skill `handoff`, nunca `## Closing`, para o pré-voo seguinte retomar a corrida.
