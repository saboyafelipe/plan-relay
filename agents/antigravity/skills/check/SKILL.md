---
name: check
description: Confere o ambiente do plan-relay no Antigravity (jq, git, shell, plugin instalado, MCP App) e explica cada falta com o jeito de resolver, sem instalar nada sem perguntar. Usar quando perguntarem o que falta instalar, se o plugin está em dia ou por que o piloto não roda.
---

# Check — conferir o ambiente

O ambiente se confere por um script só, `<plugin>/scripts/check.sh`, a mesma fonte do pré-voo do `{{AGENT_PLUGIN_SKILL_PREFIX}}run` e do painel. Esta skill roda o script, lê o JSON e explica. As verificações não se repetem aqui: o que o script não confere, a skill não afirma.

## Comandos

Antes do primeiro comando, ler `<plugin>/COMMANDS.md` com `read_file` e segui-lo em cada chamada `run_command`. `<plugin>` é o caminho absoluto da linha que começa por `plan-relay plugin root:` no contexto da sessão. Sem essa linha, não rodar nada e dizer ao usuário: «A linha `plan-relay plugin root:` não está no contexto desta sessão: o hook `SessionStart` do plugin não rodou. Confira se o plugin está instalado e habilitado e abra uma sessão nova.»

## Passos

1. Rodar `sh <plugin>/scripts/check.sh --json` com `run_command` e ler a saída inteira. Código 0: nada obrigatório falta; 1: falta algo obrigatório; 2: uso errado.
2. Ler o objeto: `ok` e, em `checks[]`, para cada item, `id`, `status` (`ok`, `missing`, `warning`, `unknown`), `required` e `detail`.
3. Responder, nesta ordem:
   - **Uma linha de veredito:** «Tudo em dia» quando todo item está `ok`; «Nada obrigatório falta, mas há avisos» quando `ok` é `true` e algum item não está `ok`; «Falta o obrigatório» quando `ok` é `false`.
   - **O que falta** (`missing` ou `warning`), obrigatórios primeiro: o `id`, se é obrigatório ou opcional, o `detail` e o que deixa de funcionar sem isso.
   - **O que não deu para saber** (`unknown`): o `id` e o `detail`.
   - **O que está em dia:** uma linha só, com os ids `ok`.
4. Se algo faltar e o `detail` trouxer um comando de instalação ou correção, perguntar com `{{AGENT_ASK_TOOL}}` se o usuário quer que você rode esse comando agora, um item por opção, mais «Não, eu resolvo». Nunca instalar nem alterar nada sem confirmação. Depois de rodar o que ele escolheu, repetir o passo 1 e mostrar o que mudou.

## O que cada verificação diz

| id | Sem ela |
| :--- | :--- |
| `jq` (obrigatória) | o `selftest.sh` e o `summary.sh` não rodam; o piloto não começa. |
| `git` | não há commits do plano nem dos entregáveis. |
| `os`, `shell` | informativas; `warning` em `shell` quer dizer sistema onde os scripts não foram provados. |
| `plugin` | o plugin `plan-relay` não está corretamente instalado. |
| `mcp-app` | o painel visual no Antigravity precisa ser compilado/reinstalado (`npm run install-plugin --prefix hosts/antigravity`). |
| `agent-runtime` | informativa sobre a sessão do Antigravity. |

Esta skill não escreve arquivo nenhum e não faz commit.
