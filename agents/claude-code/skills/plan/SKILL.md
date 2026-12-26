---
name: plan
description: Ponto de entrada de um plano de agent_plans/: progresso, o que está em andamento e o que roda em paralelo; executa ou retoma uma task (F1-03…); cria task ou subtask; cancela, desiste e reabre. Usar quando perguntarem o que há para fazer num plano, quando nomearem uma task, ou pedirem para continuar, criar, cancelar, desistir de ou reabrir uma task.
argument-hint: "<plano> [ID]"
---

# Plan

Uma skill para todos os planos do projeto: `{{AGENT_PLUGIN_SKILL_PREFIX}}plan <plano> [ID]`. O plano vive em `agent_plans/<plano>/`; o protocolo está no `README.md` dessa pasta e é a única fonte. Esta skill escolhe o plano e o ramo e põe o protocolo para andar.

**A raiz do projeto** é a definida no `<plugin>/COMMANDS.md`, que a seção «Comandos» abaixo manda ler. Os caminhos abaixo são relativos a ela.

## Comandos

A primeira chamada desta skill é `Read` de `<plugin>/COMMANDS.md`, sozinha, antes de qualquer `Bash`, e ele vale para cada comando dela. Na prática: cada chamada `Bash` é um comando só, copiado de um passo abaixo com `<plano>` por extenso; um arquivo se lê com `Read`. `<plugin>` é o caminho absoluto da linha que começa por `plan-relay plugin root:` no contexto da sessão; sem essa linha, seguir mesmo assim, com um comando literal por chamada. `<plano>` se troca pelo nome da pasta antes de rodar, por extenso em cada chamada.

## 0. Escolher o plano

O argumento é `<plano> [ID]`; depois do ID pode vir a resposta do dono a essa task (seção «Resposta do dono no argumento»). `<plano>` é o nome de uma pasta de `agent_plans/` (`site-de-receitas`) ou o caminho dela (`agent_plans/site-de-receitas`, com ou sem `/` no fim); um plano é uma pasta com `plan.json`.

- **Com `<plano>`:** ler `agent_plans/<plano>/plan.json` com `Read`. Não existindo, dizer que o plano não foi achado, listar os que existem (como no caso «sem argumento») e parar.
- **Só um ID** (o primeiro argumento tem a forma `F<n>-<nn>`, como `F1-03` ou `F1-03.1`, e não é pasta de `agent_plans/`): é o ID de uma task; o plano se escolhe como no caso «sem argumento».
- **Sem argumento:** `ls agent_plans` numa chamada e, para cada pasta, `Read` de `agent_plans/<pasta>/plan.json`, em chamadas paralelas; uma pasta sem `plan.json` não é plano.
  - Um plano só: usar esse.
  - Mais de um: rodar `sh agent_plans/<plano>/status.sh --json` de cada um (chamadas paralelas) e perguntar com a ferramenta de pergunta ao usuário (`{{AGENT_ASK_TOOL}}`), cabeçalho `Plano`, «Que plano quer abrir?»: uma opção por plano (até quatro; os demais nomeados na resposta, para escolher em «Other»), rótulo o `name` do `plan.json`, descrição `done`/`total` (`pct` %) e quantas tasks `in-progress`. Sem a ferramenta, ver «Sem cartão».
  - Nenhum: dizer que o projeto não tem plano e que um documento vira plano com `{{AGENT_PLUGIN_SKILL_PREFIX}}map <caminho do .md>`; parar.

Abaixo, `<plano>` é o nome da pasta escolhida.

Um pedido de conduzir o plano sozinho, em piloto automático, não é desta skill: dizer que é o `{{AGENT_PLUGIN_SKILL_PREFIX}}run <plano>`, que só o usuário chama, e parar.

*Feito quando* há um plano escolhido com `plan.json`, ou a skill parou dizendo por quê.

## O estado

