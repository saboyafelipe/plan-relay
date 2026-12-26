[English](ARCHITECTURE.md) | **Português**

# Arquitetura

Como o plan-relay se monta: as camadas, para que lado apontam as dependências, como um documento vira um plano que agentes executam e um painel mostra, as palavras que o projeto usa e por que as principais escolhas de desenho são as que são. Para o layout arquivo a arquivo, o build e as suítes de teste, veja o [docs/development.md](docs/development.md) (em inglês); para o formato do plano, o [contrato](core/contract/contract.md).

## Camadas

```
core/                     nada de agente nem de editor
  contract/               o contrato do plano: contract.md, JSON Schema, suíte de conformidade
  template/               o que se copia para cada plano: README, _template.md, status.sh, task.sh, map.sh
  scripts/                scripts do plugin que rodam fora de um plano: check, boundary, summary, idea
  i18n/     @plan-relay/i18n     textos curtos por língua, para o painel e os scripts
  reader/   @plan-relay/reader   lê os planos e calcula o estado do status.sh --json, sem rodá-lo
  panel/    @plan-relay/panel    modelo de vista, render, CSS e mensagens do painel; sem API de host nem de Node
agents/<agente>/          adaptador: skills, hooks, scripts do agente, agent.conf (valores dos marcadores {{AGENT_…}}) — claude-code/ (que também tem workflows/, o script do modo Workflow do run, e o .mcp.json) e antigravity/
hosts/<host>/             hospedeiro do painel: vscode/ (a extensão do VS Code), claude-mod/ (o pane dentro do Claude Code), mcp-app/ (o servidor MCP App compartilhado) e antigravity/ (MCP App e instalador do Antigravity)
dist/<agente>[-en]/       plugin instalável do Claude Code, gerado por tools/build.sh a partir de core/ + agents/claude-code/ (hosts/antigravity/install-plugin.mjs monta o pacote do Antigravity sob demanda)
tools/                    build, textos embutidos, versões, release e as suítes de tools/tests/
```

O `core/` é a fonte única. Um **adaptador** guarda o que só um agente de código usa; um **hospedeiro** (host), o que só um editor ou aplicativo usa. Hoje há dois adaptadores, o Claude Code (`agents/claude-code/`) e o Antigravity (`agents/antigravity/`), e três hospedeiros: o VS Code (`hosts/vscode/`), o pane que roda dentro do próprio Claude Code (`hosts/claude-mod/`, um módulo de hooks que o plugin leva como um arquivo só, já empacotado) e o MCP App do Antigravity (`hosts/antigravity/`). Um hospedeiro é **compartilhado**: `hosts/mcp-app/` guarda o servidor MCP App (os recursos `plan-relay://`, o watcher, as ferramentas do plano) sobre o qual mais de um aplicativo se monta; o hospedeiro que o usa acrescenta só o que é seu por uma extensão do servidor, e `hosts/mcp-app/` não importa de nenhum outro hospedeiro. O plugin do Claude Code também o usa, sem hospedeiro próprio: o `tools/build.sh` copia para o pacote o bundle versionado do servidor e das suas duas telas de leitura (grafo do plano, resumo do run), e o `.mcp.json` do plugin o inicia com o `node` do PATH.

## Direção das dependências

```mermaid
flowchart LR
  subgraph core["core/"]
    i18n["@plan-relay/i18n"]
    reader["@plan-relay/reader"]
    panel["@plan-relay/panel"]
    template["template/"]
    scripts["scripts/"]
    contract["contract/"]
  end
  host["hosts/vscode e hosts/antigravity"]
  mcpapp["hosts/mcp-app"]
  mod["hosts/claude-mod"]
  adapter["agents/claude-code e agents/antigravity"]
  build["tools/build.sh e install-plugin.mjs"]
  dist["dist/claude-code[-en] e plugin Antigravity"]
  host --> panel
  host --> reader
  host --> i18n
  host -- "só hosts/antigravity" --> mcpapp
  adapter -. "leva o bundle de" .-> mcpapp
  mcpapp --> panel
  mcpapp --> reader
  mcpapp --> i18n
  mod --> panel
  mod --> reader
  mod --> i18n
  panel --> reader
  panel --> i18n
  reader --> i18n
  reader -. "passa na suíte de conformidade" .-> contract
  template -. "passa na suíte de conformidade" .-> contract
  build --> template
  build --> scripts
  build --> adapter
  build --> dist
```

