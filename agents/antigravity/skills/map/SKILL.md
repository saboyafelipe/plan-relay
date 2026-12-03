---
name: map
description: Transforma um documento de plano ou ideia num mapa de tasks em agent_plans/<nome>/: fases, tasks autossuficientes com arestas de bloqueio, scripts de estado e plan.json. Usar quando pedirem para mapear um documento ou ideia em plano.
---

# Map — mapear um plano

Transformar um plano ou ideia num **task map**: uma pasta `agent_plans/<nome>/` no projeto onde o plano vira fases, cada fase vira tasks que cabem numa ou duas sessões de agente, e o estado vive no cabeçalho de cada task. Três scripts leem e mudam esse estado (`status.sh`, `task.sh`, `map.sh`), o `plan.json` identifica o plano, e `{{AGENT_PLUGIN_SKILL_PREFIX}}plan <nome>` abre cada sessão com o progresso e a escolha da próxima task.

O modelo está em `<plugin>/template/` (pt-BR) e `<plugin>/template/en/` (inglês).

**O contrato.** Os nomes de arquivo e pasta, as chaves do cabeçalho (`Status:`, `Type:`, `Track:`, `Tier:`, `Repos:`, `Blocked by:`), os valores (`ready`, `draft`, `code`, `decision`…), os marcadores (`## Done when`, `## Log`, `Next step:`) e as chaves do `plan.json` ficam sempre em inglês. O resto segue a língua do plano.

## Comandos

Antes do primeiro comando, ler `<plugin>/COMMANDS.md` com `read_file` e segui-lo em cada chamada `run_command`. `<plugin>` é o caminho absoluto da linha que começa por `plan-relay plugin root:` no contexto da sessão. Sem essa linha, parar e dizer ao usuário que o hook `SessionStart` do plugin não rodou.

## 0. Conferir que o plano ainda não foi mapeado

Com argumento (caminho relativo à raiz): ler cada `agent_plans/*/plan.json` com `read_file` e comparar `source`. Se já existir igual, parar e avisar «Este plano já está mapeado em `agent_plans/<nome>/`». Nunca apagar nem sobrescrever um plano existente.

**Origem que é uma ideia (`agent_plans/_ideas/<slug>.md`):** ler o cabeçalho:
- `Status: mapped` → parar e informar o plano da linha `Plan:`.
- `open`, `refining` ou `ready` → seguir, guardando `Open questions:` para o passo 3.
- Fora do contrato → avisar e parar.

## 1. Ler o plano e o repositório

Ler o documento inteiro com `read_file` (ou usar a conversa). Ler `AGENTS.md`, `GEMINI.md` ou `CLAUDE.md` quando existirem: as convenções entram no protocolo do plano. Conferir cada arquivo ou comando que o plano cita; premissa falsa vira decisão em aberto.

## 2. Desenhar o mapa

- **Nome da pasta:** ASCII minúsculo com hífens, sem colidir com `agent_plans/<nome>/`.
- **Fases:** em ordem de prioridade; fase 0 é fundação (decisões, pesquisas, dependências).
- **Tasks:** cabem em 1–2 sessões, com `Type:` (`code`, `research`, `prototype`, `decision`, `human`, `review`), `Track:`, `Tier:` (`junior`, `mid`, `senior`, salvo `human`), `Repos:` quando cruzar repos, e `Blocked by:` só para bloqueios reais.
- **Perfil (`full` ou `lean`):** propor `lean` quando houver até 2 fases, até 10 tasks e nenhuma `research`/`prototype`; senão `full`.
- **Língua:** `pt-BR` para português, `en` para inglês ou outras línguas.

## 3. Submeter o desenho

Apresentar: pasta (`agent_plans/<nome>/`), fases e entregas, lista de tasks por fase (ID, título, tipo, bloqueado por), caminho crítico, rascunhos, língua e perfil proposto (e quantas perguntas restam se for uma ideia). Perguntar se o usuário aprova e **parar aqui até aprovação explícita**.

## 4. Escrever a pasta

`<língua>` é `pt-BR` ou `en`; `<modelo>` é `<plugin>/template` (`pt-BR`) ou `<plugin>/template/en` (`en`).

1. Copiar scripts e `_template.md`:
   `sh <plugin>/template/copy.sh --lang <língua> agent_plans/<nome>`
2. Gerar `README.md` com o perfil confirmado (`full` ou `lean`):
   `sh <plugin>/template/profile.sh <perfil> <modelo>/README.md agent_plans/<nome>/README.md`
   Substituir `{{PLAN_NAME}}`, `{{PLAN_PATH}}` e `{{CONVENTIONS}}` com `edit_file`.
3. Escrever `PLAN.md` (link para a origem, princípios, tabela de fases, caminho crítico, fora de escopo; no `lean`, também «Decisões»).
4. Só no `full`: `spec/decisions.md` + `spec/`, `research/README.md`, `prototypes/README.md`. Em ambos: `notes/README.md`.
5. Por fase: `mkdir -p agent_plans/<nome>/phase-<N>-<slug>`, gerar `PHASE.md` com `sh <plugin>/template/profile.sh <perfil> <modelo>/PHASE.md agent_plans/<nome>/phase-<N>-<slug>/PHASE.md`, preencher e criar os arquivos `<ID>-<slug>.md` com `write_file`.
6. Criar `plan.json` (usando `date -u +%Y-%m-%dT%H:%MZ` e o `# scripts_version:` do `status.sh` copiado):
   ```json
   {
     "contract": 1,
     "name": "<nome>",
     "source": "<caminho relativo ou null>",
     "created": "<AAAA-MM-DDTHH:MMZ>",
     "language": "<pt-BR ou en>",
     "profile": "<full ou lean>",
     "scripts_version": 1
   }
   ```
7. Rodar `sh agent_plans/<nome>/map.sh`.

## 5. Provar numa cópia

Rodar `sh <plugin>/template/selftest.sh agent_plans/<nome>`. Se falhar, corrigir o mapa antes de entregar.
Se a origem era uma ideia: marcar como `mapped` com `sh <plugin>/scripts/idea.sh map <arquivo-da-ideia> agent_plans/<nome>`.

Mostrar o `sh agent_plans/<nome>/status.sh` e orientar os próximos comandos: `{{AGENT_PLUGIN_SKILL_PREFIX}}plan <nome>` ou `{{AGENT_PLUGIN_SKILL_PREFIX}}run <nome>`.
