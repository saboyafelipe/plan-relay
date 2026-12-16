---
name: schedule
description: Cria a tarefa agendada do Claude Desktop que escreve o resumo diário dos planos de agent_plans/ (só lê; nunca o piloto), depois de mostrar ao usuário o que vai criar e só com o sim dele. Diz em que modo de permissão a tarefa ficou salva e como listá-la e removê-la. Só o usuário a chama, com {{AGENT_PLUGIN_SKILL_PREFIX}}schedule.
disable-model-invocation: true
argument-hint: "[horário] (ex.: 09:00, ou dias úteis às 8:30)"
---

# Schedule — o resumo diário como tarefa agendada

Esta skill cria uma tarefa agendada do app Claude Desktop: uma vez por dia, uma sessão nova na pasta deste projeto lê os planos de `agent_plans/` e escreve o resumo do que pede o dono — tasks que o dono pode começar, tasks em andamento há tempo demais, decisões `[autopilot]` à espera de revisão. A tarefa só lê: nunca edita um plano, nunca faz commit, nunca roda o piloto nem outra skill. É a única tarefa agendada do plugin.

O argumento opcional pode trazer o horário ou os dias.

## Comandos

A primeira chamada desta skill é `Read` de `<plugin>/COMMANDS.md`, sozinha, antes de qualquer `Bash`, e ele vale para cada comando dela. `<plugin>` é o caminho absoluto da linha que começa por `plan-relay plugin root:` no contexto da sessão. Sem essa linha, não rodar nada e dizer ao usuário: «A linha `plan-relay plugin root:` não está no contexto desta sessão: o hook `SessionStart` do plugin não rodou. Confira se o plugin está instalado e habilitado e abra uma sessão nova.»

## 1. Procurar a ferramenta

Procurar `mcp__scheduled-tasks__create_scheduled_task` na lista de ferramentas desta sessão, carregada ou adiada; uma adiada carrega com `ToolSearch` e a consulta `select:mcp__scheduled-tasks__create_scheduled_task`. Outra versão pode dar outro prefixo ao servidor: uma ferramenta cujo nome termina em `__create_scheduled_task` também conta, e as irmãs dela têm o mesmo prefixo.

Sem ela (o CLI no terminal, o VS Code), não criar nada e dizer ao usuário: «Tarefas agendadas existem só no app Claude Desktop. Para ver o resumo agora, rode-o à mão.» Depois dar o comando de cada plano, `sh <plugin>/scripts/summary.sh agent_plans/<plano>`, e oferecer rodá-lo agora, com `{{AGENT_ASK_TOOL}}`.

## 2. Mostrar o que vai ser criado

1. Rodar `git rev-parse --show-toplevel`; a saída é a `<raiz>`. A tarefa roda na pasta da sessão que a cria: se a pasta desta sessão não for a `<raiz>`, ou se a `<raiz>` não tiver a pasta `agent_plans/`, não criar nada e dizer que a skill tem de rodar numa sessão aberta na raiz do projeto que guarda os planos.
2. Fixar o horário: a hora e os dias do argumento; sem eles, dias úteis às 09:00. Vai em `cronExpression`, cinco campos na hora **local** da máquina (`0 9 * * 1-5` é dias úteis às 9h). Nunca `fireAt`: isso é uma execução só, não um resumo diário.
3. O modelo é o padrão do app. Passar `model` só quando o usuário nomeou um nesta conversa: ele muda o custo de cada execução.
4. Mostrar o cartão, numa mensagem: o título (`Plan Relay: resumo diário`), o `taskId` `plan-relay-daily-summary`, o horário em palavras e o cron, a pasta (`<raiz>`), o modelo e o prompt exato da seção «O prompt da tarefa», com a `<raiz>` trocada. `<plugin>` e `<plano>` ficam como estão: cada execução os resolve. Dizer também que a tarefa só roda com o app aberto e o computador acordado e online; se o app estava fechado na hora, roda no próximo lançamento.
5. Perguntar com `{{AGENT_ASK_TOOL}}`: «Criar» (Recomendado), «Mudar o horário ou os dias», «Não criar». Outro horário volta ao item 4 com o cartão novo.

