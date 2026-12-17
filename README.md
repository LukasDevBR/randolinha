<p align="center">
  <img src="assets/banner.png" alt="Randolinha" width="100%">
</p>

# Randolinha

Bot de Discord em português que cuida da entrada de membros, dos tickets e da moderação de um servidor. Comecei a fazer para o Proibido Randolas, e hoje ele funciona em qualquer servidor.

[Site](https://lukasdevbr.github.io/randolinha/) · [Adicionar ao Discord](https://discord.com/oauth2/authorize?client_id=1577047837361967255&permissions=1099932232918&scope=bot+applications.commands) · [Termos de Uso](docs/TERMOS.md) · [Privacidade](docs/PRIVACIDADE.md)

## Como usar

1. Adicione o bot pelo link acima.
2. Use `/setup`. Ele cria as categorias, os canais, os cargos e os painéis, e reaproveita os que já existirem.
3. Em Configurações do servidor > Cargos, arraste o cargo do Randolinha para cima de Membro e Equipe. Sem isso ele não consegue dar esses cargos.

## O que ele faz

**Entrada.** Quem chega preenche um formulário com nome, idade, interesse e como pretende contribuir. A equipe aprova ou recusa por botão. O aprovado recebe o cargo de membro e o apelido que informou; o recusado recebe o motivo no privado. Quem está abaixo da idade mínima (16 por padrão) é recusado na hora. Se um membro aprovado sair e voltar, o cargo volta junto.

**Tickets.** O membro abre um canal privado de ajuda, compras ou outros assuntos. O primeiro da equipe, da escada de cargos ou administrador que clicar em Reivindicar assume, e o canal fica visível só para os dois, para o cargo mais alto da escada e para os administradores. A conversa é salva no fechamento.

**Pontos da equipe.** Cada ticket reivindicado vale 10 pontos, com meta de 100 por semana (os dois valores são configuráveis). Toda segunda-feira, à meia-noite de Brasília, o ranking é publicado e zerado. A mesma dupla só pontua uma vez a cada 12 horas.

**Moderação.** `/upar` e `/rebaixar` movem a pessoa numa escada de até 6 cargos. `/adv` registra advertências, e a terceira é banimento. Ninguém consegue punir quem tem cargo igual ou maior que o seu.

**Anti-raid.** Um canal serve de armadilha: quem escreve nele é expulso, porque conta de raid manda mensagem em todos os canais. Com 3 expulsões em 1 minuto, a equipe é avisada.

**Níveis.** Conversar dá de 15 a 25 XP, no máximo uma vez por minuto. Ficar em call dá 10 XP por minuto, desde que haja mais alguém nela. Os níveis 5, 10, 20, 30 e 50 dão cargo.

**Calls.** Quem entra em "Criar call" escolhe o nome e o limite de pessoas e ganha uma call própria, apagada quando esvazia.

**Mídia.** Fotos, vídeos e links nos canais de mídia, memes e clipes recebem reações automáticas.

## Comandos

| Comando | Quem usa | O que faz |
|---|---|---|
| `/ajuda`, `/sobre` | Todos | Lista de comandos e informações do bot |
| `/perfil`, `/ranking-xp` | Todos | Nível, XP e tempo em call |
| `/pontos`, `/ranking-pontos` | Todos | Pontos da equipe na semana |
| `/adv`, `/tirar-adv`, `/advertencias` | Equipe | Dá, remove e consulta advertências |
| `/upar`, `/rebaixar` | Equipe | Sobe ou desce um cargo na escada |
| `/castigo` | Equipe | Silencia um membro por alguns minutos |
| `/fechar-ticket` | Equipe ou quem reivindicou | Encerra o ticket |
| `/limpar` | Gerenciar mensagens | Apaga até 100 mensagens do canal |
| `/setup` | Gerenciar servidor | Monta ou atualiza o servidor |
| `/configurar` | Gerenciar servidor | Canais, cargos, escada, regras, reações e textos |
| `/painel-formulario`, `/painel-tickets` | Gerenciar servidor | Publica o painel no canal atual |
| `/ajustar-pontos` | Administradores | Corrige os pontos de alguém |
| `/servidores` | Criador do bot | Lista os servidores em que ele está |

O `/setup` tem três modos:

- **Atualizar** (padrão): cria o que falta e remove canais que versões antigas do bot criaram.
- **Escolher canais**: cria só os que você marcar.
- **Apagar TODOS**: apaga os canais do servidor e monta do zero. Só o dono pode usar, e o bot pede confirmação.

## Segurança

- O bot não pede a permissão de Administrador.
- Ele se recusa a distribuir cargos que tenham poderes de moderação.
- Cada pessoa da equipe pode fazer até 8 ações de moderação a cada 5 minutos, para uma conta roubada não banir o servidor inteiro. Administradores não têm esse limite.
- Os dados de cada servidor ficam separados e são apagados quando o bot é removido. A exceção é o Proibido Randolas, o servidor de origem.

## Rodar a sua cópia

Precisa do [Node.js](https://nodejs.org) 18.17 ou mais novo e de um app criado no [portal do Discord](https://discord.com/developers/applications), com Server Members Intent e Message Content Intent ativados.

```bash
git clone https://github.com/LukasDevBR/randolinha.git
cd randolinha
npm install
cp .env.example .env
```

Coloque o token do bot em `DISCORD_TOKEN`, no arquivo `.env`, e ligue com `npm start`.

Há também um painel web com formulários, tickets e pontos do servidor principal. Para usá-lo, preencha `GUILD_ID`, `ADMIN_PASSWORD` e `SESSION_SECRET` e abra <http://localhost:8080>. Por padrão ele só aceita conexões do próprio computador.

![Painel web com dois formulários de entrada pendentes e os botões de aprovar e recusar](assets/painel-formularios.png)

![Painel web com o ranking de pontos da semana e a barra da meta](assets/painel-pontos.png)

Os nomes nas imagens são de exemplo.

Para deixar o bot ligado num servidor Linux com systemd, use `sudo bash deploy/instalar.sh`.

## Código

O bot é feito em JavaScript com discord.js 14, e o painel usa Express. Os dados ficam em `data/db.json`, sem banco externo. Cada função tem seu arquivo em `src/`: `forms.js`, `tickets.js`, `moderation.js`, `levels.js` e assim por diante. Os comandos e eventos estão em `bot.js`.

Criado por Lukas Rafael (@tio_rafas).