- As setas cheias são imports de TypeScript: `hosts/vscode` e `hosts/antigravity` → `@plan-relay/panel` → `@plan-relay/reader` → `@plan-relay/i18n`, e cada um deles também importa o reader e o i18n diretamente (`hosts/mcp-app` e `hosts/antigravity` ficam fora dos `workspaces` da raiz, cada um com seu próprio lockfile, para manter isolada a auditoria do `.vsix` do VS Code, participando de `tsc -b`, ESLint e Prettier da raiz). O `hosts/antigravity` importa o servidor compartilhado do `hosts/mcp-app`, e o SDK do MCP através dele, para que só uma cópia do SDK entre no bundle. O `hosts/claude-mod` importa o `@plan-relay/reader`, o `@plan-relay/i18n` e só a parte do `@plan-relay/panel` que não tem DOM (o modelo dele); não importa nada de `vscode` nem de `hosts/vscode`. Nada no `core/` importa de `hosts/` nem de `agents/`.
- Como se garante:
  - **npm workspaces com `exports`:** cada pacote do núcleo diz o que é público; o resto não se importa pelo nome.
  - **Project references do TypeScript (`composite`):** um import de fora do pacote, ou de um pacote que ele não declara, não compila. `core/panel`, `core/i18n` e `hosts/antigravity/src/webview/` compilam sem os tipos do Node.
  - **`no-restricted-imports` por camada** no [eslint.config.mjs](eslint.config.mjs): `vscode` é proibido no `core/`, em `hosts/mcp-app/src/` e em `hosts/antigravity/src/`; `hosts/antigravity` é proibido em `hosts/mcp-app/src/`; `node:*` e `@plan-relay/reader/node` são proibidos em `core/panel`, `core/i18n`, `hosts/mcp-app/src/webview/` e `hosts/antigravity/src/webview/`, que rodam no navegador; no `core/reader`, `node:*` só é aceito em `src/node.ts` e na fixture de teste.
  - **[architecture.test.ts](hosts/vscode/src/architecture.test.ts)** para o que a regra de lint não vê: `import('vscode')` e `require('vscode')`, além de violações dinâmicas ou relativas no `core/` e em `hosts/antigravity/src/webview/`.
- Ninguém importa `agents/` em TypeScript: ele chega a quem usa pelo `tools/build.sh` (Claude Code) ou pelo `hosts/antigravity/install-plugin.mjs` (Antigravity). O VS Code fala com o Claude Code por um **provedor** ([hosts/vscode/src/agents/provider.ts](hosts/vscode/src/agents/provider.ts)), enquanto o Antigravity roda como servidor MCP App + vista web ([hosts/antigravity/README.pt-BR.md](hosts/antigravity/README.pt-BR.md)).
- Os scripts shell do `core/template/` não dependem de nada além de `sh`, `awk`, `sed`, `jq`, `ps` e `mktemp` (os dois últimos só para o limite de tempo do `task.sh close`): são copiados para dentro de cada plano.

## Fluxo de ponta a ponta

```mermaid
flowchart LR
  doc["Documento Markdown"] -->|"/plan-relay-pt-br:map"| plan["Plano em agent_plans/"]
  plan -->|"/plan-relay-pt-br:plan ou /plan-relay-pt-br:run"| agent["Sessões de agente executam as tasks"]
  agent -->|"task.sh muda o Status"| plan
  plan -->|"@plan-relay/reader"| panel["Painel"]
  panel -->|"abre o agente com um prompt"| agent
```

