require('dotenv').config();

// GUILD_ID = servidor de origem (painel web). O Randolinha funciona em qualquer servidor.
for (const key of ['DISCORD_TOKEN']) {
  if (!process.env[key]) {
    console.error(`[randolinha] Falta ${key} no arquivo .env (veja o .env.example).`);
    process.exit(1);
  }
}

const { client } = require('./bot');
const { startPanel } = require('./panel');

process.on('unhandledRejection', (err) => console.error('[randolinha] Erro não tratado:', err));

startPanel(client);
client.login(process.env.DISCORD_TOKEN).catch((err) => {
  console.error('[randolinha] Não consegui entrar no Discord:', err.message);
  if (/disallowed intents/i.test(err.message)) {
    console.error('Ative "Server Members Intent" e "Message Content Intent" no Developer Portal > Bot.');
  }
  process.exit(1);
});
