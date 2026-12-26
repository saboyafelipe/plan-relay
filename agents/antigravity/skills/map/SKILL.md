---
name: map
description: Transforma um documento de plano ou ideia num mapa de tasks em agent_plans/<nome>/: fases, tasks autossuficientes com arestas de bloqueio, scripts de estado e plan.json. Usar quando pedirem para mapear um documento ou ideia em plano.
---

# Map — mapear um plano

Transformar um plano ou ideia num **task map**: uma pasta `agent_plans/<nome>/` no projeto onde o plano vira fases, cada fase vira tasks que cabem numa ou duas sessões de agente, e o estado vive no cabeçalho de cada task. Três scripts leem e mudam esse estado (`status.sh`, `task.sh`, `map.sh`), o `plan.json` identifica o plano, e `{{AGENT_PLUGIN_SKILL_PREFIX}}plan <nome>` abre cada sessão com o progresso e a escolha da próxima task.

O modelo está em `<plugin>/template/` (pt-BR) e `<plugin>/template/en/` (inglês).

**O contrato.** Os nomes de arquivo e pasta, as chaves do cabeçalho (`Status:`, `Type:`, `Track:`, `Tier:`, `Size:`, `Repos:`, `Role:`, `Owns:`, `Blocked by:`), os valores (`ready`, `draft`, `code`, `decision`…), os marcadores (`## Done when`, `## Log`, `Next step:`) e as chaves do `plan.json` ficam sempre em inglês. O resto segue a língua do plano.

## Comandos

Antes do primeiro comando, ler `<plugin>/COMMANDS.md` com `read_file` e segui-lo em cada chamada `run_command`. `<plugin>` é o caminho absoluto da linha que começa por `plan-relay plugin root:` no contexto da sessão. Sem essa linha, parar e dizer ao usuário que o hook `SessionStart` do plugin não rodou.

## 0. Conferir que o plano ainda não foi mapeado

Com argumento (caminho relativo à raiz): ler cada `agent_plans/*/plan.json` com `read_file` e comparar `source`. Se já existir igual, parar e avisar «Este plano já está mapeado em `agent_plans/<nome>/`». Nunca apagar nem sobrescrever um plano existente.

**Origem que é uma ideia (`agent_plans/_ideas/<slug>.md`):** ler o cabeçalho:
- `Status: mapped` → parar e informar o plano da linha `Plan:`.
- `open`, `refining` ou `ready` → seguir, guardando `Open questions:` para o passo 3.
- Fora do contrato → avisar e parar.

## 1. Ler o plano e o repositório

Iniciar `update_steps` com as etapas (Descoberta → Desenho → Aprovação → Geração → Validação) marcando a descoberta como `in_progress`, e atualizar `update_focus` a cada etapa. Ler o documento inteiro com `read_file` (ou usar a conversa). Ler `AGENTS.md`, `GEMINI.md` ou `CLAUDE.md` quando existirem: as convenções entram no protocolo do plano. Conferir cada arquivo ou comando que o plano cita; premissa falsa vira decisão em aberto.

## 2. Desenhar o mapa

