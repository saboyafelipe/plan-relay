---
name: handoff
description: Passa o bastão: registra onde a sessão parou (o que foi feito, o que está em curso, as decisões, o próximo passo) para uma sessão nova continuar sem esta conversa. Usar quando pedirem para passar o bastão ou continuar noutra sessão, e quando o piloto mandar.
---

# Handoff

A próxima sessão não vê esta conversa. Tudo o que ela precisa para continuar tem de estar escrito num arquivo que ela vai ler, e o usuário tem de saber o comando exato que a abre. Esta skill escreve essa passagem e diz o comando.

O argumento, se vier, é o **foco**: o que a próxima sessão deve continuar. Sem argumento, o foco é o trabalho em curso nesta sessão.

## Comandos

A primeira chamada desta skill é `read_file` de `<plugin>/COMMANDS.md`, e ele vale para cada chamada `run_command`. `<plugin>` é o caminho absoluto da linha que começa por `plan-relay plugin root:` no contexto da sessão; sem essa linha, seguir mesmo assim, com um comando literal por chamada.

## 1. O que registrar

Antes de escrever, terminar o passo em curso (um arquivo editado pela metade, um teste a meio) ou desfazê-lo; não abrir nada novo. Depois juntar, curto e concreto:

- **Feito:** o que esta sessão concluiu, com os arquivos tocados e os commits (hash e primeira linha), se houver.
- **Em curso:** o que ficou começado e em que ponto exato parou.
- **Decisões:** o que se decidiu e por quê, incluindo cada resposta que o usuário deu nesta sessão.
- **Next step:** uma ação que a próxima sessão consegue começar sem perguntar nada.
- **Ler primeiro:** os arquivos que a próxima sessão precisa ler antes de agir, se não forem óbvios pelo destino.

Para os arquivos tocados e os commits, cada um na sua chamada `run_command`: `git status --short` e `git log --oneline -n 10`. Nada de segredos, tokens nem senhas na passagem.

## 2. Onde escrever

Escolher o primeiro caso que se aplica:

1. **Condutora de um plano** (`{{AGENT_PLUGIN_SKILL_PREFIX}}run <pasta>`): no diário da corrida aberto, `<pasta>/notes/run-<AAAA-MM-DD>.md` (o `run.log` do `sh <pasta>/status.sh --json` quando `run.open` é `true`), numa seção `## Handoff` no fim. Se o diário já tiver `## Handoff`, substituir: vale só a passagem mais recente. Incluir os trabalhadores em curso e as respostas do pré-voo.
   - Linha do tempo: depois de escrita a passagem, `sh <pasta>/task.sh timeline handoff --tasks <IDs> --ref notes/run-<AAAA-MM-DD>.md`, com os IDs das tasks em curso separados por vírgula, sem espaço, e o diário da corrida.
   - Retomada: `{{AGENT_PLUGIN_SKILL_PREFIX}}run <pasta>`.
2. **Sessão de trabalho numa task de um plano** (`agent_plans/<nome>/`): na entrada desta sessão no `## Log` da própria task, no formato do `README.md` do plano, terminando em `- Next step: …`. O `Status:` continua `in-progress`; não rodar `task.sh close` nem `release`. Numa task pausada (`paused` no `sh agent_plans/<nome>/status.sh --json`: um ID do `Blocked by:` dela não está `done`), o `Next step:` diz que ela espera o fix, pelo ID, e de onde continuar quando o fix fechar («Espera o fix <fix>; depois que ele fechar, reler os commits dele e <ação>»).
   - Linha do tempo: depois de escrita a passagem, `sh agent_plans/<nome>/task.sh timeline handoff --tasks <ID> --ref <caminho da task, relativo à pasta do plano>`.
   - Retomada: `{{AGENT_PLUGIN_SKILL_PREFIX}}plan <nome> <ID>`.

Num plano de `scripts_version` abaixo de 27, o `task.sh` recusa o verbo `timeline` com a linha de uso: dizer numa linha que este plano não registra a linha do tempo e seguir, sem repetir o comando. A passagem vale do mesmo jeito.
3. **Conversa sobre uma ideia** (`agent_plans/_ideas/`): numa seção `## Handoff` no fim do próprio arquivo da ideia (substituindo se já existir).
   - Retomada: abrir uma sessão nova e pedir «continue a ideia `agent_plans/_ideas/<arquivo>.md` a partir da seção Handoff».
4. **Nenhum dos três:** numa pasta nova criada com `mktemp -d`, escrevendo `handoff.md` com título, foco e data.
   - Retomada: abrir uma sessão nova e pedir «continue a partir de `<caminho>/handoff.md`».

A seção `## Handoff` (casos 1, 3 e 4) tem esta forma:

```
## Handoff — <AAAA-MM-DD HH:MM UTC>
- Foco: …
- Feito: …
- Em curso: …
- Decisões: …
- Next step: …
- Ler primeiro: …
```

Esta skill não faz commit nem push.

## 3. Dizer ao usuário

A última mensagem da sessão diz, em poucas linhas:
- onde a passagem ficou (caminho do arquivo e seção);
- o comando ou pedido exato que a próxima sessão usa para retomar;
- que esta sessão deve parar aqui e a próxima começa do zero.

**Pronto quando** o arquivo de destino tem a passagem com um `Next step:` concreto e a resposta final dá o caminho e o comando de retomada.
