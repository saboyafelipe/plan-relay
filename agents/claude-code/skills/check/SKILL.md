---
name: check
description: Confere o ambiente do plan-relay (jq, git, shell, CLI e login do agente, plugin instalado e em dia, node, Workflow, leitura da pasta do plugin) e cada recurso nativo do Claude Code que as skills usam, e explica cada falta com o jeito de resolver ou a reserva, sem instalar nada sem perguntar. Usar quando perguntarem o que falta instalar, se o plugin está em dia, que recursos nativos esta instalação tem ou por que o piloto não roda, e antes do primeiro piloto numa máquina nova.
argument-hint: "(nada)"
---

# Check — conferir o ambiente

O ambiente se confere em duas partes. O script `<plugin>/scripts/check.sh`, a mesma fonte do pré-voo do `{{AGENT_PLUGIN_SKILL_PREFIX}}run` e do painel, confere o que um script vê; esta skill o roda, lê o JSON e explica. A seção «Recursos nativos (só o agente)» confere o que só você vê: as ferramentas desta sessão. As verificações do script não se repetem aqui, e o que nenhuma das duas partes confere, a skill não afirma.

## Comandos

A primeira chamada desta skill é `Read` de `<plugin>/COMMANDS.md`, sozinha, antes de qualquer `Bash`, e ele vale para cada comando dela. `<plugin>` é o caminho absoluto da linha que começa por `plan-relay plugin root:` no contexto da sessão. Sem essa linha, não rodar nada e dizer ao usuário: «A linha `plan-relay plugin root:` não está no contexto desta sessão: o hook `SessionStart` do plugin não rodou. Confira se o plugin está instalado e habilitado e abra uma sessão nova.» É também um achado do check: sem a linha, o plugin não está ativo nesta sessão.

## Passos

1. Rodar `sh <plugin>/scripts/check.sh --json` e ler a saída inteira. Código 0: nada obrigatório falta; 1: falta algo obrigatório; 2: uso errado (não deveria acontecer; mostrar o stderr).
2. Ler o objeto: `ok` e, em `checks[]`, para cada item, `id`, `status` (`ok`, `missing`, `warning`, `unknown`), `required` e `detail`. Um `id` que esta skill não conhece mostra-se do mesmo jeito, pelo `detail`: ids novos podem aparecer.
3. Conferir os recursos nativos, pela seção «Recursos nativos (só o agente)» abaixo.
4. Escrever a resposta como texto da mensagem, inteira, antes do cartão do passo 5, nesta ordem. O cartão não a substitui: quem roda o check veio por esta lista, e há onde o cartão mostre só a pergunta e os rótulos.
   - **Uma linha de veredito:** «Tudo em dia» quando todo item está `ok` e todo recurso nativo está na sessão; «Nada obrigatório falta, mas há avisos» quando `ok` é `true` e algum item não está `ok` ou algum recurso falta; «Falta o obrigatório» quando `ok` é `false`.
   - **Falta e algo não funciona** (status `missing` ou `warning` de todo id, menos `node` e `workflow-disabled`), obrigatórios primeiro: o `id`, se é obrigatório ou opcional, o `detail` (que traz como resolver) e, em uma frase, o que deixa de funcionar sem isso — pela tabela «O que cada verificação diz».
   - **Falta e há reserva:** cada recurso nativo que falta na sessão e os ids `node` e `workflow-disabled` quando não estão `ok`, uma linha cada: o recurso, o `detail` quando vem do script e o que cai para a reserva — pela tabela dos recursos nativos. Nada quebra aqui: o plugin funciona como antes do recurso.
   - **O que não deu para saber** (status `unknown`): o `id` e o `detail`. `unknown` nunca é erro: diz que a verificação não tem como responder aqui (sem rede, sem o CLI, sem `jq`).
   - **O que está em dia:** uma linha só, com os ids `ok` e os recursos encontrados.
   - **Sempre declarados:** a linha dos hooks, do fim da seção dos recursos nativos.
