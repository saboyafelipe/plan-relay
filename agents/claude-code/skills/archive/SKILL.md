---
name: archive
description: Arquiva um plano concluído de agent_plans/: recusa um plano com task aberta, gera o SUMMARY.md (dados e narrativa), propõe a colheita, oferece arquivar as sessões registradas onde o agente permite, limpa worktrees e branches que sobraram e roda task.sh archive. Usar quando pedirem para arquivar, encerrar ou resumir um plano que terminou.
argument-hint: "nome do plano (opcional)"
---

# Archive

Um plano com todas as tasks fechadas sai da lista de ativos por esta skill: ela confere que nenhuma task está aberta, escreve o `SUMMARY.md` do plano (a metade de dados vem de script, a narrativa é escrita aqui), propõe o que colher para fora do plano e só move o que a pessoa escolher, oferece arquivar as sessões registradas nas tasks quando o agente tem como, limpa os worktrees e os branches locais que sobraram e termina com `task.sh archive --yes`. O argumento, se vier, é o nome do plano.

Arquivar é do dono: esta skill só roda a pedido dele, e cada passo que muda algo fora do `SUMMARY.md` espera o sim num cartão.

## Comandos

A primeira chamada desta skill é `Read` de `<plugin>/COMMANDS.md`, sozinha, antes de qualquer `Bash`, e ele vale para cada comando dela. `<plugin>` é o caminho absoluto da linha que começa por `plan-relay plugin root:` no contexto da sessão. Sem essa linha, parar e dizer ao usuário que o plugin plan-relay não está carregado nesta sessão: os dados do `SUMMARY.md` só saem pelo script dele.

Nos comandos abaixo, `<plano>` é o nome da pasta do plano, e os caminhos partem da raiz do projeto.

**Cartões.** Cada pergunta ao dono vai pela ferramenta de pergunta ao usuário (`{{AGENT_ASK_TOOL}}`), com o cabeçalho que o passo diz, na língua da conversa. **Sem cartão** (um agente sem a ferramenta): perguntar na conversa, numa mensagem que se lê sozinha, e aceitar só um «sim» explícito; qualquer outra resposta é «não».

## 1. Achar o plano e recusar task aberta

- Com argumento: `agent_plans/<plano>/`. Sem a pasta, dizer que o plano não existe e parar.
- Sem argumento: `ls agent_plans`; cada pasta que não começa por `_` nem `.` e tem `status.sh` é um plano. Rodar `sh agent_plans/<plano>/status.sh --json` de cada um (chamadas paralelas) e ficar com os concluídos (abaixo). Um só: segue com ele. Mais de um: cartão `Plano`, «Que plano quer arquivar?», uma opção por plano (até quatro; os demais nomeados na resposta, para escolher em «Other»). Nenhum: dizer que não há plano concluído para arquivar e parar.

Com o plano escolhido, rodar `sh agent_plans/<plano>/status.sh --json` (se ainda não rodou) e ler `plan_state`, `scripts_version`, `language` e `tasks`:

- **`done`:** seguir.
- **`active`:** recusar. Nomear cada task cujo `status` não é `done`, `cancelled` nem `abandoned`, com o status dela, e dizer que o plano se arquiva quando todas estiverem fechadas (`{{AGENT_PLUGIN_SKILL_PREFIX}}plan <plano>` para continuar). Não escrever nada.
- **`archived`:** dizer que o plano já está em `agent_plans/_archive/` e parar.
- **Sem `plan_state`** (scripts de `scripts_version` abaixo de 27): calcular pelas `tasks` da mesma forma: recusar como em `active` se alguma não está `done`, `cancelled` nem `abandoned`, ou se não há task; senão, seguir. Esse plano não tem o verbo `archive`: guardar isso para o passo 6.

## 2. `SUMMARY.md`

**O link do PR.** Rodar `gh pr view plan/<plano> --json url,state`.

- Com a URL: cartão `PR`, «O PR do plano <plano> é este? <url> (<state>)», opções «Usar este link (Recomendada)» e «Sem PR»; outra URL entra por «Other».
- O comando falhou (sem `gh`, sem login, sem PR nesse branch, o projeto não usa um branch por plano): perguntar na conversa, numa linha, que a pessoa cole a URL do PR ou diga que não há.