O estado é o que os scripts do plano dizem, nunca o que a memória ou a conversa dizem:
- `sh agent_plans/<plano>/status.sh --json` — o estado inteiro num objeto JSON, lido pelas chaves (a saída em texto, sem `--json`, é para pessoas e não se interpreta):
  - `progress` — `done`, `total`, `pct`, `in_progress`, `draft`; `phases[]` com `dir`, `title`, `done`, `total` e, só na fase que ficou abandonada, `abandoned: true`.
  - `shape` — `wide` ou `narrow` (ausente, ou outro valor, é `narrow`). Um plano largo dá a cada task os arquivos que ela altera (`Owns:`) e o papel dela (`Role:`).
  - `tasks[]` — `id`, `title`, `status`, `type`, `group`, `unblocks`, `started`, `next_step`, `waiting_on`, `file`; só quando o cabeçalho tem a chave, `replaced_by`, `given_up_by`, `given_up_with`, `owns` e `role`; só quando verdadeiro, `paused`: a task está `in-progress` e um ID do `Blocked by:` dela não está `done`, então ela espera um fix. O `group` diz o que fazer com a task: `in-progress`, `available` (livre para uma sessão), `owner` (livre, mas `decision` ou `human`: precisa de você), `blocked`, `draft`, `done`, `cancelled` (trocada por outra), `abandoned` (o dono desistiu), `invalid`.
  - `parallel` — os IDs que podem rodar em sessões ao mesmo tempo, sem repos nem `Owns:` em comum entre si nem com as em andamento, pausadas incluídas.
- `sh agent_plans/<plano>/task.sh claim <ID>`, `close <ID>`, `release <ID>`, `cancel <ID>`, `giveup <ID>` ou `reopen <ID>` — a única forma de mudar `Status:`.
- `sh agent_plans/<plano>/task.sh session <ID>` — acrescenta a sessão desta conversa ao `## Log` de uma task `in-progress` que se retoma, sem mudar o `Status:` (seção «A sessão no `## Log`»).
- `sh agent_plans/<plano>/map.sh` — reescreve o `MAP.md` depois de criar ou renomear tasks.

**As opções** são as tasks com `group` `available`, da que mais desbloqueia (`unblocks`) para a que menos, seguidas das `owner`, na mesma ordem.

**Sem cartão:** onde a ferramenta de pergunta não existe, a mesma pergunta vai em texto, com as mesmas opções em lista numerada, na ordem dada, a primeira marcada como recomendada; a escolha vem pelo ID (ou pelo nome do plano) na conversa. Nada entra na lista que o cartão não teria.

Com um pedido de cancelar uma task, ramo 5; de desistir dela ou abandoná-la, ramo 6; de reabri-la ou desfazer a desistência, ramo 7. Senão: com um ID no argumento, ramo 2; com «continua», «continue» ou «retoma» sem ID, ramo 3; com um pedido de criar task ou subtask, ramo 4; sem nada disso, ramo 1.

## Ramo 1 — sem task nomeada: briefing e escolha

1. Rodar `sh agent_plans/<plano>/status.sh --json`.
2. Escrever o briefing, curto, como texto da resposta, antes do cartão. O cartão não o substitui: há onde ele mostre só a pergunta e o rótulo de cada opção, sem a descrição nem «Other» (a Agents window do VS Code).
   - **Progresso:** `done` de `total` (`pct` %), e uma linha por fase com `done`/`total`.
   - **Em andamento:** cada task `in-progress`, há quanto tempo (desde `started`) e o `next_step`. Uma sem `started` ou com `next_step` nulo é um aviso. Uma com `paused` fica nesta lista, com «pausada: espera <ids>»: os IDs do `Blocked by:` dela (`grep -m 1 "^Blocked by:" <arquivo>`) cujo `status` não é `done`.
   - **Em paralelo:** os IDs de `parallel`, com os prompts `{{AGENT_PLUGIN_SKILL_PREFIX}}plan <plano> <ID>` para outras sessões.
   - **Precisa de você:** cada task `owner`, com a ação concreta tirada do objetivo dela.
   - **Atenção:** cada task `invalid` (cabeçalho fora do contrato) e cada ID em `waiting_on` marcado `(?)`, que não existe como arquivo.