1. **Documento → `map`.** Num projeto, `/plan-relay-pt-br:map <documento>.md` (ou «Criar tasks deste plano» no VS Code) desenha fases e tasks e, aprovado, copia `core/template/` para `agent_plans/<nome>/` com `plan.json`, `PLAN.md`, `MAP.md` e os arquivos das tasks.
2. **Plano.** O estado vive só nos cabeçalhos das tasks (`Status:`, `Blocked by:`…), como o [contrato](core/contract/contract.md) define. O `status.sh` calcula o estado, o `task.sh` é a única forma de mudar `Status:` e o `map.sh` reescreve o `MAP.md`.
3. **`plan` / `run`.** `/plan-relay-pt-br:plan <plano> [ID]` faz o briefing, reclama, executa e fecha uma task numa sessão. `/plan-relay-pt-br:run` conduz o plano inteiro com trabalhadores em paralelo, para quando precisa do dono e passa o bastão quando o contexto acaba.
4. **Painel.** A extensão do VS Code ou o servidor MCP do Antigravity acha `agent_plans/*/plan.json` com o `@plan-relay/reader`, que calcula o mesmo estado do `status.sh --json` sem rodar nenhum script do workspace, desenha com o `@plan-relay/panel` e, em cada ação, abre o agente com o prompt (`/plan-relay-pt-br:plan …`, `/plan-relay:plan …`, etc.) na caixa de texto sem enviá-lo (VS Code), envia ao chat ou inicia uma sessão em background via `ConversationService` (Antigravity), ou copia para a área de transferência como fallback.
5. **Arquivo.** Quando toda task está encerrada, o plano aparece na aba Histórico. `/plan-relay-pt-br:archive <plano>` escreve o `SUMMARY.md`, propõe colher e arquivar as sessões, e move a pasta para `agent_plans/_archive/<plano>/` com `task.sh archive --yes`. Agora e Planos passam a listar só os planos ativos.

## Glossário

As palavras que o README, as skills e o painel usam, com o nome inglês entre parênteses quando é ele que aparece no código. As chaves do contrato ficam em inglês em todo plano, seja qual for a língua dele.

