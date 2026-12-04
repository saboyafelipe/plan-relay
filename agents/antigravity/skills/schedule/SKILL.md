---
name: schedule
description: Cria automações agendadas do Plan Relay (sidecars cron `"builtin": "schedule"`) para digest diário de planos ou piloto noturno programado, oferecendo test-run para calibrar `agent_permissions` sem auto-habilitar. Usar quando pedirem para agendar um digest, programar piloto noturno ou criar automação recorrente de planos.
---

# Schedule — automações agendadas

Esta skill cria uma **automação agendada** (`"builtin": "schedule"`) em `~/.gemini/config/sidecars/plan-relay-<slug>/sidecar.json` que abre uma conversa nova (`agentapi new-conversation`) em cronograma recorrente. Ela serve **apenas para automações cron do Plan Relay** — não para sidecars de UI, daemons contínuos nem timers pontuais (use a tool `schedule` para timers na sessão).

O argumento opcional pode trazer o preset (`digest` ou `piloto`), o plano (`<plano>`), o horário ou o cron.

## Comandos

Antes do primeiro comando, ler `<plugin>/COMMANDS.md` com `read_file` e segui-lo em cada chamada `run_command`. `<plugin>` é o caminho absoluto da linha `plan-relay plugin root:` no contexto da sessão; sem essa linha, seguir mesmo assim com um comando literal por chamada.

## 1. Descobrir planos e escolher preset

1. Descobrir o workspace e os planos existentes com chamadas paralelas:
   - `git rev-parse --show-toplevel` (caminho absoluto da raiz do repositório)
   - `ls agent_plans` e `read_file` de cada `agent_plans/<pasta>/plan.json` (ignorando `_ideas`)
2. Guiar o usuário **um passo por vez** via `{{AGENT_ASK_TOOL}}`, pulando o que já veio no pedido inicial:
   - **Preset:**
     - `Digest diário (Recommended)` — inspeciona `agent_plans/` (todos os planos ou um plano escolhido), lista tasks `owner` desbloqueadas, tasks `in-progress` paradas há muito tempo e decisões `[autopilot]` pendentes em `notes/run-*.md`.
     - `Piloto noturno` — roda `{{AGENT_PLUGIN_SKILL_PREFIX}}run <plano>` em modo agendado para o plano escolhido, entregando o `## Closing` em `notes/run-*.md` pronto no dia seguinte (sem `git push`, sem ações irreversíveis e respeitando a fronteira do dono).
   - **Plano-alvo:** obrigatório para `Piloto noturno`; para `Digest diário`, oferecer `Todos os planos do workspace (Recommended)` seguido dos nomes encontrados em `agent_plans/`.

## 2. Confirmar cadência, horário e fuso (CRON_TZ)

1. Perguntar a cadência via `{{AGENT_ASK_TOOL}}` (se ainda não informada): `Diária`, `Dias úteis (Seg–Sex)`, `Semanal`, `A cada hora` ou `Cron personalizado`.
2. Confirmar o horário ou dia da semana em seguida via `{{AGENT_ASK_TOOL}}`:
   - **Digest diário:** sugerir `09:00 (Recommended)`, `12:00`, `17:00` (o usuário pode digitar outro horário).
   - **Piloto noturno:** sugerir `02:00 (Recommended)`, `22:00`, `00:00`.
   - **A cada hora:** padrão `0 * * * *` (topo de cada hora), confirmando se quer outro minuto.
   - **Cron personalizado:** pedir a expressão cron de 5 campos em texto simples.
3. Determinar o **fuso horário IANA** (ex.: `America/Sao_Paulo`, `America/New_York`, `Europe/Lisbon` — nunca abreviações como `BRT`/`PST` nem offsets numéricos como `-03:00`):
   - Se o usuário já informou cidade ou fuso, converter para o nome IANA correspondente.
   - Caso contrário, tentar detectar o fuso da máquina (ex.: `readlink /etc/localtime`) ou confirmar com `{{AGENT_ASK_TOOL}}` oferecendo a zona detectada e opções comuns.
   - Se o usuário fornecer um cron que já começa com `CRON_TZ=` ou `TZ=`, manter sem duplicar o prefixo.

## 3. Montar prompt autônomo e gravar sidecar.json

Cada execução agendada abre uma conversa do zero, sem memória das anteriores. Escrever o prompt após `"--"` de forma autossuficiente, contendo:
- caminho absoluto do repositório (`<raiz-do-repo>`) e plano-alvo (`agent_plans/<plano>` ou todos os planos);
- fontes e scripts exatos para ler ou rodar (`status.sh --json`, `summary.sh`, `boundary.sh`, `notes/run-*.md`);
- limites estritos no `Piloto noturno`: seguir o protocolo do plano e `{{AGENT_PLUGIN_SKILL_PREFIX}}run <plano>`, parar em `Waiting on owner:` quando exigir decisão do dono, e nunca fazer `git push`, `merge` em remoto ou editar `Status:` à mão (`task.sh` e `map.sh` são os únicos caminhos);
- formato objetivo da resposta final.

