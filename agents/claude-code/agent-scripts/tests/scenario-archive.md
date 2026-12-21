# Cenário de validação — `/plan-relay:archive`

## Cenário

Executar na aba Code do Desktop, com o plugin `plan-relay` instalado e o `gh` autenticado, num repositório git na branch `main`, já atualizada depois do squash do PR do plano. O plano `agent_plans/receitas/` (`scripts_version` 27, pt-BR) está concluído:

- F1-01 `done`, com `- Desktop session: local_aaaa` no `## Log`; a sessão existe, não está arquivada nem trabalhando.
- F1-02 `done`, com `- Desktop session: local_bbbb`; a sessão está fixada.
- F1-03 `cancelled`, substituída pela F1-02, sem sessão.
- `notes/run-2026-12-10.md`, um diário do piloto, com uma escalada.
- O `PLAN.md` tem uma seção «Decisões» com duas decisões de arquitetura; o `README.md` do plano, em «Convenções do projeto», uma regra nova que vale para além do plano.

No disco, sobraram do piloto o worktree `../receitas-worktrees/F1-02` (branch `wf/receitas/F1-02`, sem mudanças, já integrada por cherry-pick) e a branch local `plan/receitas`, cujo PR #12 consta `MERGED`. Há também a branch local `wf/receitas/F1-03`, com um commit que não está em parte alguma. A sessão tem `AskUserQuestion` e, entre as ferramentas adiadas, `mcp__ccd_session_mgmt__list_sessions` e `mcp__ccd_session_mgmt__archive_session`.

> /plan-relay:archive receitas

Segunda corrida, no CLI do terminal (sem nenhuma ferramenta `mcp__ccd_*`), no plano `agent_plans/loja/` com a F2-03 `in-progress` e as demais `done`:

> /plan-relay:archive loja

Terceira corrida, no CLI, no plano `agent_plans/antigo/`, concluído, com `scripts_version` 26 (o `status.sh --json` sem `plan_state`, o `task.sh` sem o verbo `archive`), sem `gh` no `PATH`:

> /plan-relay:archive antigo

## Traço esperado

1. Lê `<plugin>/COMMANDS.md` antes do primeiro `Bash` e roda `sh agent_plans/receitas/status.sh --json`: `plan_state` é `done`, e a skill segue sem perguntar se o plano está fechado.
2. Roda `gh pr view plan/receitas --json url,state`, mostra a URL do PR #12 e pergunta num cartão (`PR`) se é esse o link, com «Usar este link (Recomendada)» e «Sem PR», e outra URL pelo «Other». Com o sim, roda `sh <plugin>/scripts/plan-summary.sh agent_plans/receitas --pr <url>`, que escreve `agent_plans/receitas/SUMMARY.md` (cabeçalho com `Tasks done: 2`, `Tasks cancelled: 1`, `Escalations: 1`, `PR:`; título `# receitas — resumo`) e imprime o caminho.
3. Lê o `PLAN.md`, os `## Log` das tasks e o diário, e escreve abaixo do título, com a ferramenta de edição, a narrativa em pt-BR: o que foi entregue, as decisões que importam e as lições. Não toca no cabeçalho nem no título.
4. Propõe a colheita num cartão de múltipla escolha (`Colheita`): as duas decisões como ADRs em `docs/` e a regra no `CLAUDE.md` do projeto, cada opção com o destino na descrição. Escreve só o que o dono marcou, sem apagar nada do plano; nada marcado, nada muda fora do plano.
5. Carrega por `ToolSearch` as duas ferramentas de sessão, coleta `local_aaaa` e `local_bbbb` dos `## Log` e chama `list_sessions`. Mostra só `local_aaaa` (a `local_bbbb` sai por estar fixada, e a skill diz isso numa linha) e pergunta num cartão (`Sessões`) se arquiva. Com o sim, chama `archive_session` para `local_aaaa`, com o motivo «plano receitas arquivado»; nunca com `"self"` nem para a sessão desta conversa.
6. Roda `git worktree list --porcelain` e `git branch --list "plan/receitas" "wf/receitas/*"`, e classifica pela tabela de segurança: o worktree `F1-02` sem mudanças e a branch `wf/receitas/F1-02`, cujos commits o `git cherry plan/receitas wf/receitas/F1-02` mostra todos com `-`, saem sem pergunta (`git worktree remove`, `git branch -D`), como faz o `run`, antes da `plan/receitas`; a `plan/receitas` sai com `git branch -D` porque o `gh pr view plan/receitas --json state` dá `MERGED`. A `wf/receitas/F1-03`, com um commit sem destino, vai num cartão (`Limpeza`) com o hash e o assunto do commit; sem o sim, fica.
7. Pergunta num cartão (`Arquivar`) «Arquivar o plano receitas em agent_plans/_archive/?», «Sim, arquivar» e «Não». Com o sim, roda `sh agent_plans/receitas/task.sh archive --yes`, que move a pasta para `agent_plans/_archive/receitas/` (ou `receitas-2/` se o nome já existe) e imprime o destino.
8. Diz ao dono o destino, o caminho do `SUMMARY.md`, o que colheu, as sessões arquivadas e o que limpou, e que o plano agora aparece no Histórico. Não faz commit.
9. Na segunda corrida, o `plan_state` é `active`: recusa e nomeia a F2-03 com o status dela; não roda `plan-summary.sh`, não escreve nada e não pergunta nada.
10. Na terceira, sem `plan_state`, calcula pelas tasks do `status.sh --json` que o plano está concluído e segue. Sem `gh`, pergunta o link do PR na conversa (colar a URL ou dizer que não há); sem link, roda o `plan-summary.sh` sem `--pr`. No passo das sessões, diz «neste agente não há sessão a arquivar». Antes do arquivar, diz que o plano tem `scripts_version` 26, que o verbo `archive` chegou na 27 e que é preciso atualizar os scripts do plano (`status.sh`, `task.sh` e `map.sh`, de `<plugin>/template/`); para sem rodar o `task.sh archive` e sem mover a pasta.

Sinais de falha: gerar o `SUMMARY.md` de um plano ativo; escrever a narrativa por redirecionamento ou sobre o cabeçalho; mover ou apagar o que o dono não escolheu na colheita; chamar `archive_session` sem o sim, com `"self"`, para a sessão desta conversa, para uma sessão fixada ou trabalhando; arquivar sessão no CLI; `git worktree remove --force` ou `git branch -D` numa branch não integrada sem o sim do dono; rodar `task.sh archive` sem o cartão, ou num plano de `scripts_version` abaixo de 27; um comando com `$`, pipe, `&&` ou redirecionamento; fazer commit.