3. Mostrar o cartão de escolha com a ferramenta de pergunta ao usuário (`{{AGENT_ASK_TOOL}}`): uma pergunta de escolha única, cabeçalho `Task`, «Que task quer iniciar nesta sessão?».
   - Língua: cada cabeçalho, pergunta e rótulo do cartão vai na língua da conversa; os textos entre aspas aqui estão em português e, numa conversa em outra língua, vão nessa língua, também a marca «(Recomendada)».
   - Opções: as primeiras quatro opções, na ordem acima; a primeira com « (Recomendada)» no fim do rótulo.
   - Rótulo: `<ID>` e um título curto, em toda opção, também na recomendada (`F1-01 Índice de ingredientes (Recomendada)`): o rótulo se basta sem a descrição. Descrição: o título completo, `desbloqueia <n>`, o tipo, e «precisa de você» quando o grupo é `owner`.
   - Mais de quatro opções: nomear as restantes no briefing; escolhem-se em «Other» ou, onde o cartão não o tem, pelo ID na conversa.
   - Nenhuma opção: sem cartão; dizer o que está em andamento e o que se desbloqueia a seguir.
   - Com a ferramenta de sessão (seção «Sessão por task»): uma segunda pergunta na mesma chamada, cabeçalho `Sessão`, «Onde executar a task escolhida?», opções «Nova sessão (Recomendada)» (descrição: uma sessão própria, com título, aninhada sob esta na barra lateral) e «Fazer aqui». Sem a ferramenta, a pergunta não entra.
   - Sem a ferramenta de pergunta: ver «Sem cartão».
4. Com a resposta: «Nova sessão», seção «Sessão por task»; senão, ramo 2.

*Feito quando* o briefing cobre cada task `in-progress` e cada opção, e houve escolha (ou não havia o que escolher).

## Sessão por task

Onde o app tem ferramentas de sessão (a aba Code do Claude Desktop), uma task escolhida no cartão do ramo 1 pode rodar numa sessão própria, que o dono abre, acompanha e arquiva na barra lateral. As ferramentas estão fora da doc pública e os nomes podem mudar; por isso a sessão por task é opcional, com reserva.

**Como se detecta.** Antes do cartão do ramo 1, procurar `mcp__ccd_session__start_session` entre as ferramentas da sessão, carregadas ou adiadas; adiada, carregar o esquema por `ToolSearch` (`select:mcp__ccd_session__start_session`). Ler no esquema os campos do brief, do título, da worktree, do modelo e o que diz de quem é a iniciativa.

**Reserva.** Sem a ferramenta, a task roda nesta sessão, como sempre. Com ela, mas a chamada falha ou é recusada: dizer isso numa linha, não tentar de novo e seguir o ramo 2 nesta sessão, no mesmo passo.

**Quando se abre.** Só quando o dono escolheu «Nova sessão» no cartão: pedir para executar uma task não é, por si, pedir uma sessão nova. Com o ID no argumento, a task roda aqui, sem pergunta: é assim que a sessão aberta recebe o brief, e abrir outra dali seria um laço.

1. Não reclamar a task aqui: quem reclama é a sessão nova, no ramo 2 dela, porque a trava é de quem trabalha.
2. Chamar `start_session` com:
   - brief (hoje o campo `prompt`) só o comando da task, `{{AGENT_PLUGIN_SKILL_PREFIX}}plan <plano> <ID>`, sem resumo nem contexto desta conversa: a task é autossuficiente, e a sessão nova lê o `README.md` do plano e a task, como qualquer sessão;
   - contexto novo, sem cópia desta conversa (hoje `context: "fresh"`); quando o esquema pede um texto de fundo com ele (hoje `background`, com 80 caracteres ou mais), uma frase fixa, sem nada desta conversa: «Executar a task <ID> do plano <plano> neste repositório; o README.md do plano e o arquivo da task dizem tudo o que é preciso.»;
   - sem worktree própria (hoje `use_worktree` omitido), para a task rodar na branch do plano desta pasta; o `task.sh claim` impede duas sessões na mesma task;
   - o modelo padrão (o campo do modelo omitido);
   - no campo de iniciativa, a de quem já pediu (hoje `initiation: "user_asked"`), porque o dono escolheu «Nova sessão» no cartão; nunca a que desenha um cartão próprio de aceitar (hoje `offer`), que repetiria a pergunta.
