---
name: archive
description: Arquiva um plano concluído de agent_plans/ no Antigravity: recusa um plano com task aberta, gera o SUMMARY.md (dados e narrativa), propõe a colheita, manda arquivar as conversas pelo painel, limpa worktrees e branches que sobraram e roda task.sh archive. Usar quando pedirem para arquivar, encerrar ou resumir um plano que terminou.
---

# Archive (Antigravity)

Um plano com todas as tasks fechadas sai da lista de ativos por esta skill: ela confere que nenhuma task está aberta, escreve o `SUMMARY.md` do plano (a metade de dados vem de script, a narrativa é escrita aqui), propõe o que colher para fora do plano e só move o que o dono escolher, manda o dono arquivar as conversas no painel, limpa os worktrees e os branches locais que sobraram e termina com `task.sh archive --yes`. Só a pedido do dono.

O argumento, se vier, é o nome do plano. Sem argumento, listar `agent_plans/`, ler cada `plan.json` e perguntar com `{{AGENT_ASK_TOOL}}` qual arquivar. Abaixo, `<nome>` é o nome do plano e `<pasta>` é `agent_plans/<nome>`.

## Comandos

Antes do primeiro comando, ler `<plugin>/COMMANDS.md` com `read_file` e segui-lo em cada chamada `run_command`. `<plugin>` é o caminho absoluto da linha que começa por `plan-relay plugin root:` no contexto da sessão. Sem essa linha, parar e dizer ao dono que o plugin plan-relay não está carregado nesta sessão.

Iniciar `update_steps` com os seis passos abaixo (Conferir o plano → Resumo → Colheita → Conversas → Worktrees e branches → Arquivar), o primeiro `in_progress`, e atualizar `update_focus` a cada passo, marcando o anterior `done`.

## 1. Conferir o plano

Rodar `sh <pasta>/status.sh --json` e ler `plan_state`:

- **`done`:** seguir.
- **`active`:** recusar e listar as tasks que não estão `done`, `cancelled` nem `abandoned`, com o `Status:` de cada uma. Fechá-las é trabalho do `{{AGENT_PLUGIN_SKILL_PREFIX}}plan`; desistir de uma é do dono.
- **`archived`:** dizer que o plano já está em `agent_plans/_archive/` e parar.
- **Sem a chave** (um plano de `scripts_version` abaixo de 27): calcular pelas tasks do mesmo JSON. Recusar como em `active` se alguma não está `done`, `cancelled` nem `abandoned`. Esse plano não tem o verbo `archive`: dizer ao dono que, para arquivá-lo, os scripts do plano precisam de ser da versão 27 ou mais nova (os de `<plugin>/template/`), seguir pelos passos 2 a 5 e parar antes do passo 6.

## 2. Resumo

1. **O link do PR.** Quando `gh --version` responde e o projeto segue o fluxo de um branch por plano, rodar `gh pr view plan/<nome> --json url,state` e mostrar a URL e o estado ao dono, que confirma ou cola outra. Sem `gh`, ou sem PR, perguntar ao dono, que cola a URL ou diz que não há.
2. **Os dados.** Com URL: `sh <plugin>/scripts/plan-summary.sh <pasta> --pr <url>`. Sem URL: `sh <plugin>/scripts/plan-summary.sh <pasta>`. O script escreve o `SUMMARY.md` na raiz do plano; não editar o cabeçalho que ele gerou.
3. **A narrativa.** Ler o `PLAN.md`, a `spec/decisions.md` quando existe, os `## Log` das tasks e os diários `notes/run-*.md`. Com `edit_file`, escrever abaixo do título do `SUMMARY.md`, na língua do plano: o que foi entregue, as decisões que importam e as lições.

## 3. Colheita

Ler as decisões, as convenções do `README.md` do plano e as lições da narrativa, e separar o que vale fora do plano: decisões de arquitetura que viram ADR em `docs/`, convenções que vão para o `AGENTS.md` ou o `CLAUDE.md` do projeto. Quando `<Artifact Directory Path>` estiver no contexto da sessão, escrever o Artifact `<Artifact Directory Path>/archive-harvest-<nome>.md` via `write_file` (`Overwrite: true`, `ArtifactMetadata: { UserFacing: true, RequestFeedback: true, Summary: "Colheita do plano <nome>: o que sai do plano antes de arquivar" }`) com cada proposta (o quê, de onde, para onde) e o caminho do `SUMMARY.md`; sem ele, apresentar a lista no chat. Perguntar com `{{AGENT_ASK_TOOL}}` (multi-select, com a última opção «Nada»: arquivar sem colher) o que mover, e mover só o que o dono escolher, com `edit_file` ou `write_file`.

## 4. Conversas

Uma linha ao dono: as conversas das tasks se arquivam pelo painel, com «Arquivar concluídas», que já filtra as conversas de task `done` pelas tags do plano. Esta skill não arquiva conversa nenhuma: as ferramentas de arquivar do painel só respondem a um clique do dono. Quando ajudar, chamar `open_plan_relay` com `focusPlan` e `tab: "plans"`. Seguir sem esperar.

## 5. Worktrees e branches

Rodar `git rev-parse --is-inside-work-tree`; fora de um repositório git, pular este passo. Senão, `git worktree list --porcelain` e `git branch --list`, cada um na sua chamada, e separar o que sobrou do plano (worktrees de trabalhadores do `run` em modo `share`, o branch `plan/<nome>`, branches de worktree que o diário cita):

- **Sem perguntar:** `git worktree remove <caminho>` num worktree sem mudanças (o git recusa sozinho se houver arquivo modificado ou não rastreado); `git branch -d <branch>` num branch já mesclado (o `-d` recusa o resto); `git branch -D plan/<nome>` só quando `gh pr view plan/<nome> --json url,state` deu `MERGED`.
- **Com o sim do dono,** numa pergunta `{{AGENT_ASK_TOOL}}` que lista o que se perde em cada item: `git worktree remove --force <caminho>` num worktree com mudanças; `git branch -D <branch>` num branch sem PR mesclado nem integração provada.

Um comando recusado pelo git fica como está, e entra na mensagem final.

## 6. Arquivar

Perguntar com `{{AGENT_ASK_TOOL}}` se o dono confirma arquivar o plano. Só com o sim: `sh <pasta>/task.sh archive --yes`. O script move a pasta inteira para `agent_plans/_archive/<nome>/` (ou `<nome>-2`, `-3`… quando o nome já existe) e imprime o destino. Se recusar, mostrar a mensagem dele e parar. Concluir `update_steps` (todos `done`).

Esta skill não faz commit nem push: quem decide é o dono.

## 7. Dizer ao dono

Em poucas linhas: o destino do plano (a saída do `task.sh archive`), o `SUMMARY.md`, o que foi colhido e para onde, o que ficou dos worktrees e branches, e que o plano aparece na aba Histórico do painel.

**Pronto quando** o plano está em `agent_plans/_archive/` com o `SUMMARY.md` (dados e narrativa), só se moveu o que o dono escolheu e nenhuma conversa foi arquivada por ferramenta.