Avançar `update_steps` (descoberta `done`, desenho `in_progress`) e `update_focus` ao iniciar o desenho:
- **Nome da pasta:** ASCII minúsculo com hífens, sem colidir com `agent_plans/<nome>/`.
- **Fases:** em ordem de prioridade; fase 0 é fundação (decisões, pesquisas, dependências).
- **Tasks:** cabem em 1–2 sessões, com `Type:` (`code`, `research`, `prototype`, `decision`, `human`, `review`), `Track:`, `Tier:` (`junior`, `mid`, `senior`, salvo `human`), `Size:` (`small`, `medium`, `large`, salvo `human`; `draft` e `decision` incluídos), os dois pelos critérios das seções «Níveis» e «Faixas» do `README.md` do plano, `Repos:` quando cruzar repos, e `Blocked by:` só para bloqueios reais.
- **Perfil (`full` ou `lean`):** propor `lean` quando houver até 2 fases, até 10 tasks e nenhuma `research`/`prototype`; senão `full`.
- **Forma (`shape`: `wide` ou `narrow`):** a resposta à pergunta «tempo ou custo» do passo 3, independente do perfil: tempo dá `wide`, custo dá `narrow`. Propor `wide` quando o plano põe o tempo à frente (prazo, muitos agentes de uma vez) e o desenho tem folhas que correm juntas (duas ou mais tasks de uma fase sem aresta e com `Owns:` disjuntos); senão `narrow`.
- **Fases estruturais** (só no `wide`): fundação (`Role: contract`: contratos, testes de contrato em red, encaixes, níveis de teste) → folhas (`Role: leaf`, em paralelo, deixam os testes de contrato verdes e escrevem os testes de unidade) → montagem (`Role: assembly`, dona do que não se divide) → verificação (`Role: verify`, `Type: review`: integração, captura de tela contra o mockup quando há UI, destino dos achados, detalhe dos `draft` da fase seguinte com o `Tier:` e o `Size:` conferido, no lugar da `review` de fecho). Toda task tem `Role:` (`contract`, `leaf`, `assembly` ou `verify`); toda task que altera arquivos tem `Owns:` (globs por vírgula, dialeto da seção «Cabeçalho» do `README.md` do plano), e duas tasks sem caminho de `Blocked by:` entre elas nunca têm `Owns:` sobreposto (o `map.sh` recusa). Arestas para a fase seguinte por dependência real, não pela verificação inteira.
- **Encaixes** (só no `wide`): cada arquivo que 3 ou mais folhas alterariam vira peças na fundação quando o build aceita peças (CSS por módulo com prefixo ou `@layer`, i18n por namespace, CHANGELOG por fragmento, registros e rotas por arquivo carregado por glob); senão, ou com menos de 3, fica com a montagem. `package.json` e lockfile: a fundação instala as dependências, ou a montagem é dona.
- **Pirâmide de testes** (só no `wide`): níveis contrato, unidade, integração e carga/e2e, com comando e cadência. Num projeto existente, descobrir em vez de impor: scripts de teste do `package.json` (ou `Makefile`, `pyproject.toml`…), pastas de teste e tags, lendo arquivos e listando pastas. Com uma suíte só, a task roda os testes dos arquivos que mudou e a verificação roda a suíte inteira; comando lento nunca no `## Done when` de uma folha.
- **Língua:** `pt-BR` para português, `en` para inglês ou outras línguas.

## 3. Submeter o desenho

Marcar desenho `done` e aprovação `in_progress` em `update_steps` e atualizar `update_focus`. Quando `<Artifact Directory Path>` estiver no contexto da sessão, criar um Artifact em `<Artifact Directory Path>/plan-map-<nome>.md` via `write_file` (`Overwrite: true`, `ArtifactMetadata: { UserFacing: true, RequestFeedback: true, Summary: "Mapa proposto para <nome> com fases, caminho crítico e diagrama DAG" }`) contendo:
- pasta (`agent_plans/<nome>/`), língua, perfil proposto, a pergunta «tempo ou custo» com a forma proposta e a razão, e perguntas em aberto (se vier de uma ideia);
- tabela de fases e entregas, além da lista de tasks por fase (ID, título, tipo, nível, faixa do `Size:`, `Blocked by:` e rascunhos; no `wide`, também `Role:` e `Owns:`), e, no `wide`, os encaixes e os níveis de teste encontrados;
- caminho crítico e diagrama Mermaid `flowchart LR` das dependências `Blocked by:` (colocando rótulos com parênteses ou colchetes entre aspas e sem tags HTML).

Manter a resposta no chat concisa apontando para o Artifact, destacando apenas pontos que pedem escolha (perfil, «tempo ou custo», rascunhos ou perguntas em aberto), e pedir aprovação via botão **"Proceed"** ou resposta explícita (sem `<Artifact Directory Path>`, apresentar os dados diretamente no chat). **Parar aqui até aprovação explícita.**