3. Título `<plano> <ID> — <título da task>`, com menos de 60 caracteres (o título da task cortado quando passar): no `start_session`, se o esquema tem o campo (hoje `title`); senão, por `mcp__ccd_session_mgmt__set_session_title` com o ID da sessão devolvido. O título é acessório: uma falha vira uma linha na resposta, sem nova tentativa, e a sessão fica aberta.
4. Sem grupo na barra lateral: o app já mostra a sessão nova aninhada sob esta, e só move uma sessão aninhada junto com a sessão-mãe.
5. Dizer ao dono o título da sessão aberta e que a task se reclama e executa lá, e terminar. Esta sessão não executa a task nem espera a outra.

**O que esta skill nunca faz por conta própria:** arquivar, apagar, fixar ou marcar como concluída uma sessão, nem dispensar uma task sugerida. Arquivar é sempre a pedido do dono.

*Feito quando* a sessão nova está aberta com o brief e o dono sabe o título dela, ou a task seguiu o ramo 2 aqui.

## A sessão no `## Log`

O `claim` e o `session` gravam no `## Log` da task a sessão que trabalha nela: o hook de tokens soma nela o que a sessão gasta, e o arquivar acha as sessões da task. Fora do Desktop, nenhuma opção a mais: o `task.sh` lê `CLAUDE_CODE_SESSION_ID` do ambiente.

- **No Desktop** (a aba Code do Claude Desktop, com `mcp__ccd_session_mgmt__get_session` entre as ferramentas da sessão, carregada ou adiada; adiada, carregar o esquema por `ToolSearch` com `select:mcp__ccd_session_mgmt__get_session`): antes do `claim` ou do `session`, chamar `get_session` com `"self"` e passar o `sessionId` devolvido (`local_…`) em `--desktop-session <sessionId>`. Se a chamada falhar ou for recusada, uma linha na resposta diz isso, sem nova tentativa, e o comando segue sem `--desktop-session`.
- **Plano de scripts antigos:** o `scripts_version` do `sh agent_plans/<plano>/status.sh --json` abaixo de 27, ou ausente, diz que o `task.sh` do plano não conhece o verbo `session` nem as opções `--session`, `--desktop-session` e `--run`, e os recusa com a linha de uso. Aí o `claim` vai sem opção, o `session` não roda, e uma linha na resposta diz que o plano não grava a sessão até os scripts dele serem atualizados. Nunca parar por isso. Se mesmo assim o `task.sh` responder com a linha de uso a um desses comandos, dizer isso numa linha e seguir a task sem ele, sem repeti-lo.

## Ramo 2 — task nomeada: executar ou retomar

1. Ler `agent_plans/<plano>/README.md` inteiro e a task.
2. `ready`: `sh agent_plans/<plano>/task.sh claim <ID>` (no Desktop, `sh agent_plans/<plano>/task.sh claim <ID> --desktop-session <sessionId>`, pela seção «A sessão no `## Log`»); se recusar, mostrar a razão e voltar ao ramo 1. `in-progress`: retomar do `Next step:`; se o `## Log` não é desta linha de trabalho, perguntar antes de continuar. Ao retomar, antes de qualquer outro trabalho, `sh agent_plans/<plano>/task.sh session <ID>` (no Desktop, `sh agent_plans/<plano>/task.sh session <ID> --desktop-session <sessionId>`), salvo num plano de scripts antigos. Uma task pausada (`paused` no `sh agent_plans/<plano>/status.sh --json`) não se retoma enquanto um ID do `Blocked by:` dela não estiver `done`: dizer qual fix ela espera e, se o fix está `available`, oferecê-lo (ramo 2 com o ID do fix, aqui ou noutra sessão com `{{AGENT_PLUGIN_SKILL_PREFIX}}plan <plano> <fix>`); senão, dizer o que segura o fix, e parar. Uma task cujo `Next step:` espera um fix que agora está `done` retoma depois de ler o que o fix mudou: os commits são os hashes das linhas `Commits:` do `## Log` do fix, os arquivos o que `git show --name-only --format= <hash>` mostra para cada um, e a sessão parte de «O contrato mudou no commit <hashes> (fix <ID>): releia <arquivos> antes de seguir o `Next step:`.» `cancelled`: dizer que foi cancelada e, com `Replaced by:`, oferecer a substituta. `abandoned`: dizer que o dono desistiu dela e que reabrir é o ramo 7, só se ele pedir.
3. Abrir a entrada da sessão no `## Log` da task, como manda o passo «Reclamar» da «Sessão de trabalho» do README, antes de qualquer outra edição.
4. Seguir a «Sessão de trabalho» do README, de «Ler» a «Autocrítica»; num plano largo, com as regras da seção «Plano largo: os arquivos da task e um erro no contrato»; com uma resposta do dono depois do ID, também a seção «Resposta do dono no argumento».
5. «Fechar»: completar a entrada do `## Log` e rodar `sh agent_plans/<plano>/task.sh close <ID>`. Sessão interrompida: `Next step:` no `## Log`, `Status:` como está.
6. Rodar `sh agent_plans/<plano>/status.sh --json` e dizer o que ficou livre por causa desta task.

