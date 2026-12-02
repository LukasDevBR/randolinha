// Sistema de pontos (por servidor): +N por ticket reivindicado, meta semanal, zera toda segunda-feira 00:00 (Brasília).
// Os pontos continuam contando depois da meta.
const { EmbedBuilder } = require('discord.js');
const db = require('./db');
const { getConfig } = require('./config');

const BRT_OFFSET_MS = -3 * 60 * 60 * 1000; // Brasília (sem horário de verão)

/** Identificador da semana: data (AAAA-MM-DD) da segunda-feira, no horário de Brasília. */
function weekKey(date = new Date()) {
  const local = new Date(date.getTime() + BRT_OFFSET_MS);
  const sinceMonday = (local.getUTCDay() + 6) % 7;
  local.setUTCDate(local.getUTCDate() - sinceMonday);
  return local.toISOString().slice(0, 10);
}

function weekLabel(key) {
  const [y, m, d] = key.split('-').map(Number);
  const start = new Date(Date.UTC(y, m - 1, d));
  const end = new Date(Date.UTC(y, m - 1, d + 6));
  const f = (x) => `${String(x.getUTCDate()).padStart(2, '0')}/${String(x.getUTCMonth() + 1).padStart(2, '0')}`;
  return `${f(start)} a ${f(end)}`;
}

function addPoints({ guildId, userId, username, amount, reason, ticketId = null, by = null }) {
  const entry = { id: db.nextId('point'), guildId, userId, username, amount, reason, ticketId, by, at: new Date().toISOString(), week: weekKey() };
  db.data.points.push(entry);
  db.save();
  return entry;
}

function weekTotals(guildId, week = weekKey()) {
  const totals = new Map();
  for (const p of db.data.points) {
    if (p.guildId !== guildId || p.week !== week) continue;
    const t = totals.get(p.userId) || { userId: p.userId, username: p.username, total: 0, tickets: 0 };
    t.total += p.amount;
    if (p.ticketId) t.tickets += 1;
    t.username = p.username;
    totals.set(p.userId, t);
  }
  return [...totals.values()].sort((a, b) => b.total - a.total);
}

function userWeekTotal(guildId, userId, week = weekKey()) {
  return db.data.points.filter((p) => p.guildId === guildId && p.userId === userId && p.week === week).reduce((s, p) => s + p.amount, 0);
}

function progressBar(value, goal, size = 10) {
  const filled = Math.max(0, Math.min(size, Math.floor((value / goal) * size)));
  return '🟩'.repeat(filled) + '⬛'.repeat(size - filled);
}

function userEmbed(guildId, user) {
  const { weeklyGoal } = getConfig(guildId);
  const total = userWeekTotal(guildId, user.id);
  const week = weekKey();
  const recent = db.data.points.filter((p) => p.guildId === guildId && p.userId === user.id && p.week === week).slice(-8).reverse();
  const embed = new EmbedBuilder()
    .setColor(total >= weeklyGoal ? 0x23a55a : 0x5865f2)
    .setTitle(`⭐ Pontos de ${user.username}`)
    .setDescription(`Semana ${weekLabel(week)}\n**${total}/${weeklyGoal} pontos** ${total >= weeklyGoal ? '— 🎯 meta batida!' : ''}\n${progressBar(total, weeklyGoal)}`)
    .setThumbnail(user.displayAvatarURL({ size: 128 }));
  if (recent.length) {
    embed.addFields({ name: 'Últimos pontos', value: recent.map((p) => `${p.amount > 0 ? '+' : ''}${p.amount} • ${p.reason}`).join('\n').slice(0, 1024) });
  }
  return embed;
}

function rankingEmbed(guild, week = weekKey(), title) {
  const { weeklyGoal } = getConfig(guild.id);
  const list = weekTotals(guild.id, week);
  const medals = ['🥇', '🥈', '🥉'];
  const lines = list.slice(0, 25).map((t, i) =>
    `${medals[i] || `**${i + 1}.**`} <@${t.userId}> — **${t.total}** pts (${t.tickets} ticket${t.tickets === 1 ? '' : 's'}) ${t.total >= weeklyGoal ? '🎯' : ''}`);
  const hit = list.filter((t) => t.total >= weeklyGoal).length;
  return new EmbedBuilder()
    .setColor(0xf0b232)
    .setTitle(title || `🏆 Ranking de pontos — semana ${weekLabel(week)}`)
    .setDescription(lines.join('\n') || 'Ninguém pontuou ainda nesta semana.')
    .setFooter({ text: `Meta semanal: ${weeklyGoal} pts • ${hit} bateram a meta • ${guild.name}`.slice(0, 2048) });
}

/** Verifica a cada minuto se a semana virou; se virou, publica o resultado em cada servidor. */
function startWeeklyReset(client) {
  const checkGuild = async (guild) => {
    const state = db.guild(guild.id).pointsState;
    const now = weekKey();
    if (!state.currentWeek) { state.currentWeek = now; db.save(); return; }
    if (state.currentWeek === now) return;
    const finished = state.currentWeek;
    state.currentWeek = now;
    db.save();

    const cfg = getConfig(guild.id);
    if (!cfg.pointsChannelId || !weekTotals(guild.id, finished).length) return;
    const channel = await guild.channels.fetch(cfg.pointsChannelId).catch(() => null);
    if (!channel?.isTextBased()) return;
    await channel.send({ embeds: [rankingEmbed(guild, finished, `🏁 Resultado final — semana ${weekLabel(finished)}`)] }).catch(() => {});
    await channel.send(`🔄 **Nova semana começou!** Os pontos foram zerados. Meta: **${cfg.weeklyGoal} pontos**. Bora! 💪`).catch(() => {});
  };
  const check = async () => {
    for (const guild of client.guilds.cache.values()) await checkGuild(guild).catch((e) => console.error(`[pontos] Erro na virada da semana (${guild.id}):`, e.message));
  };
  check();
  setInterval(check, 60 * 1000);
}

module.exports = { weekKey, weekLabel, addPoints, weekTotals, userWeekTotal, userEmbed, rankingEmbed, progressBar, startWeeklyReset };
