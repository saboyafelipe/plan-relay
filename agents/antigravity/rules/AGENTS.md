# Regras do Plan Relay (`agent_plans/`)

Quando o workspace tiver `agent_plans/` (ou um resumo `Plan Relay:` no contexto da sessão):

- Use `{{AGENT_PLUGIN_SKILL_PREFIX}}plan` para inspecionar, retomar ou gerenciar tasks de um plano (ou `{{AGENT_PLUGIN_SKILL_PREFIX}}run` para piloto automático).
- Nunca edite a linha `Status:` de uma task (`F*.md`) manualmente: mude estados apenas com `sh agent_plans/<plano>/task.sh` (`claim`, `close`, `release`, `cancel`, `giveup`, `reopen`). A única exceção é promover uma task `draft` para `ready` na revisão de fim de fase.
- Ao pausar ou interromper uma task `in-progress`, deixe a última entrada em `## Log` terminando com `- Next step: <próximo passo concreto>` antes de encerrar o turno.
- Nunca altere `MAP.md` nem os scripts `status.sh`, `task.sh` e `map.sh` à mão; use `sh agent_plans/<plano>/map.sh` após criar ou renomear tasks.
- Em comandos de shell, rode um comando literal por chamada `run_command` (sem variáveis, `$(…)`, `;`, `&&` ou pipes; veja `COMMANDS.md` do plugin).
