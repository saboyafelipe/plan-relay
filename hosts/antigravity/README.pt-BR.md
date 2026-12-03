[English](README.md) | **Português**

# Plan Relay para Antigravity

Painel de controle (MCP App), skills (`idea`, `refine`, `map`, `plan`, `run`, `check`, `handoff`), subagente `worker` e hooks de ciclo de vida para conduzir planos em tasks (`agent_plans/`) dentro do Antigravity.

Para o que é o plan-relay e o contrato compartilhado dos planos, veja o [README principal](../../README.pt-BR.md).

## Pré-requisitos

- **Antigravity** (IDE ou CLI) com suporte a plugins e MCP App.
- **Node.js 24+** (mesma versão de `.nvmrc`) para compilar o MCP App e rodar o instalador a partir de um clone.
- **`jq`** no PATH (usado pelos scripts do plano e pelos hooks).
- **Git**, necessário para planos versionados e para o isolamento em worktree (`Workspace: share`) no piloto automático.
- **Python 3.10+** (opcional), usado ao rodar o loop determinístico do piloto automático via `run_workflow`.

## Instalação

### Por uma GitHub Release

Baixe `plan-relay-antigravity-pt-BR-<versao>.tar.gz` (ou `plan-relay-antigravity-en-<versao>.tar.gz` em inglês) da última GitHub Release `antigravity-v*` e extraia na pasta de plugins do Antigravity:

```sh
mkdir -p ~/.gemini/config/plugins
tar -xzf plan-relay-antigravity-pt-BR-<versao>.tar.gz -C ~/.gemini/config/plugins
```

O Antigravity descobre `~/.gemini/config/plugins/plan-relay/` automaticamente (basta ter `node` e `jq` no `PATH`, sem precisar compilar).

### A partir de um clone

Na raiz do repositório, instale as dependências e rode o instalador na língua desejada para as skills:

```sh
npm ci --ignore-scripts
npm ci --ignore-scripts --prefix hosts/antigravity
npm run install-plugin:en --prefix hosts/antigravity
```

Para instalar as skills e scripts em português do Brasil, rode `npm run install-plugin:pt-br --prefix hosts/antigravity` (ou `npm run install-plugin --prefix hosts/antigravity`, que usa `pt-BR` por padrão).

Por padrão, o instalador grava o plugin unificado em `~/.gemini/config/plugins/plan-relay/`. Passe `--dest <dir>` (ou defina `PLAN_RELAY_PLUGIN_DIR`) para escolher outra pasta, ou `--portable` para gravar `"node"` em vez do caminho absoluto do binário Node em `mcp_config.json`.

## O que é instalado

- **Servidor MCP e painel (`dist/server.mjs`, `dist/panel.html`):** expõe `open_plan_relay` com entradas para o painel lateral da conversa (`aux_pane`) e para a vista global (`global`), apoiado por `ui://plan-relay/panel.html` e ferramentas exclusivas do app (`app-only`) para troca de workspace, estado persistido da interface, resolução segura de URIs de arquivo, exclusão de plano, prévia e aplicação de desistência/reabertura em cascata e sessões ao vivo (`pr_conversations_status`, `pr_start_conversation`).
- **Skills e `COMMANDS.md`:** `idea`, `refine`, `map`, `plan`, `run` (com `WORKER.md`, `JOURNAL.md` e `workflow.py`), `check` e `handoff`, adaptados ao idioma escolhido em `--lang en|pt-BR`.
- **Modelo do plano e scripts:** copia `core/template/` (incluindo `template/en/`), `core/scripts/` e os scripts do adaptador Antigravity (`plugin-path.sh`, `check-agent.sh`, `guard-task-status.sh`, `stop-check-next-step.sh`, `bridge-register.sh`, `bridge-register.mjs`).
- **Hooks (`hooks.json`):** `SessionStart` injeta `plan-relay plugin root: <path>` e atualiza `$PLUGIN_DATA/workspace.json`; `PreToolUse` protege o cabeçalho `Status:` das tasks e comandos `giveup --yes` exclusivos do dono; `Stop` confere um `Next step:` explícito antes de encerrar uma sessão em task `in-progress`.

## Recursos e limites

- **Vista de conversa (`aux_pane`):** anexa o contexto da task, ideia ou plano à próxima mensagem no chat (`updateModelContext`), abre arquivos no painel auxiliar e envia prompts direto via `app.sendMessage` (opcionalmente em uma nova sessão em background).
- **Vista global (`global`):** alterna workspaces salvos em `$PLUGIN_DATA/workspace.json`, exibe selos `RUN_STATE_RUNNING` em tasks e planos ativos e inicia sessões em background via `ConversationService` (`junior` → `flash_lite`, `mid` → `flash`, `senior` → `pro`).
- **Ponte de credenciais em memória:** como o processo filho MCP não herda as variáveis do servidor de linguagem do Antigravity, turnos de agente enviam as credenciais em RAM por um FIFO privado do usuário (`0600` em `/tmp/plan-relay-<uid>`); tokens e endereços nunca vão para o disco. Enquanto nenhum turno rodar um comando na sessão atual do servidor MCP, as ações em `global` caem de forma não bloqueante na cópia do prompt para a área de transferência.
- **Painel sem execução de scripts do workspace:** o painel calcula o estado direto com o `@plan-relay/reader`, sem rodar scripts do projeto, e serializa edições explícitas com travas `.lock-<ID>`.
- **Piloto automático:** veja [docs/autopilot.pt-BR.md](../../docs/autopilot.pt-BR.md) sobre `workflow` (`run_workflow`) vs. ciclo conversacional por ondas e integração com worktrees `Workspace: share`.

## Desenvolvimento

```sh
npm test --prefix hosts/antigravity        # Testes unitários Vitest (servidor, ponte, cliente de conversas, webview)
npm run build --prefix hosts/antigravity   # Bundle esbuild -> dist/server.mjs e dist/panel.html
npm run typecheck                          # tsc -b na raiz sobre core e hosts (incluindo hosts/antigravity)
npm run lint                               # ESLint na raiz sobre core, vscode e antigravity (isola webview/)
npm run format:check                       # Conferência Prettier
sh agents/antigravity/agent-scripts/tests/antigravity.sh
```

Veja [docs/development.md](../../docs/development.md) (em inglês) para o layout completo do repositório e os gates de CI.
