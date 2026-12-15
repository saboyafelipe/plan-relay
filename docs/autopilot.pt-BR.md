[English](autopilot.md) | **Português**

# Piloto automático

`/plan-relay-pt-br:run <plano>` (Claude Code) ou `/plan-relay:run <plano>` (Antigravity) conduz um plano inteiro sozinho: uma sessão, a condutora, escolhe as tasks livres e entrega cada uma a um agente em background, registra o que aconteceu num diário e para quando só sobra trabalho que precisa de você. `<plano>` é o nome da pasta em `agent_plans/` (`site-de-receitas`) ou o caminho dela (`agent_plans/site-de-receitas`).

## Como usar

1. Abra uma sessão na raiz do repositório. No **Claude Code**, use **auto mode** (o pedido de permissão de um agente em background espera por quem está ausente, e a corrida para aí; na Agents window do VS Code o auto mode é obrigatório). No **Antigravity**, comandos `run_command` no sandbox rodam automaticamente sem pedir aprovação.
2. Rode `/plan-relay-pt-br:run <plano>` (ou `/plan-relay:run <plano>` no Antigravity). O pré-voo mostra o que precisa de você e faz as perguntas todas de uma vez: quantos agentes ao mesmo tempo, se as tasks `decision` só se preparam para você ou se decidem na hora, que tasks suas quer resolver antes de largar e, conforme o agente, o limiar da janela de 5 h (Claude Code) ou o modo de execução (`workflow` via `run_workflow` vs `conversa`) e isolamento em worktree (`inherit` vs `share` quando o plano está versionado no git, no Antigravity). Depois disso é piloto automático.
3. Acompanhe, se quiser, pelo diário `agent_plans/<plano>/notes/run-<AAAA-MM-DD>.md`, ou por `sh agent_plans/<plano>/status.sh`.
4. Para parar, diga «para». A condutora deixa de lançar, espera os agentes em curso e fecha o diário.
5. Para retomar (outro dia, depois de um bastão, depois de decidir o que ficou à espera), rode `/plan-relay-pt-br:run <plano>` outra vez. O pré-voo encontra o diário aberto e o continua.

## O que você recebe no fim

O `## Closing` do diário lista o que precisa de você: as decisões que o piloto tomou sozinho, para revisar; as tasks à sua espera, cada uma com a ação concreta; os commits por fazer push (o piloto nunca faz push); e os imprevistos. Quando a pasta do plano está no `.gitignore`, o diário não vai para commit, e o fecho diz isso.

## Peças opcionais

Nenhuma delas para a corrida; o briefing do pré-voo diz quais faltam e o que muda sem elas.

- **Portão da janela de 5 h (Claude Code):** desligado por padrão, porque cada sonda é uma chamada real que gasta cota. Veja [a janela de 5 h](development.md#5-hour-window) para ligá-lo.
- **Aviso de contexto (Claude Code e Antigravity):** no Claude Code, o hook avisa perto de 150k tokens (ou `PLAN_RELAY_CONTEXT_LIMIT`); no Antigravity, o hook `PreInvocation` (`context-hook.sh`) aplica o limiar híbrido (`transcript.jsonl >= 600 KB` ou `invocationNum >= 40`, configurável via `PLAN_RELAY_CONTEXT_LIMIT` em KB, ex.: `1200`, `<tamanho>:<invocações>` como `1200KB:80`, ou `:<invocações>`), e injeta um `systemMessage` orientando o `/plan-relay:handoff`. O passo não leva `metadata`: o Antigravity descarta uma injeção cujo `metadata` traz uma string.
- **Modo Workflow (Claude Code):** quando a sessão tem a ferramenta `Workflow`, o run conduz o plano com o script determinístico do plugin: um worker por task livre, cada um na sua worktree do git em `<projeto>-worktrees/<plano>`, um relatório estruturado conferido pelo script, uma relançada num modelo mais forte e um revisor ao fim de cada fase. Sem a ferramenta, ou com o Workflow desligado, o run usa subagentes em background como antes; o `/plan-relay:check` diz qual. Veja [os limites conhecidos do pane](claude-code-pane.pt-BR.md) para o que esperar quando um cherry-pick dá conflito.
- **Notificações (Claude Code):** com a ferramenta `PushNotification`, os avisos chegam a você fora da sessão; sem ela, ficam no diário e na mensagem final.
- **Workflow determinístico e isolamento em worktree (Antigravity):** quando restam 6 ou mais tasks, o Antigravity pode conduzir ondas por `run_workflow` (`skills/run/workflow.py`) fora da janela de contexto do LLM, e `Workspace: share` roda tasks em worktrees git paralelos (mesmo compartilhando `Repos:`) integrando os commits localmente na condutora; veja [hosts/antigravity/README.pt-BR.md](../hosts/antigravity/README.pt-BR.md).
- **Verificação visual no navegador (Antigravity):** tasks de UI podem incluir um item opcional em `## Done when` marcado com `[browser]` (ou `browser:`, ou uma URL local como `http://localhost:...`) sem adicionar chaves novas no cabeçalho (`contract: 1`). Quando presente, o trabalhador do piloto inicia eventual servidor local (`IsDaemon: true`), delega a validação ao subagente `browser`, confirma o resultado e o caminho do screenshot em `BROWSER_HOST_FACTS` e registra essa evidência no `## Log` (ou em Artifact), enquanto o `workflow.py` inclui o checklist e as evidências no prompt do revisor e no resumo da corrida.