**Os dados.** Com a URL, `sh <plugin>/scripts/plan-summary.sh agent_plans/<plano> --pr <url>`; sem, `sh <plugin>/scripts/plan-summary.sh agent_plans/<plano>`. O script escreve `agent_plans/<plano>/SUMMARY.md` (o cabeçalho e o título) e imprime o caminho; se recusar, mostrar a mensagem dele e parar.

**A narrativa.** Ler o `PLAN.md`, as decisões do plano (`spec/decisions.md`, ou a seção «Decisões» do `PLAN.md`), as linhas `Decisões:` e `Imprevistos:` (num plano em inglês, `Decisions:` e `Surprises:`) dos `## Log` das tasks e os diários `notes/run-*.md`, se houver. Com a ferramenta de edição, escrever abaixo do título do `SUMMARY.md`, na língua do plano (`language`): o que foi entregue, as decisões que importam e as lições, em poucos parágrafos. Nunca mexer no cabeçalho nem no título: são do script. Se já havia narrativa (uma corrida anterior), revê-la em vez de escrever outra.

## 3. Colheita

Do que o plano decidiu e aprendeu, separar o que vale depois dele:

- **ADRs em `docs/`:** cada decisão de arquitetura que continua valendo para o projeto. Seguir a pasta e o formato de ADR que o projeto já usa (`ls docs`); sem nenhum, `docs/adr/<NNNN>-<slug>.md`, numerado a partir do maior que houver.
- **Convenções no `CLAUDE.md`:** cada regra das «Convenções do projeto» («Project conventions», num plano em inglês) do `README.md` do plano, ou das decisões, que vale para todo trabalho futuro no repositório, e não só para este plano.

Mostrar a proposta num cartão `Colheita`, «O que levar do plano <plano> para o projeto?», de múltipla escolha: uma opção por item (até quatro; os demais nomeados na resposta, para escolher em «Other»), rótulo curto e o destino na descrição. Nada a propor: uma linha dizendo isso, e segue.

Escrever só o que o dono marcou, no destino da descrição, adaptado para se ler fora do plano: sem ID de task, número de decisão nem caminho de `agent_plans/`. O plano não perde nada: a cópia dele vai para o arquivo junto com a pasta. Nada marcado, nada muda fora do plano.

## 4. Sessões

**Como se detecta.** Procurar `mcp__ccd_session_mgmt__list_sessions` e `mcp__ccd_session_mgmt__archive_session` entre as ferramentas da sessão, carregadas ou adiadas; adiadas, carregar os esquemas por `ToolSearch` (`select:mcp__ccd_session_mgmt__list_sessions,mcp__ccd_session_mgmt__archive_session`). A decisão é pela ferramenta, não por variável de ambiente.

**Sem as ferramentas** (CLI, VS Code): dizer numa linha «neste agente não há sessão a arquivar» e seguir para o passo 5.

**No Desktop:**

1. `grep -r -h -o "Desktop session: local_[A-Za-z0-9_-]*" agent_plans/<plano>` dá as sessões registradas nas tasks; ficar com os IDs distintos. Nenhum: dizer que nenhuma task registrou sessão do Desktop e seguir.
2. Chamar `list_sessions` (com o que o esquema pede para incluir as arquivadas) e manter só as sessões que existem, não estão arquivadas, não estão trabalhando e não estão fixadas. Tirar também a sessão desta conversa. Cada sessão que sai diz o motivo numa linha (fixada, trabalhando, já arquivada, não existe mais).
3. Sobrando alguma: cartão `Sessões`, «Arquivar as <n> sessões das tasks do plano <plano>?», com a lista (título e ID) na pergunta, opções «Sim, arquivar» e «Não». Com o sim, `archive_session` uma a uma, com o motivo «plano <plano> arquivado». Nunca com `"self"`. Uma chamada recusada ou que falha vira uma linha na resposta, sem nova tentativa, e a skill segue com as outras.

