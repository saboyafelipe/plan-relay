---
name: refine
description: Afina uma ideia de agent_plans/_ideas/ por sabatina: perguntas em rondas, com opções e uma recomendação; grava as respostas como decisões e propõe a ideia como pronta quando não sobra pergunta. Usar quando pedirem para afinar ou sabatinar uma ideia, ou para responder às perguntas em aberto dela.
---

# Refine

Uma ideia (`agent_plans/_ideas/<slug>.md`, na forma do modelo `<plugin>/template/idea.md`) guarda o que se quer, o que já se decidiu e o que falta responder. Esta skill faz a sabatina: em cada ronda, pergunta tudo o que já dá para responder, grava cada resposta como decisão e cada pergunta nova que a resposta abriu, até não sobrar pergunta. Aí propõe a ideia como pronta (`ready`), e só a pessoa confirma.

O argumento, se vier, é o caminho ou o slug da ideia.

## Comandos

Antes do primeiro comando, ler `<plugin>/COMMANDS.md` com `read_file` e segui-lo em cada chamada `run_command`. `<plugin>` é o caminho absoluto da linha que começa por `plan-relay plugin root:` no contexto da sessão. Sem essa linha, parar e dizer ao usuário que o plugin plan-relay não está carregado nesta sessão.

**O cabeçalho só muda pelo `idea.sh`.** `Status:` e `Open questions:` nunca se escrevem com `edit_file`; o corpo (título, texto, «Decisões», a seção das perguntas) sim. Nos comandos abaixo, `<arquivo>` é o caminho da ideia a partir da raiz, `agent_plans/_ideas/<slug>.md`.

## 1. Achar a ideia

Iniciar `update_steps` (Localizar ideia → Rodadas de refinamento → Gravar e sincronizar → Confirmar pronta) marcando o primeiro passo como `in_progress`, e atualizar `update_focus` a cada etapa.
- Com argumento: o arquivo citado, ou `agent_plans/_ideas/<slug>.md`.
- Sem argumento: a ideia desta conversa, se houver; senão, a única de `agent_plans/_ideas/` que não esteja `mapped` (arquivos que começam por `_` ou `.` não são ideias). Com mais de uma, perguntar qual; com nenhuma, dizer que não há ideia para afinar e que `{{AGENT_PLUGIN_SKILL_PREFIX}}idea` cria uma.

Ler o arquivo inteiro com `read_file`. Pelo `Status:`:

- **`mapped`:** recusar. A ideia já virou o plano da linha `Plan:`; dizer qual e que mudanças vão para o plano (`{{AGENT_PLUGIN_SKILL_PREFIX}}plan`), ou para uma ideia nova.
- **`open`:** `sh <plugin>/scripts/idea.sh status <arquivo> refining`.
- **`refining`:** seguir.
- **`ready`:** dizer que a ideia já está pronta e perguntar se a pessoa quer reabri-la. Só se ela quiser, seguir; a primeira pergunta nova gravada a devolve a `refining`.
- Sem `Status:` ou com outro valor: dizer que o cabeçalho está fora do contrato e parar.

**A língua** das perguntas e de tudo o que se grava é a da ideia, não a desta skill.

## 2. Montar a ronda

Atualizar `update_focus` para a ronda atual e avançar `update_steps` (ronda de refinamento `in_progress`). A **fronteira** são as perguntas que já dá para responder agora: as da seção marcada cuja resposta não depende de outra pergunta ainda aberta, mais lacunas que a leitura revelar.

Para cada pergunta da fronteira:
- reescrevê-la para que se responda sem reler a ideia, numa frase;
- quando houver, duas a quatro opções concretas, cada uma com a consequência em poucas palavras, e uma **recomendação** (a opção primeiro, com `(Recommended)` ou `(Recomendada)`, e o porquê). Pergunta aberta de verdade vai em texto.

Fazer a ronda toda de uma vez com `{{AGENT_ASK_TOOL}}` para as perguntas com opções (2 a 4 opções cada); as perguntas abertas vão em texto na mesma resposta. A pessoa pode responder «não sei agora» ou pular: a pergunta continua aberta.

## 3. Gravar

Atualizar `update_focus` e marcar a etapa de gravação `in_progress` em `update_steps`. Com `edit_file`, no corpo da ideia:

1. **Cada resposta vira decisão:** um item em «Decisões» com o quê, por quê e quem decidiu (a pessoa). A pergunta respondida sai da seção marcada.
2. **Perguntas novas** que as respostas abriram entram na seção marcada, um item `- ` por pergunta.
3. Uma resposta que muda o que o texto da ideia diz corrige o texto também.

Depois, sempre: `sh <plugin>/scripts/idea.sh sync <arquivo>`. Se a ideia estava `ready` e a ronda gravou pergunta nova: `sh <plugin>/scripts/idea.sh status <arquivo> refining`.

Para saber quantas sobraram, `sh <plugin>/scripts/idea.sh count <arquivo>`; não contar a olho.

## 4. Repetir ou fechar

- **Sobrou pergunta:** nova ronda (passo 2, voltando `update_steps` para rodadas de refinamento `in_progress`), a não ser que a pessoa queira parar.
- **Zero perguntas:** quando `<Artifact Directory Path>` estiver no contexto da sessão, emitir um Artifact em `<Artifact Directory Path>/idea-ready-<slug>.md` via `write_file` (`Overwrite: true`, `ArtifactMetadata: { UserFacing: true, RequestFeedback: true, Summary: "Ideia <slug> pronta para revisão: decisões fechadas e próximo passo" }`) resumindo as decisões fechadas (o quê, por quê e quem decidiu) e os próximos passos (`{{AGENT_PLUGIN_SKILL_PREFIX}}map <arquivo>`). Manter a resposta concisa no chat apontando para o Artifact (ou resumindo as decisões desta sessão se `<Artifact Directory Path>` não estiver disponível) e perguntar com `{{AGENT_ASK_TOOL}}` se a pessoa confirma a ideia como pronta (ou aprova com **"Proceed"**). Só com o sim: `sh <plugin>/scripts/idea.sh status <arquivo> ready` e concluir `update_steps` (todos `done`). Sem o sim, a ideia fica `refining`; perguntar o que falta e voltar ao passo 2.

## 5. Parar no meio

Quando a pessoa para antes de zerar as perguntas, terminar a gravação em curso (passo 3, com o `sync`) e escrever o bastão na seção `## Handoff` do próprio arquivo da ideia, pelo procedimento de `{{AGENT_PLUGIN_SKILL_PREFIX}}handoff`. O `Status:` fica `refining`.

Esta skill não faz commit: `agent_plans/` pode estar fora do git, e quem decide é o usuário.

## 6. Dizer ao usuário

Em poucas linhas: o caminho da ideia, o estado (`refining` ou `ready`), quantas perguntas sobraram (saída do `idea.sh count`) e o que vem depois: com `ready`, mapear com `{{AGENT_PLUGIN_SKILL_PREFIX}}map <arquivo>`; com perguntas, rodar `{{AGENT_PLUGIN_SKILL_PREFIX}}refine <arquivo>` de novo. Quando ajudar o dono a acompanhar a ideia no painel, chamar `open_plan_relay` com `tab: "ideas"`.

**Pronto quando** cada resposta está em «Decisões», cada pergunta aberta está na seção marcada, `Open questions:` é a saída do `idea.sh count`, e o `Status:` só passou a `ready` com confirmação da pessoa.