## 4. Escrever a pasta

Com aprovação confirmada, marcar aprovação `done` e geração `in_progress` em `update_steps` e atualizar `update_focus` antes de gerar os arquivos. `<língua>` é `pt-BR` ou `en`; `<modelo>` é `<plugin>/template` (`pt-BR`) ou `<plugin>/template/en` (`en`).

1. Copiar scripts, `_template.md` e o `.gitignore` do plano (linha `.pause`: o marcador das pausas do piloto fica fora do git):
   `sh <plugin>/template/copy.sh --lang <língua> agent_plans/<nome>`
   Depois, resolver os blocos do `_template.md` no próprio arquivo:
   `sh <plugin>/template/profile.sh <perfil> --shape <forma> agent_plans/<nome>/_template.md agent_plans/<nome>/_template.md`
2. Gerar `README.md` com o perfil (`full` ou `lean`) e a forma (`wide` ou `narrow`) confirmados:
   `sh <plugin>/template/profile.sh <perfil> --shape <forma> <modelo>/README.md agent_plans/<nome>/README.md`
   Substituir `{{PLAN_NAME}}`, `{{PLAN_PATH}}` e `{{CONVENTIONS}}` com `edit_file`; no `wide`, também `{{TEST_CONTRACT}}`, `{{TEST_UNIT}}`, `{{TEST_INTEGRATION}}` e `{{TEST_LOAD}}`, pelo comando de cada nível entre crases, ou `—`.
3. Escrever `PLAN.md` (link para a origem, princípios, tabela de fases, caminho crítico, fora de escopo; no `lean`, também «Decisões»).
4. Só no `full`: `spec/decisions.md` + `spec/`, `research/README.md`, `prototypes/README.md`. Em ambos: `notes/README.md`.
5. Por fase: `mkdir -p agent_plans/<nome>/phase-<N>-<slug>`, gerar `PHASE.md` com `sh <plugin>/template/profile.sh <perfil> --shape <forma> <modelo>/PHASE.md agent_plans/<nome>/phase-<N>-<slug>/PHASE.md`, preencher e criar os arquivos `<ID>-<slug>.md` com `write_file`.
6. Criar `plan.json` (usando `date -u +%Y-%m-%dT%H:%MZ` e o `# scripts_version:` do `status.sh` copiado):
   ```json
   {
     "contract": 1,
     "name": "<nome>",
     "source": "<caminho relativo ou null>",
     "created": "<AAAA-MM-DDTHH:MMZ>",
     "language": "<pt-BR ou en>",
     "profile": "<full ou lean>",
     "shape": "<wide ou narrow>",
     "scripts_version": 1
   }
   ```
   O `shape` vai sempre, `narrow` incluído.
7. Rodar `sh agent_plans/<nome>/map.sh`: sem recusa nenhuma — num plano `wide`, nenhum `Owns:` sobreposto sem aresta nem `Role:` ausente.

## 5. Provar numa cópia

Marcar geração `done` e validação `in_progress` em `update_steps` com `update_focus` na validação. Rodar `sh <plugin>/template/selftest.sh agent_plans/<nome>`. Se falhar, corrigir o mapa antes de entregar.
Se a origem era uma ideia: marcar como `mapped` com `sh <plugin>/scripts/idea.sh map <arquivo-da-ideia> agent_plans/<nome>`.

Ao passar `selftest.sh`, concluir `update_steps` (todos `done`), mostrar o `sh agent_plans/<nome>/status.sh`, opcionalmente focar o painel com `open_plan_relay` (`focusPlan: "<nome>"`, `tab: "plans"`) quando ajudar o dono a explorar o mapa criado, e orientar os próximos comandos: `{{AGENT_PLUGIN_SKILL_PREFIX}}plan <nome>` ou `{{AGENT_PLUGIN_SKILL_PREFIX}}run <nome>`.