Antes de gravar o arquivo, enviar uma mensagem curta ao usuário anunciando a criação da automação **`<display_name>`** (sem despejar detalhes internos de configuração). Gravar com `write_file` no caminho absoluto resolvido a partir de `~/.gemini/config/sidecars/plan-relay-<slug>/sidecar.json` (nunca dentro de worktree efêmero ou diretório temporário):

```json
{
  "builtin": "schedule",
  "args": [
    "CRON_TZ=America/Sao_Paulo 0 9 * * 1-5",
    "agentapi",
    "new-conversation",
    "--",
    "Inspecione agent_plans/ em /caminho/absoluto/do/repo usando status.sh --json e notes/run-*.md, e entregue um resumo objetivo com tasks owner desbloqueadas, tasks in-progress paradas e decisões [autopilot] pendentes."
  ],
  "restart_policy": "always",
  "display_name": "Plan Relay: Digest diário",
  "description": "Nos dias úteis às 09:00 (America/Sao_Paulo), resume pendências do dono, tasks paradas e decisões [autopilot].",
  "agent_permissions": {
    "workspace_uris": [
      "file:///caminho/absoluto/do/repo"
    ],
    "access_grants": []
  }
}
```

Regras obrigatórias de esquema e segurança:
- Usar apenas chaves em `snake_case` (`restart_policy`, `display_name`, `agent_permissions`, `access_grants`, `workspace_uris`).
- Sempre definir `"builtin": "schedule"`, `"restart_policy": "always"`, `"CRON_TZ=<zona> <5-campos>"` em `args[0]`, `"--"` antes do prompt e caminhos absolutos para qualquer script em `args`.
- **Nunca incluir campo inválido `"enabled"`** em `sidecar.json`.
- **Nunca editar `~/.gemini/config/user_config.json`** nem chamar comando ou RPC para habilitar ou iniciar o sidecar automaticamente.
- **Nunca inventar permissões nem usar curingas** (`command(*)`, `read_file(*)`, `read_file(/)`, `write_file(*)`, `mcp(*)`, `read_url(*)`, `allow(*)`); iniciar com `access_grants: []` (ou apenas grants já verificados) e calibrar no test-run.

## 4. Mostrar link do painel e propor test-run

Logo após gravar `sidecar.json`:
1. Informar ao usuário que a automação **`<display_name>`** (`plan-relay-<slug>`) foi criada, e mostrar o link direto para habilitá-la quando desejar: `[Automações](sidecar://dashboard)`. (Opcionalmente, chamar `open_plan_relay` se o painel ajudar a visualizar a seção de Automações.)
2. Explicar explicitamente que **após habilitada, a automação rodará em um projeto que herda permissões e presets globais, e todos os comandos não aprovados serão negados automaticamente**.
3. Perguntar com `{{AGENT_ASK_TOOL}}` se o usuário quer rodar um test-run agora:
   - `(Recommended) Sim, executar um test-run agora para calibrar permissões`
   - `Não, vou revisar as permissões e habilitar '<display_name>' em Automações`

## 5. Executar test-run e calibrar agent_permissions

Quando o usuário aceitar o test-run:
1. **Executar o fluxo uma vez na conversa atual:**
   - Para **Digest diário:** rodar `sh agent_plans/<plano>/status.sh --json` (ou para cada plano), `sh <plugin>/scripts/boundary.sh agent_plans/<plano>` e ler o último `notes/run-*.md` para gerar o resumo real.
   - Para **Piloto noturno:** validar o pré-voo (`sh <plugin>/scripts/summary.sh agent_plans/<plano>`, `sh <plugin>/scripts/boundary.sh agent_plans/<plano>`, `sh <plugin>/scripts/check.sh --json`) e testar os comandos reais do plano (`status.sh`, `task.sh`, `map.sh`) ou tools necessárias conforme aprovação do usuário, verificando se alguma ferramenta ou configuração está faltando.
2. **Atualizar `sidecar.json` com as permissões exatas verificadas:**
   - Registrar em `agent_permissions` apenas `workspace_uris` e `access_grants` realmente usados e no escopo mais estreito possível (`command(sh agent_plans/<plano>/status.sh --json)`, `read_file(<caminho-absoluto>)`, `write_file(<caminho-absoluto>)`, `mcp(<servidor>/<tool>)` se de fato chamado — nunca curingas).
   - Ajustar o prompt em `args` caso o test-run tenha revelado flags ou caminhos específicos necessários.
3. **Confirmação final:** resumir as permissões gravadas em **`<display_name>`** (`plan-relay-<slug>`) e lembrar o usuário de habilitá-la em `[Automações](sidecar://dashboard)`.