A configuração `auto_archive_on_pr_close` do Desktop arquiva as sessões quando o PR fecha: citá-la numa linha como alternativa para os próximos planos, sem ligá-la.

## 5. Worktrees e branches

Rodar `git worktree list --porcelain` e `git branch --list "plan/<plano>" "wf/<plano>/*"`. Cada worktree cujo branch é `plan/<plano>` ou começa por `wf/<plano>/`, e cada um desses branches, cai num destes casos:

| Caso | Comando | Sem perguntar? |
|---|---|---|
| Worktree sem mudanças (`git -C <worktree> status --porcelain` vazio) | `git worktree remove <worktree>` | Sim: o git recusa sozinho se houver arquivo modificado ou não rastreado. |
| Worktree com mudanças | `git worktree remove --force <worktree>` | Não: cartão com a lista do que se perde. |
| Branch `wf/<plano>/<ID>` cujos commits estão todos em `plan/<plano>` (cada linha de `git cherry plan/<plano> wf/<plano>/<ID>` começa por `-`) | `git branch -D wf/<plano>/<ID>` | Sim: o cherry-pick deixa a branch não mesclada, por isso `-D`. |
| Branch `plan/<plano>` com o PR `MERGED` (o `state` do passo 2) | `git branch -D plan/<plano>` | Sim: o squash dá outro hash no `main`. |
| Branch mesclada por merge comum | `git branch -d <branch>` | Sim: o `-d` recusa o que não está mesclado. |
| Qualquer outra branch (commit sem destino provado) | `git branch -D <branch>` | Não: cartão com os commits que se perdem (`git log --oneline plan/<plano>..<branch>`, ou `main..<branch>` sem `plan/<plano>`). |

Ordem: os worktrees antes dos branches deles, e os `wf/<plano>/*` antes de `plan/<plano>`, porque a prova do cherry-pick precisa dela. Um branch que é o atual de algum checkout não se apaga: dizer qual e que a pessoa troca de branch antes, se quiser.

O que é seguro roda sem pergunta, cada comando na sua chamada. O que não é vai num só cartão `Limpeza`, de múltipla escolha, uma opção por worktree ou branch com o que se perde na descrição; só o marcado roda. Nada sobrou: uma linha dizendo isso. Os branches remotos o GitHub apaga no merge; esta skill não toca neles.

## 6. Arquivar

**Plano de `scripts_version` abaixo de 27:** não tem o verbo `archive`. Dizer ao dono que o plano tem `scripts_version` <n>, que o arquivar chegou na 27 e que é preciso atualizar os scripts do plano (`status.sh`, `task.sh` e `map.sh`, para a versão que este plugin traz) e rodar `{{AGENT_PLUGIN_SKILL_PREFIX}}archive <plano>` de novo; o `SUMMARY.md` fica, e a próxima corrida preserva a narrativa. Parar aqui.

Senão: cartão `Arquivar`, «Arquivar o plano <plano> em agent_plans/_archive/?», opções «Sim, arquivar» e «Não». Com o sim, `sh agent_plans/<plano>/task.sh archive --yes`: o script move a pasta inteira para `agent_plans/_archive/<plano>/` (`-2`, `-3`… quando o nome já existe) e imprime o destino. Se recusar, mostrar a mensagem dele e parar. Sem o sim, o plano fica onde está, com o `SUMMARY.md` pronto.

Esta skill não faz commit: `agent_plans/` pode estar fora do git, e quem decide é o usuário.

## 7. Dizer ao usuário

Em poucas linhas: o destino do plano (a saída do `task.sh archive`), o caminho do `SUMMARY.md`, o que se colheu e para onde, as sessões arquivadas e as que ficaram, os worktrees e branches removidos e os que ficaram, e que o plano agora aparece no Histórico do painel.

**Pronto quando** o plano saiu de `agent_plans/<plano>/` para `agent_plans/_archive/` com o `SUMMARY.md` completo (dados e narrativa), nada fora do plano mudou sem o sim do dono, e nenhuma sessão nem branch foi arquivada ou apagada fora das regras acima; ou a skill parou num dos pontos que dizem parar, com o motivo dito ao usuário.
