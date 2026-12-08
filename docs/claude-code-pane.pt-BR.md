[English](claude-code-pane.md) | **Português**

# O pane no Claude Code

O pane «Plan Relay» mostra os planos do projeto dentro do Claude Code, no terminal e na aba Code do aplicativo Desktop. Ele tem as mesmas abas do [painel do VS Code](../hosts/vscode/README.pt-BR.md) (Agora, Planos, Ideias), os mesmos filtros e as mesmas regras, porque os dois leem os planos com o mesmo código. Antes delas vem uma aba só do pane, «Caixa do dono»: as tasks `decision` e `human` de todos os planos que esperam por você, com as opções de cada decisão (a recomendada dita por escrito) e os passos e o checklist de cada `human`. O cartão de uma decisão recebe a sua resposta (uma das opções ou as suas palavras, e um motivo opcional), e o de uma `human` tem «Dar por feita…»; cada um mostra o comando exato antes de enviar, e o agente grava a resposta pelas regras do plano e fecha a task quando a sessão ficar livre. O pane mesmo não grava arquivo do plano. O cartão aberto de um plano em Planos também tem a seção «Último run», lida do diário mais novo do piloto: o resultado de cada task, as decisões `[autopilot]` com o estado de revisão, as escaladas, os conflitos de partilha e os commits por enviar, também só para leitura. O que muda é o que a interface do Claude Code sabe desenhar e fazer. Para saber onde o pane aparece e qual é a versão mínima, veja o [README](../README.pt-BR.md).

## Como se atualiza

Depois de cada turno e de cada chamada de ferramenta, alguns segundos depois que um arquivo de `agent_plans/` muda (mesmo por um worker ou por um editor fora da sessão) e pelo botão «Atualizar». O hook `FileChanged` do plugin deixa um carimbo em `agent_plans/.plan-relay/`, uma pasta que fica fora do git, e o pane o confere a cada dois segundos. Enquanto nenhum carimbo chega na sessão, o pane confere os arquivos do plano a cada minuto e só relê quando um deles mudou. A aba e os filtros que você escolheu valem para qualquer projeto que abrir depois.

## O que difere do painel do VS Code

- **Apagar um plano:** o VS Code o manda para a lixeira do sistema; o pane o move para `agent_plans/_trash/`. Nos dois casos dá para recuperar.
- **Sem abrir arquivo:** não há «Abrir» do plano, da ideia nem da pasta das ideias, porque o Claude Code não abre arquivo num editor.
- **Ações só no detalhe e no cartão:** executar ou retomar, refinar e criar tasks ficam no rodapé do detalhe da task ou da ideia, não em cada linha, para a árvore não ganhar mais uma parada de Tab por linha.
- **Grafo e resumo da corrida na conversa:** na aba Code do app Desktop, o cartão aberto de um plano também tem «Ver grafo» e, num plano com diário do piloto, «Ver resumo da corrida». Eles pedem ao agente, numa mensagem enviada quando a sessão ficar livre, que mostre essa tela do servidor MCP só de leitura do plugin, que desenha na conversa. O terminal e o VS Code não desenham essas telas, por isso os botões não aparecem lá.
- **Confirmações dentro do pane:** o que o VS Code pergunta numa janela (desistir, reabrir, apagar, conduzir o plano com um run já aberto) é um bloco que abre no lugar dos botões de onde foi pedido, com os mesmos textos, e o resto do pane fica à vista. Desistir e apagar ganham a borda de erro. O botão Confirmar fica esmaecido, não desabilitado, enquanto o motivo não é válido; apertado, ele diz isso e não roda nada.
- **Avisos em texto:** o sucesso de copiar, desistir, reabrir ou apagar, e as recusas, aparecem numa linha do pane, não numa notificação.
- **Busca sem realce:** a lista se estreita aos resultados, mas o trecho encontrado não é destacado.
- **Progresso em texto:** a barra empilhada de um cartão é uma linha como «40% · 4/10 · ● 4 concluídas…», e o anel de progresso de uma fase é um glifo (● feita, ⌀ abandonada, ◐ em andamento, ◌ só rascunhos, ○ por começar) com «feitas/total».
- **Sem dica ao passar o ponteiro:** o que o VS Code diz numa dica está no texto ou não aparece.
- **Links em texto:** «→ substituta» e a raiz de uma desistência são texto na linha; os botões que levam a elas estão no detalhe.
- **Atualização fixa:** um carimbo conferido a cada dois segundos, ou a cada minuto sem o hook, só com o pane aberto. O VS Code tem uma configuração para o intervalo e pausa com a view escondida.