5. Só depois de escrita a resposta do passo 4: se algo faltar e o `detail` trouxer um comando de instalação ou de ativação, perguntar com `{{AGENT_ASK_TOOL}}` se o usuário quer que você rode esse comando agora, um item por opção, mais «Não, eu resolvo». Nunca instalar, ativar, atualizar nem fazer login sem essa resposta. Login (`agent-auth`) é sempre do usuário: mostrar o comando e não rodá-lo. Depois de rodar o que ele escolheu, rodar o passo 1 de novo e mostrar só o que mudou.

## Recursos nativos (só o agente)

Para cada recurso, procurar a ferramenta na lista de ferramentas desta sessão, carregada ou adiada. Uma adiada carrega com `ToolSearch` e a consulta da tabela; os nomes podem ir numa consulta só (`select:<a>,<b>,…`). Presente: o recurso está. Ausente (fora da lista, e o `ToolSearch` não a devolve): o recurso falta, e vale a reserva. Um nome com prefixo de servidor (`mcp__…__`) procura-se também pelo sufixo, porque outro cliente ou outra versão pode dar outro prefixo; uma ferramenta que mudou de nome por inteiro conta como falta. Não chamar nenhuma dessas ferramentas: só conferir se existem.

| Recurso | Procurar | Sem ele (reserva) |
| :--- | :--- | :--- |
| Ferramentas de sessão do app | `ToolSearch` `select:mcp__ccd_session__start_session` | o `{{AGENT_PLUGIN_SKILL_PREFIX}}plan` roda a task na sessão atual, sem abrir uma sessão própria. |
| Gestão de sessões do app | `ToolSearch` `select:mcp__ccd_session_mgmt__get_session,mcp__ccd_session_mgmt__list_sessions,mcp__ccd_session_mgmt__archive_session` | o `{{AGENT_PLUGIN_SKILL_PREFIX}}plan` e o `{{AGENT_PLUGIN_SKILL_PREFIX}}run` reclamam sem `--desktop-session`, e o `{{AGENT_PLUGIN_SKILL_PREFIX}}archive` diz que neste agente não há sessão a arquivar; só a aba Code do app Desktop tem essas ferramentas. |
| Plan mode | `ToolSearch` `select:EnterPlanMode,ExitPlanMode` (as duas) | o `{{AGENT_PLUGIN_SKILL_PREFIX}}map` apresenta o desenho em texto e espera a resposta na conversa. |
| Prévia nos cards de pergunta | `ToolSearch` `select:AskUserQuestion`, e o campo `preview` por opção no esquema dela | o `{{AGENT_PLUGIN_SKILL_PREFIX}}map` e o `{{AGENT_PLUGIN_SKILL_PREFIX}}refine` mostram as opções em texto antes do card, e o `{{AGENT_PLUGIN_SKILL_PREFIX}}plan` põe na descrição de cada opção de uma `decision` o que a prévia mostraria. |
| Workflow | `ToolSearch` `select:Workflow`; o `workflow-disabled` do script diz se foi desligado | o `{{AGENT_PLUGIN_SKILL_PREFIX}}run` usa o modo de subagentes, com os trabalhadores em background. Ausente com `workflow-disabled` `ok`: a conta ou a versão não o tem (no plano Pro, liga-se em `/config`). |
| Telas (MCP Apps) | `ToolSearch` `select:mcp__plugin_{{PLUGIN_NAME}}_plan-relay__show_plan_graph,mcp__plugin_{{PLUGIN_NAME}}_plan-relay__show_run_summary`, ou uma ferramenta cujo nome termina em `__show_plan_graph` ou `__show_run_summary` | o agente responde em texto (o grafo do plano, o resumo do run). Com `node` `missing`, a causa é ele; com `node` `ok`, este cliente não anuncia telas (o CLI no terminal não as tem). |
| Tarefas agendadas | `ToolSearch` `select:mcp__scheduled-tasks__create_scheduled_task` | o resumo diário roda à mão (`summary.sh`); só o app Desktop tem tarefas agendadas. |
| Notificação push | `ToolSearch` `select:PushNotification` | os avisos do piloto ficam no diário e na mensagem final dele. |

