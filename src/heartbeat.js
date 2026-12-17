// Sinal de vida para o site: enquanto o bot está ligado, atualiza um Gist público a cada 2 minutos.
// O site lê a hora do último sinal; sinal velho = bot offline. Precisa de GIST_TOKEN (só permissão de Gists) e GIST_ID no .env.
const FILE = 'randolinha-status.json';
const EVERY = 2 * 60 * 1000;

async function send(body) {
  const res = await fetch(`https://api.github.com/gists/${process.env.GIST_ID}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${process.env.GIST_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'randolinha-bot',
    },
    body: JSON.stringify({ files: { [FILE]: { content: JSON.stringify(body, null, 2) } } }),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`GitHub respondeu ${res.status}`);
}

function start(client) {
  if (!process.env.GIST_TOKEN || !process.env.GIST_ID) return;
  const beat = () => {
    if (!client.isReady()) return; // caiu do Discord: deixa o sinal envelhecer
    send({ online: true, servidores: client.guilds.cache.size, atualizado: new Date().toISOString() })
      .catch((e) => console.warn('[status] sinal de vida:', e.message));
  };
  beat();
  setInterval(beat, EVERY).unref();

  // Desligado de propósito (systemctl stop/restart): avisa na hora, sem esperar o sinal envelhecer.
  for (const sig of ['SIGTERM', 'SIGINT']) {
    process.once(sig, () => {
      const bye = send({ online: false, atualizado: new Date().toISOString() }).catch(() => {});
      Promise.race([bye, new Promise((r) => setTimeout(r, 3000))]).then(() => process.exit(0));
    });
  }
  console.log('[status] Sinal de vida para o site ligado.');
}

module.exports = { start };
