[English](README.md) | **Português**

# Plan Relay

[![CI](https://github.com/saboyafelipe/plan-relay/actions/workflows/ci.yml/badge.svg)](https://github.com/saboyafelipe/plan-relay/actions/workflows/ci.yml) [![Versão no Visual Studio Marketplace](https://img.shields.io/visual-studio-marketplace/v/saboyafelipe.plan-relay)](https://marketplace.visualstudio.com/items?itemName=saboyafelipe.plan-relay) [![Licença: MIT](https://img.shields.io/github/license/saboyafelipe/plan-relay)](https://github.com/saboyafelipe/plan-relay/blob/main/LICENSE)

Um painel do VS Code para os planos de trabalho que agentes de código executam task a task. A extensão mostra os planos do workspace, o progresso de cada fase, o que está em andamento e o que está livre, e abre o Claude Code com o prompt de cada ação: executar ou retomar uma task, conduzir o plano no piloto automático, mapear um documento em tasks.

![Painel do Plan Relay no VS Code, com um plano de exemplo](https://raw.githubusercontent.com/saboyafelipe/plan-relay/main/docs/panel.pt-BR.png)

## Pré-requisitos

- **VS Code 1.146 ou mais recente.**
- **Claude Code** com o plugin `plan-relay`. O painel oferece instalar o plugin quando ele falta (comando «Plan Relay: Instalar o plugin»).
- **`jq`** no PATH. O rodapé do painel avisa quando falta.
- **No Windows,** Git Bash ou WSL: os scripts dos planos são `sh`.

## Primeiro uso

1. Abra uma pasta de projeto e confie nela quando o VS Code perguntar (em modo restrito o painel não aparece). A extensão ativa quando o workspace tem uma pasta `agent_plans/` (com planos ou ideias), mesmo que ela esteja no `.gitignore`, ou pelo comando «Plan Relay: Mostrar painel».
2. Sem plano ainda: clique com o botão direito num documento `.md` no Explorer e escolha «Criar tasks deste plano». O Claude Code abre com `/plan-relay-pt-br:map <documento>.md`; a skill desenha as tasks e espera a sua aprovação.
3. No painel (ícone «Plan Relay» da barra lateral secundária), clique em «Executar» numa task livre, ou em «Conduzir» para o piloto automático.

## As quatro abas

- **Agora, Planos e Ideias** listam só os planos ativos e as ideias. Um plano com todas as tasks `done`, `cancelled` ou `abandoned` sai de Agora e de Planos.
- **Histórico** lista no topo os planos concluídos, em «Concluídos, por arquivar», cada um com o botão «Arquivar», que abre o Claude Code com a skill `archive`, e abaixo os planos arquivados, do mais recente para o mais antigo. O cartão de um plano arquivado mostra a duração, as tasks, as fases no tempo, os tokens e o link do PR, e um clique abre a tela do resumo. A pasta arquivada é `agent_plans/_archive/<plano>/`, com um `SUMMARY.md`.
- O detalhe de uma task também mostra o objetivo, os tokens e a linha do tempo, e o painel desenha o grafo de dependências de um plano com o caminho crítico.

## Configurações

| Configuração | O que faz |
|---|---|
| `planRelay.refreshIntervalMinutes` | Minutos entre atualizações automáticas do painel. `0` desliga. Padrão: `5`. |
| `planRelay.claudePath` | Caminho do binário do Claude Code. Vazio usa o da extensão oficial ou o do PATH. |
| `planRelay.marketplace` | De onde instalar o plugin: a pasta de um clone, um `owner/repo` do GitHub ou uma URL git. Vazio escolhe sozinho. |
| `planRelay.notifications.*` | Avisos do VS Code, com o painel aberto ou fechado: task que começou (`taskStarted`) ou terminou (`taskCompleted`), corrida aberta (`runOpened`, desligado por padrão) ou encerrada (`runClosed`), que somem depois de `durationSeconds` (padrão `6`); e os que ficam até você fechar, com botão: o bastão passado pela condução (`handoff`) e a task esperando você (`taskWaitingOnOwner`). Também somem sozinhos: task cancelada (`taskCancelled`, com a que a substitui) e desistência (`taskAbandoned`, um aviso por desistência, com quantas tasks caíram junto). Cada um liga e desliga só o seu. Com a janela do VS Code em segundo plano ou minimizada, cada aviso vem como notificação do sistema, sem botões (veja abaixo). `sound`: `off` (padrão), `attention` (só os que pedem você) ou `all`. `soundMacOS`, `soundLinux` e `soundWindows` escolhem qual som toca, numa lista fixa por sistema (padrões `Glass`, `complete` e `Asterisk`, os sons de antes); só vale a do seu sistema. |

### Notificações do sistema

Quando a janela do VS Code não está em foco (em segundo plano, atrás de outra janela ou minimizada), os avisos saem como notificações do sistema operacional, no lugar das do VS Code: um evento, um aviso, e nada se repete quando você volta. O VS Code não dá às extensões como distinguir a janela minimizada da que está atrás de outra, então um aviso pode vir do sistema com você olhando a tela. Essas notificações só informam: não têm botão, e clicar numa delas não traz o VS Code para a frente.

- **macOS:** pelo `osascript`, então a notificação vem do Editor de Scripts. Na primeira vez, o macOS pergunta se o Editor de Scripts pode enviar notificações. Se você disse não, ligue de novo em Ajustes do Sistema › Notificações › Editor de Scripts.
- **Linux:** pelo `notify-send` (pacote `libnotify-bin` ou `libnotify`).
- **Windows:** como toast do Windows PowerShell, que não precisa de módulo.

Quando a ferramenta falta ou falha, o aviso vai só para o canal de saída "Plan Relay".

## Limites

- O painel só abre em workspaces confiáveis: ele roda o binário do Claude Code a partir das pastas do workspace.
- Hoje o agente é o Claude Code. O formato dos planos é aberto e qualquer agente que leia Markdown e rode um comando consegue seguir um plano, mas os botões do painel abrem o Claude Code.
- A extensão não executa nada sozinha: ela abre o agente com o prompt, e você envia.

## Mais

O plugin, o formato dos planos e a documentação estão no repositório: [github.com/saboyafelipe/plan-relay](https://github.com/saboyafelipe/plan-relay). Problemas e sugestões: [issues](https://github.com/saboyafelipe/plan-relay/issues).

Licença MIT.

O Plan Relay é um projeto independente, sem afiliação nem aval da Anthropic ou da Microsoft. Claude Code e Visual Studio Code são marcas dos seus respectivos donos.