**Sempre declarados, nunca detectados:** os hooks `PreCompact`, `FileChanged`, `Stop`, `PreToolUse` e `SubagentStop` vão no `hooks.json` do plugin para toda versão; uma versão que não conhece um evento o ignora, e os outros hooks rodam. Não há como saber daqui se rodam, por isso as reservas deles ficam sempre ligadas: o aviso de contexto por estimativa (no lugar do `PreCompact`) e o polling de um minuto do painel (no lugar do `FileChanged`). `Stop`, `PreToolUse` e `SubagentStop` são guardas: as regras das skills e do `task.sh` valem com ou sem eles. Dizer isso numa linha, sem contar como falta.

## O que cada verificação diz

| id | Sem ela |
| :--- | :--- |
| `jq` (obrigatória) | o `selftest.sh`, o `summary.sh` e a janela de 5 h não rodam; o piloto não começa. |
| `git` | não há commits do plano nem dos entregáveis. |
| `os`, `shell` | informativas; `warning` em `shell` quer dizer sistema onde os scripts não foram provados (no Windows, usar Git Bash ou WSL). |
| `agent-cli` | não há como conferir o plugin nem o login, e a janela de 5 h não tem sonda. |
| `panel-version` | o Claude Code instalado é mais velho que o mínimo de que o painel precisa (o `detail` traz as duas versões): só o painel do Plan Relay fica de fora, o resto do plugin continua funcionando. Atualizar com `claude update` e abrir uma sessão nova. `unknown` quer dizer que o mínimo ou a versão não puderam ser lidos (fora de um pacote gerado, por exemplo): nada a corrigir. |
| `agent-auth` | o CLI está instalado, mas uma sessão nova (a de um trabalhador, a de um teste isolado) para no pedido de login. |
| `plugin` | as skills e o hook de contexto não estão nesta máquina; sem o hook, a condutora não recebe o aviso de limite. |
| `plugin-current` | a versão instalada é mais velha que a pasta de origem: as skills em uso não são as do repositório. Depois de atualizar, abrir uma sessão nova. Ou a versão é a mesma, mas a cópia do cache (o `installPath` do `detail`) difere da pasta de origem: o CLI lê a origem, a Agents window do VS Code lê a cópia e mostra skills velhas. O `plugin update` não renova a cópia; reinstalar sim, com os dois comandos do `detail` (`uninstall` e `install`, no escopo que ele diz). Se depois disso o check ainda acusar a cópia, a saída é apagar a pasta do `installPath` e instalar de novo: apagar só com a confirmação da pessoa, nessa pasta e em nenhuma outra. |
| `node` | há reserva: o servidor MCP do plugin não sobe, então as telas (grafo do plano, resumo do run) não aparecem e o agente responde em texto. Instalar o Node.js e abrir uma sessão nova. |
| `read-plugin-dir` | a pasta do plugin fica fora das pastas de trabalho: no modo de permissão manual, o Claude Code pede aprovação na primeira leitura dela («Read outside the working directories»), e um trabalhador do `{{AGENT_PLUGIN_SKILL_PREFIX}}run` em segundo plano tem essa leitura recusada, sem ninguém para aprovar. O auto mode lê sem perguntar. O plugin não tem como declarar essa leitura; o `detail` traz a regra exata, com o caminho da pasta por extenso, e o arquivo onde salvá-la (`permissions.allow` das configurações do usuário). Salvar é escolha do usuário: mostrar a regra, sem editar as configurações dele. `ok` quer dizer que um arquivo de configurações já cita a pasta (ou uma acima dela); a leitura é pelo texto, sem distinguir `allow` de `deny`. |
| `workflow-disabled` | há reserva: `warning` quer dizer que o Workflow foi desligado (o `detail` diz por quê: a variável ou o arquivo de configurações); o `{{AGENT_PLUGIN_SKILL_PREFIX}}run` usa o modo de subagentes. Religar é escolha do usuário: mostrar como, sem editar as configurações dele. |

Esta skill não escreve arquivo nenhum e não faz commit.
