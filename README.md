<p align="center">
  <img src="assets/banner.png" alt="Randolinha" width="100%">
</p>

<h1 align="center">Randolinha ⚡</h1>

<p align="center">
  <b>O bot brasileiro que organiza, protege e anima o seu servidor do Discord.</b><br>
  Boas-vindas, formulário de entrada, tickets, moderação, anti-raid e ranking da equipe: tudo em português e pronto com <b>um comando</b>.
</p>

<p align="center">
  <a href="https://discord.com/oauth2/authorize?client_id=1577047837361967255&permissions=1099932232918&scope=bot+applications.commands">
    <img src="https://img.shields.io/badge/Adicionar%20ao%20Discord-5865F2?style=for-the-badge&logo=discord&logoColor=white" alt="Adicionar ao Discord">
  </a>
  &nbsp;
  <a href="https://claude.ai/artifact/CKpgZfRze6e8Uxzr5vpTxF#termos">
    <img src="https://img.shields.io/badge/Termos%20de%20Uso-22d3ee?style=for-the-badge" alt="Termos de Uso">
  </a>
  &nbsp;
  <a href="https://claude.ai/artifact/CKpgZfRze6e8Uxzr5vpTxF#privacidade">
    <img src="https://img.shields.io/badge/Privacidade-a855f7?style=for-the-badge" alt="Política de Privacidade">
  </a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/discord.js-v14-5865F2?logo=discord&logoColor=white" alt="discord.js v14">
  <img src="https://img.shields.io/badge/Node.js-18%2B-339933?logo=nodedotjs&logoColor=white" alt="Node.js 18+">
  <img src="https://img.shields.io/badge/feito%20no-Brasil-009c3b" alt="Feito no Brasil">
</p>

---

## 🚀 Comece em 30 segundos

