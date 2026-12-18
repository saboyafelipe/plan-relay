---
name: archive
description: Arquiva um plano concluído de agent_plans/: recusa um plano com task aberta, gera o SUMMARY.md (dados e narrativa), propõe a colheita, oferece arquivar as sessões registradas onde o agente permite, limpa worktrees e branches que sobraram e roda task.sh archive. Usar quando pedirem para arquivar, encerrar ou resumir um plano que terminou.
argument-hint: "nome do plano (opcional)"
---

# Archive

Um plano com todas as tasks fechadas sai da lista de ativos por esta skill: ela confere que nenhuma task está aberta, escreve o `SUMMARY.md` do plano (a metade de dados vem de script, a narrativa é escrita aqui), propõe o que colher para fora do plano e só move o que a pessoa escolher, oferece arquivar as sessões registradas nas tasks quando o agente tem como, limpa os worktrees e os branches locais que sobraram e termina com `task.sh archive --yes`. O argumento, se vier, é o nome do plano.
