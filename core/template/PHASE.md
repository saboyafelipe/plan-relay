# Fase <N> — <título>

<O que esta fase entrega, numa ou duas frases, e por que vem nesta posição da ordem.>
{{#narrow}}
{{#full}}

**Fecha com:** <ID da task `review` que fecha a fase e detalha os `draft` da seguinte>.
{{/full}}
{{/narrow}}
{{#wide}}

**Forma:** fundação → folhas → montagem → verificação.

- **Fundação** (`Role: contract`): <IDs> — contratos, testes de contrato em red, encaixes das peças.
- **Folhas** (`Role: leaf`): <IDs> — em paralelo, cada uma com um `Owns:` que não se sobrepõe ao das outras.
- **Montagem** (`Role: assembly`): <ID> — encaixa as peças e é dona do que não se divide.
- **Verificação** (`Role: verify`): <ID da task `review` que fecha a fase, roda os testes de integração, dá destino aos achados e detalha os `draft` da seguinte>.
{{/wide}}
