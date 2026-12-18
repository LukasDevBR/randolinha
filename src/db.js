// Armazenamento simples em arquivo JSON (data/db.json). Sem dependências nativas.
// Cada servidor tem sua própria configuração em data.guilds[guildId]; todo registro (formulário, ticket,
// advertência, ponto) guarda o guildId do servidor a que pertence.
const fs = require('node:fs');
const path = require('node:path');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const FILE = path.join(DATA_DIR, 'db.json');

const empty = () => ({
  guilds: {},
  forms: [],
  tickets: [],
  warnings: [],
  points: [],
  counters: { form: 0, ticket: 0, warning: 0, point: 0 },
});

let data = empty();
if (fs.existsSync(FILE)) {
  try {
    data = { ...empty(), ...JSON.parse(fs.readFileSync(FILE, 'utf8')) };
  } catch (err) {
    const backup = `${FILE}.corrompido-${Date.now()}`;
    fs.copyFileSync(FILE, backup);
    console.error(`[db] Não consegui ler ${FILE}; cópia salva em ${backup}. Começando do zero.`, err);
  }
}

function save() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  // No Windows, antivírus/backup às vezes seguram o arquivo por um instante: tenta de novo antes de desistir.
  for (let attempt = 1; ; attempt++) {
    try {
      fs.renameSync(tmp, FILE);
      return;
    } catch (err) {
      if (attempt >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) {
        console.error('[db] Não consegui salvar os dados:', err.message);
        return; // os dados continuam na memória e serão salvos na próxima alteração
      }
      const until = Date.now() + 50 * attempt;
      while (Date.now() < until) { /* espera curta */ }
    }
  }
}

// Migração: versão antiga (um servidor só) → dados por servidor. O servidor antigo é o GUILD_ID do .env.
(function migrate() {
  const home = process.env.GUILD_ID;
  const hasOldFormat = (data.config && Object.keys(data.config).length) || ['forms', 'tickets', 'warnings', 'points'].some((k) => (data[k] || []).some((r) => !r.guildId));
  // Sem saber qual é o servidor de origem não dá para converter: não mexe em nada (nunca descarta dados).
  if (hasOldFormat && !home) {
    console.warn('[db] Dados no formato antigo, mas GUILD_ID não está definido. Conversão adiada.');
    return;
  }
  let changed = false;
  if (data.config && Object.keys(data.config).length && home) {
    const g = (data.guilds[home] ||= { config: {}, pointsState: {} });
    g.config = { ...data.config, ...g.config };
    if (data.pointsState) g.pointsState = { ...data.pointsState, ...(g.pointsState || {}) };
    changed = true;
  }
  if ('config' in data) { delete data.config; changed = true; }
  if ('pointsState' in data) { delete data.pointsState; changed = true; }
  for (const key of ['forms', 'tickets', 'warnings', 'points']) {
    data[key] ||= [];
    for (const row of data[key]) {
      if (!row.guildId && home) { row.guildId = home; changed = true; }
    }
  }
  if (changed) {
    save();
    console.log('[db] Dados convertidos para o formato com vários servidores.');
  }
})();

function nextId(kind) {
  data.counters[kind] = (data.counters[kind] || 0) + 1;
  return data.counters[kind];
}

/** Dados de um servidor (cria se não existir). */
function guild(guildId) {
  const g = (data.guilds[guildId] ||= { config: {}, pointsState: {} });
  g.config ||= {};
  g.pointsState ||= {};
  return g;
}

/** Apaga tudo de um servidor (quando o Synux é removido dele). */
function purgeGuild(guildId) {
  delete data.guilds[guildId];
  for (const key of ['forms', 'tickets', 'warnings', 'points', 'orders']) data[key] = (data[key] || []).filter((r) => r.guildId !== guildId);
  save();
}

/**
 * Limpeza automática de dados antigos:
 * - conversas (transcrições) de tickets fechados há mais de 30 dias são apagadas; o registro do ticket some após 180 dias;
 * - formulários RECUSADOS somem após 90 dias (dados pessoais). Os aprovados ficam: servem para devolver o cargo na volta;
 * - pontos com mais de 26 semanas são apagados.
 */
function prune() {
  const now = Date.now();
  const older = (iso, days) => iso && now - new Date(iso).getTime() > days * 24 * 60 * 60 * 1000;
  let changed = 0;
  for (const t of data.tickets) {
    if (t.status !== 'aberto' && t.transcript && older(t.closedAt, 30)) { delete t.transcript; changed++; }
  }
  const before = data.tickets.length + data.forms.length + data.points.length;
  data.tickets = data.tickets.filter((t) => t.status === 'aberto' || !older(t.closedAt, 180));
  data.forms = data.forms.filter((f) => f.status !== 'recusado' || !older(f.reviewedAt || f.createdAt, 90));
  data.points = data.points.filter((p) => !older(p.at, 26 * 7));
  // compras: o item entregue some após 30 dias e o registro após 180 (pendentes nunca)
  for (const o of data.orders || []) if (o.item && o.status !== 'pendente' && older(o.criadoEm, 30)) { delete o.item; changed++; }
  const ordersBefore = (data.orders || []).length;
  data.orders = (data.orders || []).filter((o) => o.status === 'pendente' || !older(o.criadoEm, 180));
  changed += ordersBefore - data.orders.length;
  changed += before - (data.tickets.length + data.forms.length + data.points.length);
  if (changed) { save(); console.log(`[db] Limpeza: ${changed} registro(s) antigo(s) apagado(s).`); }
}

module.exports = {
  get data() { return data; },
  prune,
  save,
  nextId,
  guild,
  purgeGuild,
};
