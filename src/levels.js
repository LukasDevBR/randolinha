// Níveis por XP: ganha conversando (no máximo 1x por minuto) e ficando em call com mais gente.
// Ao subir de nível avisa no chat e, nos níveis marcados, dá o cargo "⭐ Nível N" (fica só o mais alto).
const { EmbedBuilder } = require('discord.js');
const db = require('./db');
const { getConfig } = require('./config');
const { isPrivilegedRole } = require('./moderation');

const LEVEL_ROLES = [5, 10, 20, 30, 50];
const MSG_COOLDOWN = 60 * 1000;
const VOICE_XP = 10; // por minuto em call

/** Nível 1 = 100 XP, nível 2 = 400, nível 5 = 2.500, nível 10 = 10.000. */
const levelOf = (xp) => Math.floor(Math.sqrt(xp / 100));
const xpFor = (level) => level * level * 100;

const users = (guildId) => (db.guild(guildId).xp ||= {});
const lastMsg = new Map();

/** Dá XP e cuida da subida de nível. Não salva: quem chama salva uma vez só. */
async function addXp(member, amount, channel) {
  const u = (users(member.guild.id)[member.id] ||= { xp: 0, voiceMin: 0 });
  const before = levelOf(u.xp);
  u.xp += amount;
  const level = levelOf(u.xp);
  if (level > before) await levelUp(member, level, channel).catch((e) => console.warn(`[xp] ${member.guild.name}: ${e.message}`));
  return u;
}

async function levelUp(member, level, channel) {
  const cfg = getConfig(member.guild.id);
  // Cargo do nível mais alto alcançado; tira os de nível mais baixo.
  const reached = LEVEL_ROLES.filter((l) => l <= level).at(-1);
  const roleId = reached && cfg.levelRoleIds[reached];
  const role = roleId && member.guild.roles.cache.get(roleId);
  let gotRole = false;
  // Segurança: nunca dá um cargo de nível que alguém tenha editado para ter poderes.
  if (role?.editable && !isPrivilegedRole(role) && !member.roles.cache.has(role.id)) {
    const lower = Object.values(cfg.levelRoleIds).filter((id) => id !== role.id && member.roles.cache.has(id));
    await member.roles.remove(lower, 'Nível por XP').catch(() => {});
    gotRole = await member.roles.add(role, `Chegou ao nível ${level}`).then(() => true).catch(() => false);
  }
  // Canal de níveis do /setup; servidores sem ele continuam com o aviso onde a pessoa estava (ou no #geral).
  const target = member.guild.channels.cache.get(cfg.levelUpChannelId) || channel || member.guild.channels.cache.get(cfg.generalChannelId);
  if (!target?.permissionsFor(member.guild.members.me)?.has(['ViewChannel', 'SendMessages'])) return;
  await target.send({
    content: `🎉 ${member} subiu para o **nível ${level}**!${gotRole ? ` Ganhou o cargo **${role.name}** ⚡` : ''}`,
    allowedMentions: { users: [member.id] },
  }).catch(() => {});
}

async function onMessage(message) {
  if (!message.guild || message.author.bot || message.system || !message.member) return;
  if (message.channelId === getConfig(message.guild.id).raidTrapChannelId) return;
  const key = `${message.guild.id}:${message.author.id}`;
  if (Date.now() - (lastMsg.get(key) || 0) < MSG_COOLDOWN) return;
  if (lastMsg.size > 20000) lastMsg.clear(); // não deixa o mapa crescer para sempre
  lastMsg.set(key, Date.now());
  await addXp(message.member, 15 + Math.floor(Math.random() * 11), message.channel);
  db.save(); // shortcut: grava o arquivo inteiro a cada XP (no máx. 1x/min por pessoa); trocar por gravação agrupada se o bot crescer muito
}

/** A cada minuto: XP para quem está em call com pelo menos mais uma pessoa e não está surdo. */
async function voiceTick(client) {
  let changed = false;
  for (const guild of client.guilds.cache.values()) {
    const skip = new Set([guild.afkChannelId, getConfig(guild.id).botVoiceChannelId]);
    for (const vs of guild.voiceStates.cache.values()) {
      if (!vs.channel || skip.has(vs.channelId) || !vs.member || vs.member.user.bot) continue;
      // O tempo em call sempre conta; o XP só com mais alguém na call e sem estar surdo (para ninguém farmar sozinho).
      const company = !vs.deaf && vs.channel.members.filter((m) => !m.user.bot).size >= 2;
      const u = company ? await addXp(vs.member, VOICE_XP, null) : (users(guild.id)[vs.member.id] ||= { xp: 0, voiceMin: 0 });
      u.voiceMin = (u.voiceMin || 0) + 1;
      changed = true;
    }
  }
  if (changed) db.save();
}

function start(client) {
  setInterval(() => voiceTick(client).catch((e) => console.warn('[xp] voz:', e.message)), 60 * 1000).unref();
}

const ranked = (guildId) => Object.entries(users(guildId)).sort((a, b) => b[1].xp - a[1].xp);

function profileEmbed(guild, user) {
  const u = users(guild.id)[user.id] || { xp: 0, voiceMin: 0 };
  const level = levelOf(u.xp);
  const from = xpFor(level);
  const to = xpFor(level + 1);
  const filled = Math.floor(((u.xp - from) / (to - from)) * 10);
  const pos = ranked(guild.id).findIndex(([id]) => id === user.id) + 1;
  const minutes = u.voiceMin || 0;
  return new EmbedBuilder().setColor(0x22d3ee).setTitle(`⚡ Perfil de ${user.displayName || user.username}`)
    .setThumbnail(user.displayAvatarURL({ size: 256 }))
    .addFields(
      { name: 'Nível', value: `**${level}**`, inline: true },
      { name: 'XP', value: `${u.xp}`, inline: true },
      { name: 'Ranking', value: pos ? `#${pos}` : '—', inline: true },
      { name: `Próximo nível: ${u.xp - from}/${to - from} XP`, value: '🟦'.repeat(filled) + '⬛'.repeat(10 - filled) },
      { name: 'Tempo em call', value: `${Math.floor(minutes / 60)}h ${minutes % 60}min`, inline: true },
    )
    .setFooter({ text: 'Call dá XP só com mais alguém nela • o tempo atualiza a cada minuto' });
}

function rankingEmbed(guild) {
  const top = ranked(guild.id).slice(0, 10);
  const medal = ['🥇', '🥈', '🥉'];
  const lines = top.map(([id, u], i) => `${medal[i] || `**${i + 1}.**`} <@${id}> — nível **${levelOf(u.xp)}** (${u.xp} XP)`);
  return new EmbedBuilder().setColor(0x22d3ee).setTitle(`🏆 Ranking de XP • ${guild.name}`)
    .setDescription(lines.join('\n') || 'Ninguém ganhou XP ainda. Bora conversar! ⚡')
    .setFooter({ text: 'XP vem de conversar no chat e de ficar em call com a galera' });
}

module.exports = { onMessage, start, profileEmbed, rankingEmbed, levelOf, xpFor, LEVEL_ROLES };