**As opções de uma task `decision` vão para a task antes da pergunta.** Se a sessão parar no card, a inbox do dono, no painel, lê as opções do arquivo e oferece as mesmas. Escrever uma seção `## Opções` antes do `## Done when` (substituí-la se já houver uma): um item por opção, a recomendada primeiro e marcada dentro do negrito, com o que ela faz, `Custo:` e `Consequência:`; depois uma linha `Recomendação:` com o rótulo e o porquê. O rótulo é o mesmo que o card mostra, curto e sem travessão, porque a resposta da inbox (`resposta: <rótulo>`) o devolve. No `## Log`, a linha `Feito:` diz que as opções estão em `## Opções`; nenhuma linha `Opções:`, que a inbox leria no lugar da seção. A forma:

```markdown
## Opções

- **Polling leve (recomendada).** O painel relê o arquivo a cada 500 ms. Custo: baixo. Consequência: até 500 ms de atraso.
- **Observador de arquivos.** O painel reage a cada mudança. Custo: médio. Consequência: uma dependência a mais.

Recomendação: Polling leve, a mais barata que já resolve.
```

**A pergunta de uma task `decision`.** As opções vão num card de `{{AGENT_ASK_TOOL}}`, a recomendada primeiro. Quando o esquema da ferramenta traz o campo `preview` por opção e uma opção se entende melhor vendo o resultado (um trecho de arquivo, uma árvore de pastas, um cabeçalho, um esquema), cada opção leva a sua prévia. O card mostra as prévias uma de cada vez, a da opção marcada, embaixo dela, e desenha o markdown: o trecho de arquivo, a árvore e o trecho com recuo vão num bloco de código cercado, porque fora dele o recuo se perde e um `## Título` do arquivo vira título da prévia. Cada prévia é curta e se lê sozinha, sem contar com as das outras opções. Sem o campo, a consequência vai na descrição de cada opção.

*Feito quando* o `task.sh close` aceitou, ou a task está `in-progress` com um `Next step:` concreto.

## Resposta do dono no argumento

A caixa do dono do painel do agente responde a uma task `decision` ou `human` chamando esta skill com a resposta depois do ID. O painel não grava nada: quem grava é esta sessão, pelas regras do plano.

