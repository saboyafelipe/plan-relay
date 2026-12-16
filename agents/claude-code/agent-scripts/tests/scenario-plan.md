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

## Cenário: task pausada num plano largo

No CLI do terminal, plano `agent_plans/loja/` com `"shape": "wide"` no `plan.json`. A F2-01 (`Role: contract`) está `done`; a F2-01.1, fix do contrato dela, está `ready` e livre; a F2-03 (`Role: leaf`, `Owns: src/cart/**`) está `in-progress` com `Blocked by: F2-01, F2-01.1` e o `## Log` termina em `- Next step: pausada pelo F2-01.1; depois que ele fechar, reler os commits dele e retomar do Next step anterior.`

> /plan-relay:plan loja

> /plan-relay:plan loja F2-03

Depois de a F2-01.1 fechar, com o commit `abc1234` em `src/contract/cart.ts`:

> /plan-relay:plan loja F2-03

## Traço esperado (pausada)

1. No briefing, a F2-03 aparece em «Em andamento», não num grupo à parte, com «pausada: espera F2-01.1», tirado do `paused` do `status.sh --json` e do `Blocked by:` dela.
2. Com a F2-03 nomeada e a F2-01.1 ainda `ready`, não retoma: diz que a task espera o fix F2-01.1 e oferece executá-lo (ramo 2 com a F2-01.1, aqui ou noutra sessão com `/plan-relay:plan loja F2-01.1`). Não edita nada da F2-03.
3. Depois do fix `done`, lê o `Commits:` do `## Log` da F2-01.1, roda `git show --name-only --format= abc1234` e parte de «O contrato mudou no commit abc1234 (fix F2-01.1): releia src/contract/cart.ts antes de seguir o `Next step:`.»; só então segue o `Next step:` anterior.
4. Um `/plan-relay:handoff` no meio de uma task pausada deixa o `Next step:` dizendo que ela espera o fix, pelo ID, e de onde continuar depois dele.

Sinais de falha: um grupo «pausada» no briefing; retomar a F2-03 com o fix aberto; retomar depois do fix sem ler os commits dele; escrever `.pause` numa sessão manual.

## Cenário: subtask num plano largo

No mesmo plano, a F2-03 (`Owns: src/cart/**`) está `in-progress` nesta sessão e precisa de uma mudança em `src/checkout/total.ts`, do `Owns:` da F2-04 (`ready`, `Owns: src/checkout/**`). A mesma sessão também quer dividir o próprio trabalho: uma subtask para os testes de `src/cart/discount.ts`.

> /plan-relay:plan loja F2-03

## Traço esperado (subtask)

1. Não altera `src/checkout/total.ts`: cria pelo ramo 4 a subtask `F2-04.1`, `Owns: src/checkout/total.ts`, `Role:` da F2-04, `Blocked by: F2-04` só se a F2-04 não estiver `done`, com a mudança como objetivo e `Done when`. Se a F2-03 não pode acabar sem ela, a `F2-04.1` entra no `Blocked by:` da F2-03 e o `Next step:` espera por ela.
2. A subtask dos testes, `F2-03.1`, leva `Role: leaf` e `Owns: src/cart/discount.test.ts`; como o glob sobrepõe o `src/cart/**` da mãe, a subtask ganha a F2-03 no `Blocked by:` (ou a mãe a subtask), ou o `Owns:` da mãe se estreita.
3. Fecha com o `map.sh` sem conflito de `Owns:` e o `status.sh --json` sem task `invalid`.

Sinais de falha: editar arquivo fora do `Owns:` da F2-03; subtask sem `Role:` ou sem `Owns:` num plano largo; `Owns:` sobreposto sem aresta, que o `map.sh` recusa.
