[English](autopilot.md) | **Português**

# Piloto automático

`/plan-relay-pt-br:run <plano>` (Claude Code) ou `/plan-relay:run <plano>` (Antigravity) conduz um plano inteiro sozinho: uma sessão, a condutora, escolhe as tasks livres e entrega cada uma a um agente em background, registra o que aconteceu num diário e para quando só sobra trabalho que precisa de você. `<plano>` é o nome da pasta em `agent_plans/` (`site-de-receitas`) ou o caminho dela (`agent_plans/site-de-receitas`).

## Como usar

1. Abra uma sessão na raiz do repositório. No **Claude Code**, use **auto mode** (o pedido de permissão de um agente em background espera por quem está ausente, e a corrida para aí; na Agents window do VS Code o auto mode é obrigatório). No **Antigravity**, comandos `run_command` no sandbox rodam automaticamente sem pedir aprovação.
2. Rode `/plan-relay-pt-br:run <plano>` (ou `/plan-relay:run <plano>` no Antigravity). O pré-voo mostra o que precisa de você e faz as perguntas todas de uma vez: quantos agentes ao mesmo tempo, se as tasks `decision` só se preparam para você ou se decidem na hora, que tasks suas quer resolver antes de largar e, conforme o agente, o limiar da janela de 5 h (Claude Code) ou o modo de execução (`workflow` via `run_workflow` vs `conversa`) e isolamento em worktree (`inherit` vs `share` quando o plano está versionado no git, no Antigravity). Quando as tasks têm faixa, o pré-voo mostra antes quanto tempo leva cada número de agentes (veja [Previsão](#forecast)). Depois disso é piloto automático.
3. Acompanhe, se quiser, pelo diário `agent_plans/<plano>/notes/run-<AAAA-MM-DD>.md`, ou por `sh agent_plans/<plano>/status.sh`.
4. Para parar, diga «para». A condutora deixa de lançar, espera os agentes em curso e fecha o diário.
5. Para retomar (outro dia, depois de um bastão, depois de decidir o que ficou à espera), rode `/plan-relay-pt-br:run <plano>` outra vez. O pré-voo encontra o diário aberto e o continua.

## Planos largos: paralelismo e pausa

Um plano mapeado para tempo (`"shape": "wide"`, veja [o README](../README.pt-BR.md)) é cortado para que muitas tasks rodem ao mesmo tempo.

- **Quantos ao mesmo tempo.** O pré-voo sugere o menor entre a camada mais larga do plano e 16. A camada mais larga é a profundidade, contada pelo `Blocked by:`, com mais tasks que não colidem no `Owns:` nem no `Repos:`. 16 é o teto padrão do Workflow do Claude Code, que nenhum script lê: acima dele, o excedente espera na fila, e o pré-voo avisa disso quando `CLAUDE_CODE_WORKFLOW_MAX_CONCURRENT_AGENTS` não está definida. O Antigravity usa o mesmo 16. Você pode baixar ou subir o número; passe de 3 só quando o `Owns:` garante que as tasks não se tocam.
- **Um erro de contrato pausa as tasks que ele afeta.** O worker classifica o erro: local (corrige na própria task), no contrato mas só acrescenta (subtask de fix, sem pausar) ou no contrato e quebra forma, nome, tipo ou semântica do que as folhas já usam (pausa); na dúvida, é quebra. Ele cria a subtask de fix e devolve `CONTRACT-BREAK: <ID do fix> — affects: <IDs>`. Uma mudança de que precisa fora do próprio `Owns:` vai no relatório como `OUTSIDE-OWNS: <caminho> — <o que precisa mudar>`.
- **Como a pausa viaja.** A condutora põe o fix no `Blocked by:` das tasks afetadas e escreve uma linha por fix em `agent_plans/<plano>/.pause` (o fix, os IDs afetados, o commit do fix ou `-`). O arquivo fica fora do git, pelo `.gitignore` que o modelo do plano põe na pasta dele. Enquanto ele existe, um hook avisa cada worker da corrida, uma vez, de que houve um pedido de pausa; o worker só para se a própria task está na lista: fecha o passo em andamento, escreve o `Next step:` e devolve `INTERRUPTED`. Uma task pausada aparece como `in-progress` com «pausada: espera <IDs>».
- **Relançamento.** Quando o fix fecha (e, no `share`, é integrado), a condutora remove a linha do `.pause` e relança cada task pausada a partir do `Next step:`, dizendo em que commit o contrato mudou. O relançamento por pausa não gasta a escalada única para um modelo mais forte. Uma task já `done` em cima do contrato errado ganha uma subtask de review para reverificar contra o fix.
- **Sem impasse nas arestas do próprio plano.** Um pedido fora do `Owns:` de um worker vira uma subtask que nunca espera uma task que espera pelo worker: quando a task dona do caminho não começou ou espera o worker (uma montagem), é a subtask que entra no `Blocked by:` dela. Uma task pausada não segura arquivos contra as próprias subtasks que ela espera, que assim podem rodar; contra qualquer outra, inclusive um fix de contrato, continua segurando. O `map.sh` recusa um ciclo de `Blocked by:` em qualquer plano, e antes de a corrida parar por falta de trabalho ela corta a aresta de uma subtask que espera a própria mãe e segue.
- **Um limite conhecido.** Uma pausa feita à mão, fora da corrida (editando o `Blocked by:` e o `## Log` numa sessão manual), não chega a um worker que uma corrida aberta está executando: só o arquivo `.pause` dispara o aviso. Com uma corrida aberta, pause pela condutora.

<a id="forecast"></a>
## Previsão

A previsão diz quanto tempo leva o que falta de um plano, e quantos tokens gasta, para cada número de agentes trabalhando ao mesmo tempo. Ela sai de uma linha `Size:` no cabeçalho de toda task que um agente executa: `small`, `medium` ou `large`. As tasks `human` não têm.

Antes de perguntar quantos agentes rodar, o pré-voo mostra uma tabela de troca como esta (os números são um exemplo):

| Trabalhadores | Tempo |
| :--- | :--- |
| 1 | 2 h 45 min a 6 h 27 min |
| 2 | 1 h 30 min a 3 h 31 min |
| 3 | 1 h 19 min a 3 h |

Abaixo dela vêm os tokens, que não dependem do número de agentes, as suas tasks que faltam, as tasks sem faixa e, quando for o caso, os avisos da correção e de uma tabela de faixas malformada. Os rótulos da pergunta levam os mesmos intervalos.

- **Como ler o intervalo.** A ponta de baixo é o que a corrida leva se toda task levar o mínimo da faixa dela, a de cima, se toda task levar o máximo. É uma duração, não um horário. Uma task em andamento conta inteira. Um agente a mais nem sempre ajuda: tasks que esperam umas pelas outras, ou que mexem nos mesmos arquivos ou repositório, não rodam juntas.
- **O que ela não conta.** O tempo das suas tasks (`decision` e `human`), que saem listadas à parte e continuam segurando as que esperam por elas; as tasks sem `Size:` válido, também listadas à parte; e as subtasks que ainda forem criadas, durante a corrida ou depois.
- **A correção.** Quando 5 tasks concluídas de um mesmo nível (`junior`, `mid` ou `senior`) têm o tempo registrado, os minutos das tasks que faltam nesse nível passam a seguir o que aquelas levaram. Os tokens se corrigem do mesmo jeito, pelo `Tokens:` das concluídas.
- **Onde aparece.** No pré-voo do `run`, no `status.sh` (texto e `--json`) e num cartão na aba Planos do [painel do VS Code](../hosts/vscode/README.pt-BR.md), do [pane do Claude Code](claude-code-pane.pt-BR.md) e do painel do Antigravity. O pré-voo e o `status.sh` precisam dos scripts do plano na versão 29 ou mais nova.

Um plano não tem previsão quando nenhuma task que falta tem faixa válida.

### A tabela de faixas

| `Size:` | Minutos | Tokens |
| :--- | :--- | :--- |
| `small` | 5 a 10 | 75.000 a 150.000 |
| `medium` | 8 a 20 | 115.000 a 225.000 |
| `large` | 15 a 30 | 175.000 a 350.000 |

Um projeto cujas tasks andam mais rápido ou mais devagar do que isso diz quanto em `agent_plans/_sizes.tsv`, que vale para todos os planos do projeto. Cada linha é uma faixa, os minutos mínimo e máximo e os tokens mínimo e máximo, separados por espaços ou tabs:

```
# size   min  max  tokens-min  tokens-max
small    5    10   75000       150000
large    20   45   200000      400000
```

Linhas vazias e as que começam com `#` não contam. A faixa sem linha fica com o padrão: acima, a `medium`. O arquivo está malformado quando uma linha não tem exatamente 5 campos, traz uma faixa desconhecida ou já citada, tem um número que não é inteiro positivo ou um mínimo maior que o máximo. Um arquivo malformado é ignorado inteiro, inclusive as linhas boas: vale a tabela padrão e a previsão avisa.

## O que você recebe no fim

O `## Closing` do diário lista o que precisa de você: as decisões que o piloto tomou sozinho, para revisar; as tasks à sua espera, cada uma com a ação concreta; os commits por fazer push (o piloto nunca faz push); e os imprevistos. Quando a pasta do plano está no `.gitignore`, o diário não vai para commit, e o fecho diz isso.

## Peças opcionais

Nenhuma delas para a corrida; o briefing do pré-voo diz quais faltam e o que muda sem elas.

- **Portão da janela de 5 h (Claude Code):** desligado por padrão, porque cada sonda é uma chamada real que gasta cota. Veja [a janela de 5 h](development.md#5-hour-window) para ligá-lo.
- **Aviso de contexto (Claude Code e Antigravity):** no Claude Code, o hook avisa perto de 300k tokens (ou `PLAN_RELAY_CONTEXT_LIMIT`); no Antigravity, o hook `PreInvocation` (`context-hook.sh`) aplica o limiar híbrido (`transcript.jsonl >= 600 KB` ou `invocationNum >= 40`, configurável via `PLAN_RELAY_CONTEXT_LIMIT` em KB, ex.: `1200`, `<tamanho>:<invocações>` como `1200KB:80`, ou `:<invocações>`), e injeta um `systemMessage` orientando o `/plan-relay:handoff`. O passo não leva `metadata`: o Antigravity descarta uma injeção cujo `metadata` traz uma string.
- **Modo Workflow (Claude Code):** quando a sessão tem a ferramenta `Workflow`, o run conduz o plano com o script determinístico do plugin: um worker por task livre, cada um na sua worktree do git em `<projeto>-worktrees/<plano>`, um relatório estruturado conferido pelo script, uma relançada num modelo mais forte e um revisor ao fim de cada fase. Sem a ferramenta, ou com o Workflow desligado, o run usa subagentes em background como antes; o `/plan-relay:check` diz qual. Veja [os limites conhecidos do pane](claude-code-pane.pt-BR.md) para o que esperar quando um cherry-pick dá conflito.
- **Notificações (Claude Code):** com a ferramenta `PushNotification`, os avisos chegam a você fora da sessão; sem ela, ficam no diário e na mensagem final.
- **Workflow determinístico e isolamento em worktree (Antigravity):** quando restam 6 ou mais tasks, o Antigravity pode conduzir ondas por `run_workflow` (`skills/run/workflow.py`) fora da janela de contexto do LLM, e `Workspace: share` roda tasks em worktrees git paralelos (mesmo compartilhando `Repos:`) integrando os commits localmente na condutora; veja [hosts/antigravity/README.pt-BR.md](../hosts/antigravity/README.pt-BR.md).
- **Verificação visual no navegador (Antigravity):** tasks de UI podem incluir um item opcional em `## Done when` marcado com `[browser]` (ou `browser:`, ou uma URL local como `http://localhost:...`) sem adicionar chaves novas no cabeçalho (`contract: 1`). Quando presente, o trabalhador do piloto inicia eventual servidor local (`IsDaemon: true`), delega a validação ao subagente `browser`, confirma o resultado e o caminho do screenshot em `BROWSER_HOST_FACTS` e registra essa evidência no `## Log` (ou em Artifact), enquanto o `workflow.py` inclui o checklist e as evidências no prompt do revisor e no resumo da corrida.