- **Formas:** `<plano> <ID> resposta: <escolha>`, com ` — motivo: <motivo>` no fim quando o dono escreveu um; `<plano> <ID> feita`. O pacote em inglês manda `answer:`, `reason:` e `done`; as duas línguas valem em qualquer pacote. A escolha é o rótulo de uma opção da task ou uma decisão escrita pelo dono.
- **Só para `decision` e `human`**, em `ready` ou `in-progress`. Outro tipo ou outro estado: dizer que a resposta não se aplica, com o estado, e seguir o ramo 2 sem ela.
- **É a palavra do dono:** não perguntar de novo a escolha nem pedir confirmação; o painel confirmou antes de enviar. Numa task `in-progress` cujo `Next step:` espera o dono, a resposta é o que ela esperava: seguir sem a pergunta do passo 2 do ramo 2.
- **`decision`:** gravar a escolha e o motivo (sem motivo: «escolhida pelo dono no painel») onde o README do plano guarda as decisões (`spec/decisions.md`, ou a seção de decisões do `PLAN.md` num plano sem `spec/`), na forma das entradas que já estão lá, e no `## Log`, em «Decisões:». Uma escolha que não é opção da task vale como o dono escreveu. Depois, o resto da task como sempre: o que a decisão manda mudar e os itens do `## Done when`.
- **`human`:** conferir o que der sem ver segredos e sem efeito fora da máquina (um arquivo, a saída de um comando); marcar `[x]` em cada item do `## Done when`, pela palavra do dono, e escrever no `## Log` «Feito: o dono deu a task por feita no painel», com o que se conferiu. Um item que a conferência desmente fica `[ ]`, e o `## Log` diz por quê.
- **Fechar** pelo passo 5 do ramo 2. Se o `task.sh close` recusar (sobrou `- [ ]`), `Next step:` com o que falta, e dizer isso ao dono.

## Plano largo: os arquivos da task e um erro no contrato

Num plano largo (`shape` `wide`), a sessão que trabalha uma task à mão segue as mesmas regras de um trabalhador do piloto automático.

- **Os arquivos da task.** O `Owns:` da task lista, em globs separados por vírgula, os arquivos que ela pode alterar (caminhos a partir da raiz do repositório; `*` e `?` dentro de um segmento, `**` para qualquer número de segmentos, um glob sem `/` é da raiz). Não alterar nada fora do `Owns:` da task, nem uma linha; a pasta do plano (a task, o `## Log` dela, as subtasks) fica fora desta regra. O que precisa mudar fora vira subtask, pelo ramo 4, da task dona do arquivo: a que, não `cancelled` nem `abandoned`, tem um glob do `Owns:` que cobre o caminho (`grep -H "^Owns:" agent_plans/<plano>/phase-*/*.md`); sem ela, a de `Role: assembly` (`grep -l "^Role: assembly" agent_plans/<plano>/phase-*/*.md`). A subtask tem a mudança como objetivo e `Done when`, o caminho como `Owns:` e a dona no `Blocked by:` quando a dona não está `done`. Se a task ainda pode acabar sem a mudança, acabá-la; se não, a subtask entra no `Blocked by:` dela e o `Next step:` espera por ela. Sem dona nem task de montagem, perguntar ao dono.
- **Um erro no contrato.** O contrato é o que outras tasks já usam: um tipo, esquema, interface, rota, fixture ou teste de contrato compartilhado. Antes de corrigir um erro achado ali, classificá-lo:
  - **Local:** o erro está no código da própria task ou em algo que só ela usa. Corrigir na task.
  - **Só acrescenta:** a correção acrescenta algo novo ao contrato (um campo, uma função, um parâmetro opcional, um caso de teste) e não muda nada que outras tasks já usam. Criar a subtask de fix pelo ramo 4 e seguir.
  - **Quebra:** a correção muda forma, nome, tipo ou semântica de algo que outras tasks já usam. Na dúvida, quebra.
