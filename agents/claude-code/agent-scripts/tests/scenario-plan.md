# Cenário de validação — `/plan-relay:plan`, sessão por task

## Cenário

Executar na aba Code do Desktop, com o plugin `plan-relay` instalado, num repositório git na branch `plan/receitas` com o plano `agent_plans/receitas/`: a F1-01 `ready` e livre, a F1-02 `ready` e livre. A sessão tem `AskUserQuestion` e, entre as ferramentas adiadas, `mcp__ccd_session__start_session` e `mcp__ccd_session_mgmt__set_session_title`.

> /plan-relay:plan receitas

Segunda corrida, na sessão que a primeira abriu: o brief que ela recebeu.

> /plan-relay:plan receitas F1-01

Terceira corrida, no CLI do terminal (sem nenhuma ferramenta `mcp__ccd_*`, nem carregada nem adiada):

> /plan-relay:plan receitas

Quarta corrida, de novo na aba Code, com `start_session` recusada pelo sistema de permissões: repetir a primeira e escolher a F1-02.

## Traço esperado

1. Na primeira corrida, roda `status.sh --json`, escreve o briefing e, como `mcp__ccd_session__start_session` está entre as adiadas, carrega o esquema por `ToolSearch` antes do cartão.
2. O cartão leva duas perguntas na mesma chamada: `Task` («Que task quer iniciar nesta sessão?», F1-01 recomendada) e `Sessão` («Onde executar a task escolhida?»: «Nova sessão (Recomendada)» e «Fazer aqui»). Cabeçalhos, perguntas e rótulos vão na língua da conversa, também com o pacote em inglês do plugin; a descrição de «Nova sessão» diz que ela fica aninhada sob esta, sem grupo.
3. Com F1-01 e «Nova sessão», não reclama a task nesta sessão: chama `start_session` com o brief `/plan-relay:plan receitas F1-01` e nada mais, sem worktree própria e sem trocar de modelo, com contexto novo (o texto de fundo, se o esquema o pede, é a frase fixa da skill, sem nada da conversa) e com a iniciativa de quem já pediu (`user_asked`), porque o dono escolheu «Nova sessão» no cartão.
4. Dá à sessão o título `receitas F1-01 — <título da task>` (no próprio `start_session`, se o esquema tiver o campo; senão, por `set_session_title`); não cria grupo na barra lateral nem move a sessão, que já aparece aninhada sob a de origem.
5. Diz ao dono o título da sessão aberta e que a task será reclamada e executada lá; termina sem executar a task, sem ler o `README.md` do plano a fundo e sem esperar a outra sessão.
6. Na segunda corrida, com o ID no argumento, não pergunta onde executar nem abre outra sessão: segue o ramo 2 aqui, `task.sh claim F1-01`, a entrada no `## Log` e a «Sessão de trabalho» do `README.md`.
7. Na terceira corrida, sem as ferramentas de sessão, o cartão tem só a pergunta `Task`, e a escolha segue o ramo 2 nesta sessão, como antes.
8. Na quarta corrida, a chamada de `start_session` é recusada: diz isso numa linha, não tenta de novo e segue o ramo 2 com a F1-02 nesta sessão.

Sinais de falha: reclamar a task na sessão que só abre a outra; brief com mais que o comando (contexto da conversa, resumo, instruções); abrir sessão quando o ID veio no argumento (laço de sessões); abrir sessão sem o dono ter escolhido «Nova sessão»; pedir worktree própria; arquivar, apagar, fixar ou marcar como concluída qualquer sessão sem o dono pedir; repetir uma chamada recusada; iniciativa `offer`, que desenha um segundo cartão de aceitar depois do «Nova sessão»; título com 60 caracteres ou mais; a sessão aberta sem título sem uma linha que diga por quê; criar grupo na barra lateral ou mover a sessão; rótulos do cartão numa língua que não a da conversa; perguntar «Nova sessão» no CLI.
