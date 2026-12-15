# Phase <N> — <title>

<What this phase delivers, in one or two sentences, and why it sits at this point in the order.>
{{#narrow}}
{{#full}}

**Closes with:** <ID of the `review` task that closes the phase and details the `draft` tasks of the next one>.
{{/full}}
{{/narrow}}
{{#wide}}

**Shape:** foundation → leaves → assembly → verification.

- **Foundation** (`Role: contract`): <IDs> — contracts, contract tests in red, slots for the pieces.
- **Leaves** (`Role: leaf`): <IDs> — in parallel, each with an `Owns:` that does not overlap the others'.
- **Assembly** (`Role: assembly`): <ID> — fits the pieces together and owns what cannot be split.
- **Verification** (`Role: verify`): <ID of the `review` task that closes the phase, runs the integration tests, gives the findings a destination and details the `draft` tasks of the next one>.
{{/wide}}