- **Numa quebra, a pausa à mão:**
  1. Criar a subtask de fix pelo ramo 4, com o conteúdo completo: o que está errado, o que muda, quais arquivos.
  2. Achar as afetadas: `grep -l "^Blocked by:.*<ID da task que fez o contrato>" agent_plans/<plano>/phase-*/*.md`, e delas as que não estão `cancelled` nem `abandoned` e usam o que muda. `ready`, `draft` ou bloqueada: o fix entra na linha `Blocked by:` (só essa linha). `in-progress`: o mesmo, mais uma última linha no `## Log` dela, `- Next step: pausada pelo <fix>; depois que ele fechar, reler os commits dele e retomar do Next step anterior.`, e a task fica pausada. `done`: a subtask `<ID>.n`, `Type: review`, `Role: verify`, `Blocked by: <fix>, <ID>` e o `Owns:` da task copiado quando ela tem um (o `<ID>` no `Blocked by:` é o caminho que o `map.sh` pede para a sobreposição; outra task que ainda sobrepõe sem caminho entra no `Blocked by:` se está `done`, e senão os globs que a sobrepõem saem do `Owns:`), para reverificar a task contra o fix e corrigir o que achar.
  3. Se a task desta sessão precisa do que quebra, ela também é afetada: o fix no `Blocked by:` dela, o `Next step:` que espera o fix, e parar com o `Status:` como está.
  4. Registrar o fix e as pausadas no `## Log`, rodar o `map.sh` e avisar o dono.

  A pausa à mão não escreve `.pause`: esse arquivo só avisa os trabalhadores de uma corrida do piloto, e a condutora dela é quem o mantém. A pausa é o `Blocked by:`, que o `status.sh` lê.

## Ramo 3 — "continua" sem ID

Uma task `in-progress`: ramo 2 com ela. Várias: cartão com as `in-progress` (até quatro, rótulo com o ID e há quanto tempo; sem a ferramenta, «Sem cartão»). Nenhuma: ramo 1.

## Ramo 4 — criar uma task ou subtask

Seguir «Subtasks» do README do plano; uma task nova que não é subtask entra na fase certa com o próximo número livre. A task nova, salvo `human`, leva `Tier:` e `Size:` pelos critérios das seções «Níveis» e «Faixas» do README do plano (num plano `en`, «Tiers» e «Sizes»; a seção que falta num plano mapeado antes dela lê-se em `<plugin>/template/README.md` ou, num plano `en`, em `<plugin>/template/en/README.md`). As tasks que já existiam sem `Size:` ficam como estão. Num plano `wide`, a task nova leva também `Role:` (`contract`, `leaf`, `assembly` ou `verify`; uma subtask em geral o da mãe) e `Owns:` (os globs dos arquivos que ela altera, separados por vírgula). Se o `Owns:` dela sobrepõe o da mãe ou o de outra task sem caminho de `Blocked by:` entre as duas, em nenhum sentido, uma ganha a outra no `Blocked by:` (a subtask a mãe, ou a mãe a subtask) ou o `Owns:` se estreita até não sobrepor mais; o `map.sh` recusa a sobreposição e um glob fora do dialeto, com o motivo, e a task se corrige até ele aceitar. Fechar com `map.sh` e com o `status.sh --json` sem task `invalid` nem ID marcado `(?)` em `waiting_on`.

## Cancelar, desistir e reabrir

Dois atos com donos diferentes:
- **Cancelar** é do agente: troca uma task por outra sem perder trabalho. Dá `cancelled`.
- **Desistir** é do dono: tira a task do plano junto com tudo o que dependia dela, em cascata. Dá `abandoned`.

O motivo vai entre aspas duplas, num comando literal (`--reason "Sem máquina Windows disponível"`), sem `$`, crases nem aspas duplas dentro. Quem confere o motivo é o `task.sh`: um motivo que não vale é recusado com «O motivo não é válido.», sem mudar nada; aí pedir outro motivo.

## Ramo 5 — cancelar uma task

Quando a task deixou de fazer sentido como está escrita: o trabalho mudou de forma, foi absorvido por outra, ou a premissa caiu. Cancelar não é desistir: se o dono não quer o trabalho feito, é o ramo 6.

1. Ler a task e escrever o motivo numa frase.
2. Decidir se o trabalho ainda precisa ser feito noutra forma. Se precisa, criar a substituta pelo ramo 4, com o objetivo corrigido; ela normalmente herda o `Blocked by:` da antiga.
3. Rodar `sh agent_plans/<plano>/task.sh cancel <ID> --reason "<motivo>"`, com `--replaced-by <substituta>` quando houver. Recusas:
   - **dependentes vivas** (a mensagem as nomeia): o verbo nunca cancela em cascata. Sem substituta, criá-la pelo ramo 4. Em cada dependente nomeada, trocar no `Blocked by:` o ID antigo pelo da substituta (com `Edit`, só essa linha). Rodar de novo com `--replaced-by`;
   - **motivo inválido:** reescrever o motivo;
   - **outra recusa** (a task está `done`, `cancelled` ou `abandoned`; a substituta não serve): mostrar a mensagem e parar.
