// Anti-raid: canal-armadilha. Quem mandar mensagem nele é expulso na hora (contas de raid saem mandando
// mensagem em todos os canais, então caem aqui). Se várias pessoas caírem em pouco tempo, a equipe é alertada.
const { EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const { getConfig } = require('./config');

const handling = new Map(); // guildId:userId -> horário (evita expulsar 2x a mesma pessoa numa rajada)
const recentKicks = new Map(); // guildId -> [horários das últimas expulsões]
const RAID_WINDOW_MS = 60 * 1000;
const RAID_THRESHOLD = 3; // 3 expulsões em 1 minuto = provável raid

function trapWarningMessage() {
  return {
    embeds: [
      new EmbedBuilder()
        .setColor(0xf23f43)
        .setTitle('🚨 NÃO ESCREVA NADA AQUI')
        .setDescription(
          'Este é um canal **anti-raid**.\n\n' +
            'Qualquer mensagem enviada aqui faz a pessoa ser **expulsa automaticamente** do servidor.\n' +
            'Contas de raid mandam spam em todos os canais e caem nesta armadilha. ⚡',
        ),
    ],
  };
}

async function log(guild, cfg, embed, pingStaff) {
  const channelId = cfg.banLogChannelId || cfg.warnLogChannelId;
  if (!channelId) return;
  const ch = await guild.channels.fetch(channelId).catch(() => null);
  if (!ch?.isTextBased()) return;
  await ch
    .send({
      content: pingStaff && cfg.staffRoleId ? `<@&${cfg.staffRoleId}>` : undefined,
      embeds: [embed],
      allowedMentions: { roles: pingStaff && cfg.staffRoleId ? [cfg.staffRoleId] : [] },
    })
    .catch(() => {});
}

async function onMessage(message) {
  if (!message.inGuild() || message.author.bot || message.webhookId || message.system) return;
  const cfg = getConfig(message.guildId);
  const inTrap = message.channelId === cfg.raidTrapChannelId || (message.channel.isThread?.() && message.channel.parentId === cfg.raidTrapChannelId);
  if (!cfg.raidTrapChannelId || !inTrap) return;

  const guild = message.guild;
  await message.delete().catch(() => {});

  const key = `${guild.id}:${message.author.id}`;
  if (Date.now() - (handling.get(key) || 0) < 30 * 1000) return; // já está sendo tratado
  handling.set(key, Date.now());

  const member = message.member || (await guild.members.fetch(message.author.id).catch(() => null));
  if (!member) return;

  // A equipe não é expulsa (pode ter sido um teste ou engano); só recebe um aviso que some sozinho.
  const isStaff = member.id === guild.ownerId ||
    member.permissions.has(PermissionFlagsBits.Administrator) ||
    member.permissions.has(PermissionFlagsBits.KickMembers) ||
    member.permissions.has(PermissionFlagsBits.ManageMessages) ||
    (cfg.staffRoleId && member.roles.cache.has(cfg.staffRoleId)) ||
    cfg.rankRoleIds.some((id) => member.roles.cache.has(id));
  if (isStaff) {
    const warn = await message.channel.send(`⚠️ ${member}, você é da equipe e não foi expulso, mas não escreva aqui: este é o canal anti-raid.`).catch(() => null);
    if (warn) setTimeout(() => warn.delete().catch(() => {}), 8000);
    return;
  }

  if (!member.kickable) {
    await log(guild, cfg, new EmbedBuilder().setColor(0xf0b232).setTitle('🚨 Anti-raid: não consegui expulsar')
      .setDescription(`${member} (\`${member.id}\`) escreveu no canal anti-raid, mas o cargo dele é maior que o meu ou me falta a permissão **Expulsar membros**.`)
      .setTimestamp(), true);
    return;
  }

  await member
    .send(`⛔ Você foi **expulso** do **${guild.name}** pelo sistema anti-raid, porque mandou mensagem no canal proibido.\nSe foi um engano, você pode entrar de novo e falar com a equipe.`)
    .catch(() => {});
  try {
    await member.kick('Anti-raid: mensagem no canal proibido');
  } catch (e) {
    console.error('[antiraid] Erro ao expulsar:', e.message);
    return;
  }

  // Conta expulsões recentes para detectar um ataque em massa.
  const now = Date.now();
  const list = (recentKicks.get(guild.id) || []).filter((t) => now - t < RAID_WINDOW_MS);
  list.push(now);
  recentKicks.set(guild.id, list);
  const raid = list.length >= RAID_THRESHOLD;
  const alertNow = list.length === RAID_THRESHOLD; // pinga a equipe só uma vez por onda

  const embed = new EmbedBuilder()
    .setColor(raid ? 0xf23f43 : 0xe67e22)
    .setTitle(raid ? `🚨 POSSÍVEL RAID — ${list.length} expulsões em 1 minuto` : '🚨 Anti-raid: membro expulso')
    .setDescription(`**${member.user.username}** (\`${member.id}\`) mandou mensagem no canal anti-raid e foi **expulso**.`)
    .addFields({ name: 'Mensagem', value: (message.content || '(sem texto: anexo/figurinha)').slice(0, 1000) })
    .setThumbnail(member.user.displayAvatarURL({ size: 128 }))
    .setTimestamp();
  if (raid) embed.addFields({ name: 'O que fazer', value: 'Considere ativar o **Modo de pausa de convites** do servidor e revisar os canais.' });
  await log(guild, cfg, embed, alertNow);
}

// Limpa a memória de tempos em tempos.
setInterval(() => {
  const now = Date.now();
  for (const [k, t] of handling) if (now - t > 60 * 1000) handling.delete(k);
  for (const [g, l] of recentKicks) { const f = l.filter((t) => now - t < RAID_WINDOW_MS); if (f.length) recentKicks.set(g, f); else recentKicks.delete(g); }
}, 5 * 60 * 1000).unref();

module.exports = { onMessage, trapWarningMessage };