Chamar `create_scheduled_task` só depois do sim («Criar») a este cartão. Qualquer outra resposta, ou nenhuma, não cria nada. O mesmo vale para `update_scheduled_task` e `run_scheduled_task`: esta skill nunca habilita nem roda uma tarefa sem essa resposta.

## 3. Criar e dizer o modo de permissão

1. Chamar `create_scheduled_task` com `taskId`, `title`, `description` (uma linha: «Resumo diário dos planos de agent_plans/; só leitura»), `prompt` (o texto mostrado, como foi mostrado), `cronExpression` e, só se o usuário o nomeou, `model`.
2. Recusada porque o `taskId` já existe: não criar outra com nome novo (`plan-relay-daily-summary-2`). Dizer que o resumo diário já existe e como vê-lo ou mudá-lo (seção 4).
3. Outra falha ou recusa: dizer numa linha, com o comando à mão da seção 1, sem nova tentativa.
4. Criada: uma linha com o **modo de permissão** em que a tarefa ficou salva. A resposta da ferramenta diz quando salvou a tarefa em modo Auto (ou Bypass) porque esta sessão está nele; aí os comandos da execução passam sem ninguém aprovar. Sem esse aviso, a tarefa pede aprovação como uma sessão manual, e, sem ninguém lá, a execução é recusada no primeiro comando que não casa com uma regra de permissão. O usuário muda o modo editando a tarefa no app Desktop. Dizer isso como se aplica, em uma ou duas frases, e onde o resumo aparece: nas execuções da tarefa, no app.

## 4. Listar, mudar e remover

Dizer ao usuário, sem fazer:

- **Listar:** a lista de tarefas agendadas do app Desktop, ou pedir numa sessão que as liste (`list_scheduled_tasks`).
- **Mudar** o horário, os dias ou o modo de permissão: editar a tarefa no app, ou pedir numa sessão (`update_scheduled_task`).
- **Remover:** no app, ou pedir numa sessão que remova a `plan-relay-daily-summary` (`delete_scheduled_task`). A tarefa fica em `~/.claude/scheduled-tasks/plan-relay-daily-summary/`.

Esta skill nunca remove uma tarefa sozinha: `delete_scheduled_task` só se chama quando o usuário pede, na conversa, que remova essa tarefa pelo nome.

## O prompt da tarefa

Cada execução começa do zero, sem esta conversa: o prompt diz tudo. Ele não precisa do caminho do plugin instalado, que muda a cada versão: a execução o tira do próprio contexto, e uma atualização do plugin não quebra a tarefa.

```text
Escreva o resumo diário dos planos do projeto em <raiz>. Só leitura: não crie, edite nem apague arquivos, não faça commit, não rode task.sh, map.sh, o piloto nem skill nenhuma. O resumo é a sua mensagem final e nada mais.

1. Procure no seu contexto a linha que começa por `plan-relay plugin root:`; o caminho absoluto nela é o <plugin>. Com a linha, leia <plugin>/COMMANDS.md com a ferramenta Read, sozinha, antes de qualquer Bash, e siga-o em cada comando.
2. Rode `ls agent_plans`. Cada pasta com plan.json é um plano; pule _ideas e _trash.
3. Para cada plano, rode `sh <plugin>/scripts/summary.sh agent_plans/<plano>` e leia o JSON. Sem a linha do passo 1, ou se esse comando falhar, rode `sh agent_plans/<plano>/status.sh --json` no lugar.
4. Para cada plano, rode `ls agent_plans/<plano>/notes`; quando houver um run-*.md, leia o mais recente e, no ## Closing dele, as decisões [autopilot].
5. Escreva um bloco por plano: o progresso; as tasks do dono que podem começar agora (grupo owner); as tasks em andamento, com o tempo desde o Started:, marcando as começadas há mais de 24 horas; as tasks inválidas; e as decisões [autopilot] do último run, para revisão. Um plano sem nada disso leva uma linha. Termine com o comando que retoma cada item, como {{AGENT_PLUGIN_SKILL_PREFIX}}plan <plano> <ID>.
```

Esta skill não escreve arquivo nenhum e não faz commit.