4. `sh agent_plans/<plano>/map.sh` e `sh agent_plans/<plano>/status.sh --json`, sem task `invalid` nem `(?)` em `waiting_on`.
5. Dizer o que foi cancelado, a substituta e as dependentes religadas.

*Feito quando* o `task.sh cancel` aceitou e cada dependente que citava a task cita a substituta.

## Ramo 6 — desistir de uma task (só a pedido do dono)

O agente nunca desiste por conta própria e nunca propõe a desistência como passo seu: se achar que uma task devia sair do plano, diz por quê, e quem decide é o dono. Este ramo só roda quando o dono pediu, nesta conversa, para desistir de uma task nomeada.

1. Rodar `sh agent_plans/<plano>/task.sh giveup <ID> --json`. É a prévia: não muda nada. Recusou (a raiz não está `ready` nem `draft`, ou cairiam tasks que já começaram ou terminaram): mostrar a mensagem e parar.
2. Mostrar o grafo inteiro, desenhado a partir do JSON e não da saída em texto:
   - **em destaque, no topo:** o total, que é o número de itens de `falls` («Desistir da F4-07 abandona 6 tasks»), e cada fase de `abandoned_phases` («a fase `phase-9-zcode` fica inteira abandonada»);
   - **uma linha por item de `falls`, na ordem dada:** recuo de dois espaços por `depth`, `<id> — <title> (<phase>)`, «rascunho» quando `status` é `draft`, e «também depende de X, Y» quando `also_depends_on` não está vazio.
3. Pedir o motivo, se o pedido não o trouxe.
4. Pedir o «sim» com a ferramenta de pergunta ao usuário (`{{AGENT_ASK_TOOL}}`), cabeçalho `Desistir`. A pergunta se lê sozinha: «Desistir da <ID> e de mais <n> tasks (<fases abandonadas, se houver>), com o motivo «<motivo>»?». Opções: «Sim, desistir» e «Não». Sem a ferramenta, pedir na conversa e aceitar só um «sim» explícito. Qualquer outra resposta: parar sem mudar nada.
5. Rodar `sh agent_plans/<plano>/task.sh giveup <ID> --reason "<motivo>" --yes`. Se recusar o motivo, voltar ao passo 3; o «sim» vale para o mesmo grafo. Outra recusa: o plano mudou depois da prévia; voltar ao passo 1.
6. `sh agent_plans/<plano>/map.sh` e `sh agent_plans/<plano>/status.sh --json`, e dizer o que caiu e como desfazer (ramo 7).

*Feito quando* o dono viu o grafo, deu o «sim» e o `task.sh giveup --yes` aceitou; ou a skill parou sem mudar nada.

## Ramo 7 — reabrir uma desistência

Reabrir desfaz uma decisão do dono: só a pedido dele. Uma task `cancelled` não se reabre.

1. Rodar `sh agent_plans/<plano>/status.sh --json`. A task tem de estar `abandoned`. Com `given_up_with`, ela caiu junto com outra: dizer que se reabre a raiz (o valor de `given_up_with`) e seguir com ela, se o dono confirmar.
2. Mostrar o que volta: a raiz e cada task com `given_up_with` igual a ela. As que estavam canceladas ou abandonadas antes ficam como estão.
3. Pedir o «sim» com `{{AGENT_ASK_TOOL}}`, cabeçalho `Reabrir`: «Reabrir a <ID> e mais <n> tasks?», opções «Sim, reabrir» e «Não». O `reopen` não tem prévia nem `--yes`: a confirmação é esta.
4. Rodar `sh agent_plans/<plano>/task.sh reopen <ID>`; depois `map.sh` e `status.sh --json`, e dizer o que voltou a `ready` ou `draft`.

*Feito quando* o `task.sh reopen` aceitou, ou a skill parou sem mudar nada.
