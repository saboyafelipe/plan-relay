[English](README.md) | **Português**

# plan-relay

[![CI](https://github.com/saboyafelipe/plan-relay/actions/workflows/ci.yml/badge.svg)](https://github.com/saboyafelipe/plan-relay/actions/workflows/ci.yml) [![Versão no Visual Studio Marketplace](https://img.shields.io/visual-studio-marketplace/v/saboyafelipe.plan-relay)](https://marketplace.visualstudio.com/items?itemName=saboyafelipe.plan-relay) [![Licença: MIT](https://img.shields.io/github/license/saboyafelipe/plan-relay)](LICENSE)

Planos de trabalho em tasks, executados por agentes de código, uma task por sessão. Você escreve (ou mapeia de um documento) um plano; o agente executa task a task, retoma de onde parou e, no piloto automático, conduz o plano inteiro e para quando precisa de você.

Hoje o plan-relay entrega adaptadores e painéis para **Claude Code** + **VS Code** (`hosts/vscode/`, `agents/claude-code/`) e para **Antigravity** (`hosts/antigravity/`, `agents/antigravity/` — painel de controle MCP App, skills, subagente `worker`, hooks e piloto automático opcional via `run_workflow`).

![Painel do plan-relay no VS Code, com um plano de exemplo](docs/panel.pt-BR.png)

## Requisitos

- **Claude Code** ou **Antigravity**, onde rodam as skills do plugin.
- **`jq`** no PATH. O rodapé do painel avisa quando falta.
- **No Windows,** Git Bash ou WSL: os scripts são `sh`. Arquivos de task salvos com fim de linha CRLF são lidos como os LF, mas o CI roda só em macOS e Linux: o Windows não é testado lá.
- **Node** para o plugin do Antigravity, que roda o servidor MCP com ele; **Node e npm** para compilar qualquer um dos pacotes a partir de um clone.

## Instalar, atualizar e remover

O [`install.sh`](install.sh) instala, atualiza, remove e lista o Plan Relay em cada host, a partir dos pacotes lançados. Ele não precisa de clone:

```sh
curl -fsSL https://raw.githubusercontent.com/saboyafelipe/plan-relay/main/install.sh | sh -s -- <host> <ação>
```

Para ler o script antes de rodar, baixe-o primeiro: `curl -fsSLO https://raw.githubusercontent.com/saboyafelipe/plan-relay/main/install.sh` e depois `sh install.sh <host> <ação>`. Os exemplos abaixo usam essa forma.

| Ação | Claude Code | Antigravity | VS Code |
|---|---|---|---|
| Instalar | `sh install.sh claude-code install` | `sh install.sh antigravity install` | `sh install.sh vscode install` |
| Atualizar | `sh install.sh claude-code update` | `sh install.sh antigravity update` | `sh install.sh vscode update` |
| Remover | `sh install.sh claude-code uninstall` | `sh install.sh antigravity uninstall` | `sh install.sh vscode uninstall` |
| O que está instalado, de onde, e as skills | `sh install.sh claude-code status` | `sh install.sh antigravity status` | `sh install.sh vscode status` |
| Instalar ou remontar a partir de um clone | `sh install.sh claude-code install --from <clone>` | `sh install.sh antigravity install --from <clone>` | `sh install.sh vscode install --from <clone>` |

- **Claude Code:** adiciona o marketplace no branch `claude-code-stable`, que tem a última versão lançada, e instala o `plan-relay-pt-br` (skills em português do Brasil, comandos `/plan-relay-pt-br:…`) ou o `plan-relay` (skills em inglês). O pacote segue o `$LANG`; `--lang pt-BR` ou `--lang en` escolhe. Instale um dos dois, não ambos. `--scope project` instala no projeto atual em vez de no seu usuário. Abra uma sessão nova depois de instalar ou atualizar.
- **Antigravity:** baixa o pacote da última release `antigravity-v*`, confere com o `SHA256SUMS` da release e extrai em `~/.gemini/config/plugins/plan-relay/`, onde o Antigravity o encontra; `--version X.Y.Z` escolhe uma release. Se a conferência falhar, nada é instalado e a cópia que você tinha fica. O plugin precisa de `node` e `jq` no `PATH`. Reinicie o Antigravity, ou abra uma conversa nova, para carregá-lo.
- **VS Code:** instala o `saboyafelipe.plan-relay` da loja pelo CLI do editor; `--editor cursor` (ou `codium`…) para outro editor. Enquanto só houver pre-release, instala a pre-release. A extensão também instala o plugin do Claude Code pelo painel.

**A partir de um clone,** para testar o que ainda não foi lançado: `--from <clone>` vale para `install` e `update` em todos os hosts. Rode antes `npm ci --ignore-scripts` no clone (e `npm ci --ignore-scripts --prefix hosts/mcp-app` para o Antigravity); o script diz o que falta.

- **Claude Code:** o marketplace passa a ser o clone, que o Claude Code lê a cada sessão; `update --from` remonta o `dist/` (`tools/build.sh`) depois de uma mudança em `core/` ou `agents/`. Um marketplace já adicionado de outra origem fica como está até você passar `--switch`, que remove o plugin de todos os escopos e o instala de novo no `--scope`.
- **Antigravity:** monta o plugin a partir do clone na mesma pasta. É uma cópia, então rode `update --from` depois de cada mudança. O `status` diz de onde veio cada cópia (`release …` ou `local <clone> @ <commit>`), e o `install` sem `--from` troca uma cópia local pela da release, mesmo com a mesma versão.
- **VS Code:** empacota o `.vsix` do clone e instala por cima do da loja. Desligue a atualização automática da extensão, ou a próxima versão da loja substitui a sua.

À mão, os mesmos passos são:

- **Claude Code:** `claude plugin marketplace add saboyafelipe/plan-relay#claude-code-stable` e `claude plugin install plan-relay-pt-br@plan-relay`; `claude plugin marketplace update plan-relay` e `claude plugin update plan-relay-pt-br@plan-relay`; `claude plugin uninstall plan-relay-pt-br@plan-relay` e `claude plugin marketplace remove plan-relay`; `claude plugin list`. Um marketplace adicionado sem o `#claude-code-stable` lê o `main`, o estado em desenvolvimento: remova e adicione de novo.
- **Antigravity:** baixe o `plan-relay-antigravity-<versao>.tar.gz` e o `SHA256SUMS` da release, rode `sha256sum -c SHA256SUMS` e depois `tar -xzf plan-relay-antigravity-<versao>.tar.gz -C ~/.gemini/config/plugins`; para remover, apague a pasta `plan-relay`. Com o CLI do Antigravity, `agy plugin list` e `agy plugin uninstall plan-relay` também servem. O [hosts/antigravity/README.pt-BR.md](hosts/antigravity/README.pt-BR.md) tem os detalhes.
- **VS Code:** `code --install-extension saboyafelipe.plan-relay` (`--pre-release` enquanto só houver pre-release), `--force` para atualizar, `code --uninstall-extension saboyafelipe.plan-relay`, `code --list-extensions --show-versions`.

## Primeiro uso

1. Instale o plugin do Claude Code e a extensão do VS Code, como na seção acima: `sh install.sh claude-code install` e `sh install.sh vscode install`.
2. Numa sessão do Claude Code na raiz do seu projeto, mapeie um documento: `/plan-relay-pt-br:map <documento>.md`. A skill desenha as tasks, espera a sua aprovação e escreve o plano em `agent_plans/<nome>/`.
3. Abra o projeto no VS Code, confie no workspace quando ele perguntar, abra o painel (ícone «Plan Relay» da barra lateral secundária) e clique em «Executar» numa task livre, ou em «Conduzir» para o piloto automático.
4. Se algo faltar no ambiente, `/plan-relay-pt-br:check` diz o que é e como resolver.

Usa **Antigravity** em vez de Claude Code + VS Code? O `sh install.sh antigravity install` instala o plugin multilíngue (painel, skills, worker e hooks); o [hosts/antigravity/README.pt-BR.md](hosts/antigravity/README.pt-BR.md) o descreve.

## O pane no Claude Code

O próprio Claude Code também mostra os planos, num pane «Plan Relay» que o plugin traz, com as mesmas abas do painel do VS Code (Agora, Planos, Histórico, Ideias).

- **Onde aparece:** ele abre sozinho no terminal (quando a janela tem 144 colunas ou mais) e na aba Code do aplicativo Desktop, sempre que o projeto tem `agent_plans/` na raiz. No VS Code ele não abre, porque a extensão já mostra o painel ali. `/plan-relay-panel` o reabre em qualquer superfície, mesmo num projeto sem `agent_plans/`. No app Desktop, enquanto o pane está fechado num projeto com `agent_plans/`, um botão «Abrir o Plan Relay» na faixa acima do prompt o reabre com um clique, porque nenhum menu do app abre o pane de um plugin.
- **Versão mínima:** Claude Code 2.1.337 ou mais novo. O `/plan-relay-pt-br:check` avisa quando a instalada é mais antiga, e só o pane fica de fora: as skills continuam funcionando.
- **Ações:** os botões que pedem trabalho do agente (executar uma task, conduzir o plano, mapear ou refinar uma ideia) rodam a skill na sessão atual. Desistir de uma task, reabri-la e apagar um plano são feitos pelo próprio pane, depois de uma confirmação, com o `task.sh` do plano. Um plano apagado vai para `agent_plans/_trash/`, de onde dá para recuperá-lo (no VS Code ele vai para a lixeira do sistema).
- **O que difere do painel do VS Code:** uma lista curta, em [docs/claude-code-pane.pt-BR.md](docs/claude-code-pane.pt-BR.md).

## De um plano concluído ao arquivo

O painel tem quatro abas. Agora e Planos mostram só os planos ativos, aqueles com alguma task que ainda não está `done`, `cancelled` nem `abandoned`. Um plano com todas as tasks encerradas sai dessas abas e vai para o Histórico.

1. **Concluído.** O plano ainda está em `agent_plans/<plano>/`. O Histórico o lista no topo, em «Concluídos, por arquivar», com o botão «Arquivar».
2. **Arquivar.** «Arquivar» (ou `/plan-relay-pt-br:archive <plano>`) roda a skill `archive`. Ela recusa um plano com task aberta, escreve o `SUMMARY.md` do plano, propõe colher o que vale guardar e, no app Desktop, propõe arquivar as sessões em que as tasks rodaram (no Antigravity, use «Arquivar concluídas» no painel). Também limpa os worktrees e os branches locais que sobraram, perguntando antes do que não é seguro, e termina com `sh agent_plans/<plano>/task.sh archive --yes`.
3. **Arquivado.** A pasta inteira passa a estar em `agent_plans/_archive/<plano>/`, que não é um plano para quem procura planos ativos. Um nome já ocupado vira `<plano>-2`, `-3`… O Histórico lista os planos arquivados abaixo dos concluídos, do mais recente para o mais antigo.

O `SUMMARY.md` tem duas metades. A de dados é gerada dos cabeçalhos das tasks, dos diários do piloto e da linha do tempo: as datas, a faixa de tempo de cada fase, as tasks concluídas, canceladas e abandonadas, as subtasks, as escaladas, as corridas, os tokens e o link do PR do plano. A narrativa é o texto que o agente escreve abaixo do título: o que foi entregue, as decisões que importam e as lições. Os tokens de cada sessão são somados por um hook numa linha `Tokens:` do cabeçalho da task, e os eventos do plano (reclamar, fechar, corridas, passagens de bastão) são acrescentados a `notes/timeline.tsv`.

No Histórico, um plano arquivado tem um cartão com a duração, as tasks, uma faixa das suas fases no tempo, os tokens e o link do PR. Um clique abre a tela do resumo. O detalhe de uma task mostra o objetivo, os tokens e a linha do tempo, e o painel desenha o grafo de dependências de um plano com o caminho crítico.

## No app Claude Desktop

Na aba Code do app Claude Desktop, o plugin usa o que o app oferece além do pane:

- **Telas na conversa:** o servidor MCP do plugin desenha três telas de leitura: o grafo do plano, o resumo do run (os totais, as fases com uma tabela de tasks com resultado, nível · modelo, tempo, tokens e escalada, o que sobra para você, a telemetria por modelo e os commits por enviar) e os passos completos e o checklist de uma task `human`. Peça por palavras («mostre o grafo de `<plano>`») ou use os botões «Ver grafo», «Ver resumo da corrida» e «Passos completos ›» do pane. O servidor precisa do `node` no PATH.
- **Pane com «Esperando por você» e revisão do run:** a primeira aba, Agora, abre com as tasks `decision` e `human` que esperam por você e recebe a sua resposta, e o cartão de cada plano tem a seção «Último run», lida do diário mais novo do piloto.
- **Modo Workflow do `/plan-relay:run`:** o piloto roda como um script determinístico (ferramenta `Workflow`) que lança um worker por task livre, cada um na sua worktree do git, confere cada relatório, relança uma vez num modelo mais forte quando um worker falha e tem um revisor ao fim de cada fase. Sem a ferramenta, o run é o mesmo piloto com subagentes em background.
- **Uma sessão por task:** o `/plan-relay:plan <plano>` pode abrir a task escolhida numa sessão nova do app, com título, aninhada sob a atual na barra lateral, quando você escolhe «Nova sessão» no cartão do briefing. A sessão nova reclama a task sozinha.
- **Plan mode e prévias:** o `/plan-relay:map` submete o desenho à sua aprovação antes de escrever qualquer coisa, e o `map` e o `refine` mostram as opções de uma pergunta lado a lado.
- **Agendamento:** o `/plan-relay:schedule` mostra um cartão (título, horário, pasta, modelo e o prompt exato) e, com o seu sim, cria a tarefa agendada que escreve o resumo diário dos seus planos (só leitura). Ele diz em que modo de permissão a tarefa ficou salva.
- **Hooks de ciclo de vida:** o `Status:` do cabeçalho de uma task não se escreve fora do `task.sh`; uma sessão com task em andamento não termina sem o `Next step:` no `## Log`; compactar o contexto guarda as tasks em andamento e os próximos passos; e o relatório de um worker é conferido contra a forma que o piloto espera.

## Quando um recurso falta

Cada recurso nativo é usado quando a sessão o tem, e tem uma reserva quando não o tem. Nenhuma versão mínima do Claude Code é declarada. O `/plan-relay:check` testa cada um e diz qual falta e o que cai para a reserva; quando uma chamada falha ou é recusada no meio de uma skill, a skill usa a reserva naquele passo, diz isso numa linha e não tenta de novo.

| Recurso | Com ele | Sem ele |
|---|---|---|
| Ferramentas de sessão do app | Cada task roda numa sessão própria | A task roda na sessão atual |
| Plan mode | O `map` submete o desenho e só escreve depois da sua aprovação | O `map` mostra o desenho em texto e espera a sua resposta na conversa |
| Prévia nos cards de pergunta | O `map` e o `refine` mostram as opções lado a lado | Texto antes do card |
| Workflow | O `run` usa o script determinístico | O `run` usa o conductor com subagentes em background. O `check` também avisa quando o Workflow está desligado nas configurações ou por `CLAUDE_CODE_DISABLE_WORKFLOWS` |
| Hook `PreCompact` | O resumo guarda as tasks em andamento e os próximos passos | O aviso de contexto por estimativa, que fica sempre ligado |
| Hook `FileChanged` | O pane atualiza quando um arquivo do plano muda | O pane confere os arquivos do plano a cada minuto |
| MCP Apps | Grafo, resumo do run e passos de uma `human` aparecem como telas | O agente responde em texto. O `check` avisa quando falta o `node` |
| Tarefas agendadas | O `schedule` cria o resumo diário | O `schedule` diz que só o app Desktop tem tarefas agendadas e dá o comando para rodar à mão: `sh <plugin>/scripts/summary.sh agent_plans/<plano>` |

Hooks não se detectam: vão sempre declarados, e uma versão que não conhece um evento o ignora.

## Leitura da pasta do plugin

As skills leem arquivos da própria pasta do plugin (o `COMMANDS.md`, o prompt do trabalhador do piloto), que fica fora do seu projeto. No modo de permissão manual, o Claude Code pergunta uma vez por sessão, na primeira dessas leituras, com o diálogo «Read outside the working directories». O auto mode lê sem perguntar, então o diálogo só aparece fora dele. Um trabalhador do `/plan-relay-pt-br:run` em segundo plano não tem quem responda ao diálogo, e a leitura dele é recusada.

Um plugin não pode se dar essa leitura. Para nunca ser perguntado, salve uma regra de permissão para a pasta do plugin nas configurações do usuário (`~/.claude/settings.json`). O `/plan-relay-pt-br:check` mostra a regra exata, com a sua pasta por extenso; para um plugin instalado do marketplace ela tem esta forma, com a pasta acima da versão para que uma atualização continue coberta:

```json
{
  "permissions": {
    "allow": ["Read(//home/dev/.claude/plugins/cache/plan-relay/plan-relay-pt-br/**)"]
  }
}
```

## Um arquivo de task

Cada task é um arquivo Markdown numa pasta de fase do plano, `agent_plans/<plano>/phase-<n>-<slug>/`. As linhas acima do título são o cabeçalho que os scripts e o painel leem; as seções abaixo dele são para o agente e para você. Resumido:

```markdown
Status: in-progress
Started: 2026-03-02T09:14Z
Type: code
Track: busca
Tier: mid
Blocked by: <o ID da task que escreve as receitas>

# <ID> - Índice de ingredientes

## Objetivo
O build escreve `saida/indice.json`, que liga cada ingrediente às receitas que o usam.

## Ler antes
## Entregáveis
## Passos

## Done when
- [x] `npm test -- indice` passa, com o ingrediente comum listando as duas receitas.
- [ ] `## Log` preenchido.

## Log
### 2026-03-02 — sessão 1
- Feito: o índice e o teste dele, verde.
- Next step: chamar o índice no `build` e conferir `saida/indice.json`.
```

O `Status:` muda só pelo `task.sh` do plano (`claim`, `close`…), e o `close` recusa enquanto restar um `- [ ]` em `## Done when`. Uma sessão que para escreve o `Next step:` no `## Log`, e a seguinte, dias depois e sem memória desta, retoma dali. As chaves e os marcadores do contrato ficam em inglês; o resto segue a língua do plano. O arquivo inteiro está em [fixtures/task-example.pt-BR.md](fixtures/task-example.pt-BR.md); cada chave está no [contrato do plano](core/contract/contract.md) (em inglês).

## Planos largos

Ao mapear um plano, a skill `map` pergunta «tempo ou custo», ao lado do perfil. Com «custo», o plano é cortado como antes, uma entrega depois da outra. Com «tempo», é cortado largo, para muitos agentes ao mesmo tempo, e o `plan.json` registra `"shape": "wide"`. Cada fase passa a ter uma fundação (os contratos: tipos, interfaces, stubs e os testes de contrato, em red), folhas que rodam em paralelo, uma montagem e uma verificação.

Um plano largo acrescenta duas chaves de cabeçalho a cada task:

- **`Owns:`**, os globs dos arquivos que a task altera, separados por vírgula (`Owns: core/parser/**, core/parser.test.ts`). Duas tasks sem caminho de `Blocked by:` entre elas não podem ser donas de arquivos que se sobrepõem; o `map.sh` recusa o par, e o `status.sh` sugere rodar juntas só as tasks que não colidem.
- **`Role:`**, um entre `contract`, `leaf`, `assembly` ou `verify`. Toda task de um plano largo tem um.

O `close` também roda de novo os comandos que provam a task: um item do `## Done when` que seja só um comando entre crases (``- [x] `npm test` ``) roda com limite de 300 segundos, e uma falha recusa o fechamento e mostra o fim da saída. Os outros itens não rodam. Uma task cujo `Blocked by:` tem um fix ainda não concluído aparece como pausada. Como o piloto automático conduz e pausa um plano largo está em [docs/autopilot.pt-BR.md](docs/autopilot.pt-BR.md).

## Níveis de suporte por agente

| Nível | O que o agente precisa | O que entrega | Quem está aí |
|---|---|---|---|
| 1. Protocolo | ler Markdown e rodar um comando | executar e retomar tasks seguindo o `README.md` do plano | qualquer agente |
| 2. Comandos | slash commands, skills ou prompts instaláveis | ideias, mapear, briefing, executar por comando | Claude Code, Antigravity |
| 3. Piloto | subagentes em paralelo, hooks, pergunta estruturada | conduzir o plano sem supervisão | Claude Code, Antigravity |

Claude Code e Antigravity estão provados hoje nos três níveis. O nível 1 vale para qualquer agente que leia Markdown e rode `sh`; os níveis 2 e 3 dependem do que o agente oferece, e nenhum outro foi validado.

## Limites

- **Cota de 5 h:** o piloto automático no Claude Code pode ler o uso da assinatura com uma chamada real ao Claude Code. Fica desligado até você ligar, no menu «⋯» do painel («Portão da janela de 5 h…») ou com `PLAN_RELAY_WINDOW=on`. Veja [docs/development.md](docs/development.md#5-hour-window) (em inglês) para os custos.
- **Pane no app Desktop:** «Ver grafo», «Ver resumo da corrida» e «Passos completos ›» só existem no pane do app Desktop, não no terminal nem no VS Code. A seção «Último run» do pane não tem telemetria por modelo, nem aprovar/revisar uma decisão do piloto (o servidor do plugin é só de leitura, então isso fica no Antigravity), nem o estado do `git` dos commits por enviar, nem botão para abrir o diário; a tela de resumo do run tem a telemetria, o tempo e os tokens de cada task, e o estado do `git`. Os tokens vêm da linha `- Tokens:` do diário, que só o run com subagentes em segundo plano grava. Cada resposta de «Esperando por você» custa um turno do agente e espera a sessão ficar livre. Mais em [docs/claude-code-pane.pt-BR.md](docs/claude-code-pane.pt-BR.md).
- **Modo Workflow:** as worktrees ficam em `<projeto>-worktrees/<plano>`, fora da pasta do projeto. O run integra e confere sozinho o trabalho pronto. Um cherry-pick que dá conflito ganha um trabalhador que faz o rebase da branch da task sobre a branch do plano e junta os dois lados, e a task é integrada de novo. Só quando os dois lados não cabem juntos a task fica `in-progress`, com os commits na branch `wf/<plano>/<ID>` e a escolha para você fazer. O diário de um run interrompido, retomado numa sessão nova, fica só no `## Log` de cada task. A condutora remove as worktrees, e só as integradas.
- **Run sem o modo Workflow:** a condutora conduz os trabalhadores a partir do contexto da própria sessão. Na aba Code do app Desktop, o próprio app ocupa cerca de 86k tokens desse contexto antes de o run ler o plano (prompt do sistema, ferramentas, conectores e a lista de skills), e o aviso de contexto vem perto de 300k (`PLAN_RELAY_CONTEXT_LIMIT`). A sessão chega ao aviso mais cedo do que o tamanho do plano faz esperar e passa o bastão; a sessão seguinte retoma pelo diário. Cada relatório de trabalhador também chega duas vezes à condutora, como mensagem do agente e como notificação da task, o que é do app. O modo Workflow roda o laço fora do contexto da sessão e não tem esse limite.
- **Início global no Antigravity:** o processo filho MCP não recebe as credenciais do servidor de linguagem do Antigravity até que um turno de agente rode um comando e as envie pela ponte FIFO em memória; até lá, as ações na vista `global` copiam o prompt para a área de transferência sem bloquear.

## Acessibilidade

A acessibilidade é um requisito do painel, conferido pelos testes dele como qualquer outra regra. O painel do VS Code garante:

- **Teclado:** cada árvore (as tasks de um plano, as ideias) é uma parada só do Tab, e as ações de uma task ou de uma ideia estão também no detalhe que abre do item dela na árvore.
- **Não só cor:** nenhum estado é dito só por uma cor ou uma dica. A aba Agora diz no nome quantas tasks esperam por você; uma dependência que ainda falta diz isso no nome.
- **Mudanças anunciadas:** uma região viva diz os avisos do host e a contagem do filtro quando mudam.
- **Ajustes do sistema:** com cores forçadas (os modos de alto contraste do sistema), os controles ligados tomam o realce do sistema e cada status mantém uma forma própria; com movimento reduzido, nada gira.
- **Contraste herdado do tema:** o painel não tem cor própria; toda cor vem do tema do editor, então o contraste é o do tema, e os temas de alto contraste do VS Code valem como são.

Como se testa: `core/panel/src/a11y.test.ts` confere os casos acima no DOM que o painel desenha, e `core/panel/src/axe.test.ts` roda as regras WCAG 2.x A e AA do axe-core sobre cada vista, com uma violação plantada que prova que ele falha. O contraste não se mede ali: o DOM de teste não tem layout, e as cores são as do tema.

### O pane no Claude Code

O pane se desenha com os controles do Claude Code, não com um DOM, então as garantias não são as mesmas:

- **Vale:** toda ação é um botão no anel de foco da superfície, alcançado com Tab e Enter, e nenhum aparece só ao passar o ponteiro. Nenhum estado é dito só por uma cor: cada estado de task e de ideia tem texto ou glifo próprio. Toda cor é do tema, então o contraste é o do seu tema.
- **Vale em parte:** a árvore tem uma parada de Tab por linha, porque a superfície não tem roving focus. O realce de cores forçadas do sistema fica a cargo da superfície. Nada se anima.
- **Não vale:** as mudanças não são anunciadas, porque não há região viva; os avisos aparecem como texto no pane.

Como se testa: `hosts/claude-mod/src/a11y.test.ts` roda quatro verificações sobre os elementos de cada vista (ações são botões com chave e texto, estados distintos sem cor, só chaves de tema, nenhum timer anima).

## Documentação

- [hosts/vscode/README.pt-BR.md](hosts/vscode/README.pt-BR.md): a extensão do VS Code, os requisitos e as configurações.
- [docs/claude-code-pane.pt-BR.md](docs/claude-code-pane.pt-BR.md): o pane dentro do Claude Code e no que ele difere do painel do VS Code.
- [hosts/antigravity/README.pt-BR.md](hosts/antigravity/README.pt-BR.md): o pacote unificado do Antigravity (MCP App + plugin), pré-requisitos e instalação.
- [ARCHITECTURE.pt-BR.md](ARCHITECTURE.pt-BR.md): as camadas, como dependem umas das outras e os princípios de desenho.
- [core/contract/contract.md](core/contract/contract.md) (em inglês): o contrato do plano (cabeçalho, status, log).
- [CONTRIBUTING.pt-BR.md](CONTRIBUTING.pt-BR.md): como propor uma mudança.
- [docs/autopilot.pt-BR.md](docs/autopilot.pt-BR.md): `/plan-relay-pt-br:run`, o piloto automático que conduz um plano inteiro e para quando precisa de você.
- [docs/development.md](docs/development.md) (em inglês): estrutura do repositório, build do plugin, suites de prova, extensão em desenvolvimento, estado dos scripts.
- [SECURITY.pt-BR.md](SECURITY.pt-BR.md): como relatar uma vulnerabilidade, em privado.
- [CHANGELOG.md](CHANGELOG.md) (em inglês): o que mudou em cada versão.

## Licença

MIT. Veja o arquivo [LICENSE](LICENSE).

O plan-relay é um projeto independente, sem afiliação nem aval da Anthropic ou da Microsoft. Claude Code e Visual Studio Code são marcas dos seus respectivos donos.
