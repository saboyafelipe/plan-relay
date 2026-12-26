Status: ready
Type: code
Track: <trilha>
Tier: <junior, mid ou senior, pelos critérios da seção «Níveis» do README.md — apagar a linha nas tasks human>
Size: <small, medium ou large, pelos critérios da seção «Faixas» do README.md — apagar a linha nas tasks human>
Repos: <repositórios alterados, separados por vírgula — apagar a linha se a task não alterar nenhum>
{{#wide}}
Role: <contract, leaf, assembly ou verify, pela seção «Papéis» do README.md — obrigatório em toda task>
Owns: <globs dos arquivos que a task altera, separados por vírgula, pelo dialeto do README.md — sem sobreposição com uma task sem aresta com esta>
{{/wide}}
Blocked by: <IDs separados por vírgula — apagar a linha se não houver>

# <ID> - <título>

## Objetivo

<2–4 frases: o que passa a existir no fim e por que importa para o plano. Sem copiar a spec.>

## Ler antes

- `<caminho>` §<seção> — <o que procurar ali>

## Entregáveis

- `<caminho>` — <o que contém>

## Passos

1. <passo concreto, na ordem de execução>

## Pontos de avaliação

<Só o que a execução revela e a task não pode decidir de antemão. Cada item diz a ação:
registrar a decisão no `## Log` · editar a spec · criar a subtask <ID>.1 "<título>" com <conteúdo> e <bloqueios>.
Apagar a seção se não houver nenhum.>

- **<pergunta>** — Se <condição>, <ação>.

## Done when

- [ ] <verificação objetiva: só um comando entre crases, que o task.sh close roda de novo (ver o README.md); ou artefato + propriedade conferível>
- [ ] `## Log` preenchido; subtasks criadas aparecem no `MAP.md` (`sh agent_plans/<plano>/map.sh`).

## Log

<!-- A sessão que executa escreve aqui, uma entrada por sessão (formato no README.md do plano). -->
