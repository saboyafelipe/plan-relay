# Comandos (Antigravity)

As skills do plan-relay (`map`, `plan`, `run`, `check`, `handoff`, `idea`, `refine`, `archive`) e os trabalhadores do `run` leem este arquivo antes do primeiro comando de shell. Vale para todo comando que elas mandam rodar.

Cada chamada `run_command` é um comando só, com os argumentos por extenso: `sh agent_plans/site-de-receitas/status.sh --json`, `ls agent_plans`, `git check-ignore -q agent_plans`. Ler um arquivo é `read_file`, não `cat`; editar é `edit_file` ou `write_file`. Nada que junte ou calcule passos: sem `$VAR`, `$(…)`, crases, `;`, `&&`, `||`, `for`, pipes, `2>&1` nem outro redirecionamento.

Por quê: no Antigravity, o sistema de permissões aprova comandos por prefixo de binário e subcomando (`sh agent_plans/...`). Um comando composto, com variáveis ou `$(…)`, desabilita o casamento por prefixo e exige aprovação exata toda vez — no piloto automático ou num trabalhador em background, ninguém está ali para aprovar.

- **`<plugin>`** é o caminho absoluto da linha que começa por `plan-relay plugin root:` no contexto da sessão (injetada pelo hook `SessionStart`). Escreve-se por extenso em cada comando, nunca numa variável. Não procurar o plugin pelo disco nem chutar um caminho.
- **A raiz do projeto** se obtém com `git rev-parse --show-toplevel`, sozinho numa chamada, e a saída se usa depois como texto; fora de um repositório git, é o próprio diretório da sessão. Os caminhos que as skills dão são relativos a ela. Nunca `cd` antes de um comando.
- **Comandos independentes** vão em chamadas paralelas na mesma resposta, não numa linha só. A saída se lê inteira, sem `| head` nem `| grep`; para ler menos, limita-se com as opções do próprio comando (`grep -l`, `-c` ou `-m`, `sed -n` numa faixa curta, `read_file` com `StartLine` e `EndLine`).
- **Lógica que precisa de variável, laço ou pipe** vai para um script, que se roda com `sh <caminho>`.
- **Arquivos** se escrevem com `write_file` / `edit_file`, ou pelo script que o passo manda rodar; nunca por redirecionamento.
- **Comando recusado sem ninguém para aprovar** (o piloto depois do pré-voo, um trabalhador dele): quando a ferramenta recusa por permissão ou sandbox, quem recusou foi o **sistema de permissões**, não o dono. Escrever «recusado pelo sistema de permissões», com o comando, nunca «você recusou» nem «o dono recusou». Não repetir o mesmo comando esperando outro resultado: registrar no diário/relatório para o dono ajustar a política de execução ou a lista de comandos permitidos no Antigravity.