1. **[Clique aqui para adicionar o Randolinha](https://discord.com/oauth2/authorize?client_id=1577047837361967255&permissions=1099932232918&scope=bot+applications.commands)** ao seu servidor.
2. Digite **`/setup`**.
3. Pronto. O Randolinha monta o servidor inteiro sozinho: categorias, canais, cargos, painéis e textos. Se você já tiver canais, ele reaproveita e não duplica nada.

> 💡 Depois do setup, arraste o cargo do Randolinha para cima dos cargos **Membro** e **Equipe** (Configurações do servidor → Cargos). O próprio bot te lembra disso.

---

## ✨ O que ele faz

### 📥 Recepção que filtra quem entra
- **Boas-vindas** e **volte sempre** automáticos, com textos que você personaliza.
- **Formulário de entrada**: nome, idade, interesse e como a pessoa vai contribuir.
- A equipe **aprova ou recusa com um clique**. Quem é aprovado ganha o cargo e o apelido escolhido, e quem é recusado recebe o motivo por mensagem privada.
- **Idade mínima** configurável: quem não atinge é recusado na hora.
- Saiu e voltou? Quem já foi aprovado **recebe o cargo de volta sozinho**.

### 🎫 Tickets com disputa de atendimento
- Tickets privados de **Ajuda**, **Compras** e **Outros**.
- Botão **Reivindicar ticket**: o primeiro da equipe a clicar fica com o atendimento, e o canal passa a ser só dele e de quem abriu.
- A conversa fica salva quando o ticket é fechado.

### ⭐ Ranking semanal da equipe
- Cada ticket atendido vale **pontos** (padrão: +10).
- **Meta semanal** com barra de progresso (padrão: 100 pontos), e os pontos continuam contando depois da meta.
- Zera toda segunda-feira e publica o **ranking final** da semana.
- Proteção contra "farm": a mesma dupla só pontua uma vez a cada 12 horas.

### 🛡️ Moderação com hierarquia de verdade
- **`/upar`** e **`/rebaixar`** numa escada de cargos que você define (até 6 níveis).
- **`/adv`**: advertências com cargo visível (1.adv, 2.adv), e na **3ª o membro é banido** automaticamente.
- **`/castigo`** e **`/limpar`**, com tudo registrado em canais de log.
- Ninguém mexe em quem está acima ou no mesmo nível que ele.

### 🚨 Anti-raid automático
- Um **canal-armadilha**: contas de raid saem mandando mensagem em todo canal e são **expulsas na hora**.
- Detecta ataque em massa (3+ expulsões em 1 minuto) e **avisa a equipe**.
- A equipe nunca é expulsa por engano.

### 📸 Mídia e voz prontas
- Canais **#mídia**, **#memes** e **#clipes** com **reações automáticas** 🔥😂.
- **➕ Criar call**: quem entra escolhe o **nome** e **quantas pessoas** podem entrar (ou cria rápido) e ganha uma call só sua, que some quando esvazia.
- Call **⚡ Trabalhando**: o Randolinha fica nela 24/7 (mudo e surdo, não ouve ninguém).
- Um **#comandos🤖** no Chat Geral para a galera usar os comandos, e um **#comandos-staff** que só a equipe e o dono veem.

---

## 🧭 Comandos

| Comando | Quem usa | O que faz |
|---|---|---|
| `/servidores` | Só o criador do bot | Lista os servidores em que o Randolinha está (aparece só no servidor de origem) |
| `/setup` | Gerenciar servidor | Monta e **atualiza** o servidor (cria o que falta e tira o que saiu). Com `modo: Apagar TODOS` (só o dono) apaga os canais e monta do zero |
| `/configurar` | Gerenciar servidor | `ver`, `canais`, `cargos`, `niveis`, `regras`, `reacoes`, `texto` |
| `/painel-formulario` · `/painel-tickets` | Gerenciar servidor | Publica os painéis no canal atual |
| `/upar` · `/rebaixar` | Equipe | Sobe ou desce um nível na escada de cargos |
| `/adv` · `/tirar-adv` · `/advertencias` | Equipe | Advertências (a 3ª bane) |
| `/castigo` | Equipe | Silencia um membro por um tempo |
| `/limpar` | Gerenciar mensagens | Apaga mensagens em massa |
| `/fechar-ticket` | Equipe ou quem reivindicou | Encerra o ticket |
| `/pontos` · `/ranking-pontos` | Todos | Pontos e ranking da semana |
| `/perfil` · `/ranking-xp` | Todos | Nível, XP e tempo em call. Conversar e ficar em call dá XP; níveis 5, 10, 20, 30 e 50 ganham cargo |
| `/ajustar-pontos` | Administradores | Corrige pontos |
| `/ajuda` · `/sobre` | Todos | Ajuda, sobre o bot e link de convite |

---

## 🔒 Segurança e privacidade

- Pede **só as permissões que usa**, nunca Administrador.
- **Nunca distribui cargos com poderes** de moderação ou administração, mesmo se alguém configurar errado.
- **Limite de ações** da equipe: uma conta roubada não consegue banir o servidor inteiro.
- Não marca @everyone nem @here a partir de texto digitado por membros.
- Cada servidor só enxerga **os próprios dados**.
- **Dados antigos são apagados sozinhos**, e tudo de um servidor é apagado quando o bot sai dele.
- Leia os [Termos de Uso](https://claude.ai/artifact/CKpgZfRze6e8Uxzr5vpTxF#termos) e a [Política de Privacidade](https://claude.ai/artifact/CKpgZfRze6e8Uxzr5vpTxF#privacidade).

---

## 🛠️ Hospede você mesmo

Prefere rodar a sua própria cópia? Precisa do [Node.js](https://nodejs.org) 18 ou mais novo.

1. Crie um app em <https://discord.com/developers/applications>. Na aba **Bot**, copie o token e ative **Server Members Intent** e **Message Content Intent**.
2. Baixe o projeto e instale as dependências:
   ```bash
   git clone <link-deste-repositório>
   cd randolinha
   npm install
   ```
3. Copie `.env.example` para `.env` e preencha pelo menos o `DISCORD_TOKEN`.
4. Ligue o bot:
   ```bash
   npm start
   ```
5. Convide o seu bot para o servidor e use `/setup`.

**Painel web (opcional):** preenchendo `GUILD_ID`, `ADMIN_PASSWORD` e `SESSION_SECRET` no `.env`, um painel escuro no estilo do Discord abre em <http://localhost:8080> com formulários, tickets, pontos e configurações do seu servidor principal. Por segurança ele só aceita conexões do próprio computador.

**Servidor Linux (24h):** a pasta [`deploy/`](deploy/) tem um script de instalação e um serviço do `systemd`:
```bash
sudo bash deploy/instalar.sh
```

### Estrutura

```
src/
├── index.js       inicia o bot e o painel
├── bot.js         comandos, eventos e botões
├── setup.js       /setup: monta o servidor
├── forms.js       formulário de entrada
├── tickets.js     tickets e reivindicação
├── moderation.js  upar, rebaixar, advertências e banimentos
├── points.js      pontos e ranking semanal
├── antiraid.js    canal-armadilha anti-raid
├── autoreact.js   reações automáticas
├── panel.js       painel web
├── config.js      textos padrão e configurações
└── db.js          dados em data/db.json
```

---

<p align="center">
  Feito com ⚡ por <b>@tio_rafas</b> · Nascido no servidor <b>Proibido Randolas</b><br>
  <a href="https://discord.com/oauth2/authorize?client_id=1577047837361967255&permissions=1099932232918&scope=bot+applications.commands">Adicione o Randolinha ao seu servidor</a>
</p>