- **Plano (plan):** uma pasta `agent_plans/<nome>/` com `plan.json`. O `README.md` dela é o protocolo que o agente segue.
- **Fase (phase):** uma pasta `phase-N-<slug>/` com `PHASE.md`. As fases dão a ordem de prioridade, não a de execução.
- **Task:** um arquivo `F<n>-<nn>-<slug>.md` com cabeçalho do contrato; cabe numa ou duas sessões de agente.
- **Subtask:** uma task cujo ID é o da mãe com `.<n>` no fim (`F<n>-<nn>.<n>`), criada por outra task durante o trabalho.
- **Status:** `draft`, `ready`, `in-progress`, `done`, `cancelled`, `abandoned`.
- **Tipo (type):** `code`, `research`, `prototype`, `decision`, `human`, `review`.
- **Nível (tier):** `junior`, `mid` ou `senior`: quanto julgamento a task pede, e que modelo o piloto automático usa nela.
- **Faixa (size):** `small`, `medium` ou `large`, a chave `Size:` de toda task que um agente executa: o intervalo de minutos e de tokens que se espera dela, pela tabela padrão ou pelo `agent_plans/_sizes.tsv` do projeto. As tasks `human` não têm.
- **Previsão (forecast):** o tempo, para cada número de trabalhadores, e os tokens que leva o que falta de um plano, calculados pelos cabeçalhos e pela tabela de faixas, sem olhar o relógio. O `status.sh --json` a traz na chave opcional `forecast` (veja [Previsão](docs/autopilot.pt-BR.md#previsão) e o [contrato](core/contract/contract.md#forecast)).
- **Trilha (track):** o fio de trabalho a que a task pertence, para filtrar.
- **Bloqueada por / desbloqueia (blocked by / unblocks):** as arestas entre tasks; a única coisa que decide se uma task pode começar.
- **Dono (owner):** a pessoa que decide. As tasks `decision` e `human` esperam por ela.
- **Log / próximo passo (next step):** a seção `## Log` a que cada sessão acrescenta uma entrada; enquanto a task está `in-progress`, ela termina num `Next step:` de onde a sessão seguinte retoma.
- **Cancelar / substituta (cancel / replacement):** o agente troca uma task por outra (`Replaced by:`) sem perder trabalho.
- **Desistir / reabrir (give up / reopen):** o dono tira uma task do plano junto com tudo o que dependia dela; reabrir desfaz isso, em grupo. Cancelar e desistir pedem um **motivo** (reason) numa frase, que vai para o `## Log`.
- **Ideia (idea):** um plano ainda por mapear, em `agent_plans/_ideas/<slug>.md`. O `refine` a afina por perguntas até ela ficar pronta para mapear; a linha `Open questions:` conta o que ainda está por decidir.
- **Plano concluído / plano arquivado (done plan / archived plan):** um plano é ativo enquanto alguma task não está `done`, `cancelled` nem `abandoned`, concluído quando todas estão, e arquivado depois que `task.sh archive --yes` o move para `agent_plans/_archive/<plano>/`. O `status.sh --json` diz qual na chave de topo `plan_state` (`active`, `done`, `archived`).
- **`_archive/` e `SUMMARY.md`:** a pasta dos planos arquivados, que não é um plano para quem procura planos ativos, e o arquivo na raiz de cada um, com uma metade de dados (datas, faixas de fases, contagens, tokens, PR) e uma narrativa que o agente escreve.
- **Linha do tempo (timeline):** `notes/timeline.tsv`, uma linha por evento do plano (reclamar, fechar, devolver, início e fim de corrida, bastão), acrescentada pelos scripts e lida pelo detalhe da task e pela aba Histórico.
- **`Tokens:`:** a chave do cabeçalho com os tokens que uma task gastou, somada por um hook e nunca escrita à mão.
- **Objetivo (goal):** a seção `## Objetivo` (ou `## Goal`) de uma task, lida inteira por todo leitor como a chave `goal` do `status.sh --json`.
- **Mapear (map):** transformar um documento ou uma ideia num plano; também o `MAP.md`, a lista gerada das tasks por fase.
- **Corrida / piloto automático / condutora / trabalhador (run / autopilot / conductor / worker):** uma execução do piloto automático; a sessão que o conduz; cada subagente que executa uma task.
- **Bastão (handoff):** o registro de onde a sessão parou, para outra continuar sem a conversa.
- **Fronteira (boundary):** o que o piloto automático pode fazer sem perguntar ao dono (`boundary.sh`).
- **Janela de uso (usage window):** a cota de 5 horas da assinatura, que o piloto automático pode consultar antes de começar.
- **Contrato (contract):** as chaves e os valores que os scripts leem, versionados no `plan.json` (`contract`).
- **Modelo / carimbo de versão (template / version stamp):** os arquivos copiados para cada plano; a linha `# scripts_version:` que diz de que versão é a cópia.
- **Perfil (profile):** `full` ou `lean`. O `full` tem `spec/`, `research/`, `prototypes/`, um review no fecho de toda fase e as fases adiante em `draft`; o `lean` é para um plano pequeno, com todas as tasks escritas por inteiro e nada disso.
- **Forma (shape):** `wide` (larga) ou `narrow` (estreita), a chave `shape` do `plan.json`. Um plano largo é cortado para muitos agentes ao mesmo tempo: cada fase tem uma fundação (`Role: contract`), folhas que são donas dos seus arquivos (`Role: leaf`), uma montagem e uma verificação; um plano estreito é cortado por entrega de produto. Ausente vale `narrow`.
- **Owns / Role:** as chaves de cabeçalho de um plano largo. `Owns:` lista os globs dos arquivos que a task altera, e duas tasks sem caminho de `Blocked by:` entre elas não podem se sobrepor; `Role:` é `contract`, `leaf`, `assembly` ou `verify`. O `status.sh` usa o `Owns:` para sugerir quais tasks podem rodar ao mesmo tempo.
- **Task pausada (paused task):** uma task `in-progress` com um id de `Blocked by:` que não está `done`, em geral um fix do contrato. Ela para, guarda o `Next step:` e retoma depois do fix; o `status.sh --json` a marca com `"paused": true`.
- **Nível de suporte:** o que um agente consegue fazer com o plan-relay: 1, protocolo (seguir o README do plano); 2, comandos (as skills); 3, piloto automático.
- **Adaptador / hospedeiro / provedor (adapter / host / provider):** o que só um agente usa; o que só um editor ou aplicativo usa; a parte do hospedeiro que fala com um agente.
- **Marcador (marker):** um `{{AGENT_…}}` no `core/` que o build preenche a partir do `agent.conf` do adaptador.

## Princípios de desenho

- **Scripts copiados para o plano, autossuficientes.** O `status.sh`, o `task.sh` e o `map.sh` vivem dentro de cada plano e não dependem do plugin instalado. Por quê: o plano é do projeto e anda com ele (outra máquina, outro agente, nível de suporte 1); atualizar o plugin não muda como se comporta um plano já em curso. O código que eles partilham (o leitor e o escritor do cabeçalho da task, os textos de cada língua) é embutido em cada script pelo `tools/script-strings.sh`, não carregado de fora, e o carimbo `# scripts_version:` diz de que versão é a cópia.
- **Um contrato escrito, com suíte de conformidade.** O formato do plano é um [contrato](core/contract/contract.md) escrito, com JSON Schema e uma suíte de conformidade (`core/contract/conformance/`) em que passam tanto o `status.sh`/`task.sh` quanto o `@plan-relay/reader`. Por quê: as mesmas regras têm duas implementações, uma em shell e outra em TypeScript, e a suíte é o que as mantém iguais.
- **`dist/` gerado e versionado.** O plugin instalável é gerado pelo `tools/build.sh` e entra no mesmo commit da fonte; o CI recusa um `dist/` desatualizado (`--check`). Por quê: um plugin do Claude Code só lê arquivos da própria pasta, e um marketplace git lê o repositório como está, sem passo de build.
- **Harness de teste em shell, sem dependência.** As suítes shell são `sh` puro, com um harness feito em casa ([tools/tests/lib.sh](tools/tests/lib.sh)). Por quê: testar scripts POSIX não deve exigir bats, Node nem Python; as suítes rodam igual no macOS, no Ubuntu do CI e num container, onde quer que rodem os scripts que elas testam.
- **Sem `set -eu` nos scripts do plano e do plugin.** Os scripts que rodam na máquina de quem usa (`core/`, `agents/`) tratam cada erro onde ele acontece, com mensagem e código de saída próprios. Por quê: o `set -e` se comporta de forma diferente entre shells e é ignorado em silêncio dentro de funções chamadas de um `if`, `&&` ou `||`, então esconde a causa da falha em vez de mostrá-la; o `set -u` quebra com variáveis de ambiente opcionais. A escolha é deliberada, não um esquecimento. O `tools/ci-tools.sh`, um script curto de download do CI sem variáveis opcionais, é a única exceção.
- **Um núcleo sem agente nem editor.** O que é do Claude Code fica em `agents/claude-code/`; o que é do Antigravity fica em `agents/antigravity/` e `hosts/antigravity/`; o que é do VS Code fica em `hosts/vscode/`. Por quê: o formato do plano é aberto, e outro agente ou outro editor entram com um adaptador, um provedor ou um hospedeiro, sem tocar no `core/`. O `core/` escreve marcadores `{{AGENT_…}}` onde vai a sintaxe de invocação, e cada adaptador os preenche. O desenho de terceiro hospedeiro que moldou `actionsInRow` e a injeção da raiz do plugin em `SessionStart` (sem deixar `${CLAUDE_PLUGIN_ROOT}` no corpo das skills) também atende diretamente ao Antigravity e a aplicativos desktop semelhantes ao ZCode.
- **O painel não roda scripts do workspace.** O reader calcula o estado em TypeScript. Por quê: abrir uma pasta não deve executar código dela. Uma exceção, escrita aqui: o pane do Claude Code roda só o `task.sh` do próprio plano, só depois de você confirmar, para desistir de uma task, reabri-la e mover um plano para `agent_plans/_trash/`. Abrir o pane só lê, em TypeScript. Por quê: assim os locks e os bytes gravados são os do contrato, e nada roda sem que você tenha pedido.
- **Paralelismo por arquivos, não só por repositórios.** Num plano largo, o `status.sh` sugere as tasks para rodar juntas pelos globs do `Owns:`, e o `map.sh` recusa duas tasks cujo `Owns:` se sobrepõe sem caminho de `Blocked by:` entre elas. Por quê: o caso comum é um repositório só, e o `Repos:` sozinho serializaria tudo; o que de fato colide são os arquivos, então o plano os declara e os scripts os conferem, em shell e no reader.
- **Comandos literais nas skills.** Uma chamada de shell por comando, sem `$VAR`, `$(…)`, pipes nem `&&` ([agents/claude-code/COMMANDS.md](agents/claude-code/COMMANDS.md), [agents/antigravity/COMMANDS.md](agents/antigravity/COMMANDS.md)). Por quê: o sistema de permissões do agente confere cada chamada contra regras; um comando composto não casa e, no piloto automático, ninguém está ali para aprovar.