## Limites conhecidos

- **Telas só no app Desktop:** «Ver grafo» e «Ver resumo da corrida» estão no pane da aba Code do app Desktop. O terminal e o VS Code não desenham as telas do plugin, por isso os botões não aparecem.
- **«Último run» é uma revisão curta:** não tem telemetria por modelo, nem aprovar/revisar uma decisão do piloto (isso fica no painel do Antigravity), nem o estado do `git` dos commits por enviar, nem botão para abrir o diário. A tela de resumo do run tem a telemetria e o estado do `git`.
- **Resposta do Inbox custa um turno:** o pane não escreve a resposta. Ele manda o comando ao agente, o que custa um turno e espera a sessão ficar livre.
- **Modo Workflow do run:** as worktrees ficam em `<projeto>-worktrees/<plano>`, fora da pasta do projeto. O run integra e confere sozinho o trabalho pronto: uma verificação que só roda na pasta do projeto (a worktree não tem as dependências instaladas) roda lá depois do cherry-pick, e uma falha ganha uma rodada de correção antes de a task esperar por você. Um cherry-pick que dá conflito ganha um trabalhador que faz o rebase da branch da task sobre a branch do plano e junta os dois lados, e a task é integrada de novo. Só quando os dois lados não cabem juntos a task fica `in-progress`, com os commits na branch `wf/<plano>/<ID>` e a escolha para você fazer. O diário de um run interrompido, retomado numa sessão nova, fica só no `## Log` de cada task. A condutora remove as worktrees, e só as integradas.
- **Run sem o modo Workflow:** a condutora conduz os trabalhadores a partir do contexto da própria sessão. Na aba Code do app Desktop, o próprio app ocupa cerca de 86k tokens desse contexto antes de o run ler o plano (prompt do sistema, ferramentas, conectores e a lista de skills), e o aviso de contexto vem perto de 150k (`PLAN_RELAY_CONTEXT_LIMIT`). A sessão chega ao aviso mais cedo do que o tamanho do plano faz esperar e passa o bastão; a sessão seguinte retoma pelo diário. Cada relatório de trabalhador também chega duas vezes à condutora, como mensagem do agente e como notificação da task, o que é do app. O modo Workflow roda o laço fora do contexto da sessão e não tem esse limite.
- **Uma permissão de leitura no modo manual:** no modo de permissão manual, a primeira skill da sessão que lê um arquivo da pasta do plugin (fora do projeto) para no diálogo «Read outside the working directories», e um trabalhador do piloto em segundo plano tem essa leitura recusada. O auto mode não pergunta. Um plugin não pode declarar a leitura para si: salve em `~/.claude/settings.json` a regra de permissão que o `/plan-relay-pt-br:check` mostra, com a pasta do plugin por extenso. A seção «Leitura da pasta do plugin» do README mostra a forma dela.
- **Ainda sem confirmação:** se o app Desktop pede confirmação antes de rodar um Workflow em modo de permissão manual, e se as telas conseguem ler dados que um resultado de ferramenta leva fora do conteúdo estruturado. O plugin funciona sem nenhuma das duas.

## Instale um só pacote

Instale o `plan-relay` ou o `plan-relay-pt-br`, não os dois. Com os dois, o Claude Code mostraria dois panes, um por idioma.
