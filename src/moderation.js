// Moderação: upar / rebaixar membros (escada de cargos), advertências e banimento na 3ª adv.
const { EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const db = require('./db');
const { getConfig } = require('./config');

const ordinal = (n) => `${n}ª`;

/** Verifica se quem executa pode mexer no alvo (hierarquia de cargos do Discord). */
function checkHierarchy(executor, target) {
  const guild = target.guild;
  if (target.user.bot) return 'Não dá para usar isso em bots.';
  if (target.id === executor.id) return 'Você não pode usar isso em si mesmo.';
  if (target.id === guild.ownerId) return 'Não dá para usar isso no dono do servidor.';
  if (executor.id !== guild.ownerId && target.roles.highest.comparePositionTo(executor.roles.highest) >= 0) {
    return 'Você não pode usar isso em alguém com cargo igual ou maior que o seu.';
  }
  if (!target.manageable) return 'O cargo do Randolinha está abaixo do cargo desse membro. Suba o cargo dele em Configurações > Cargos.';
  // Além da ordem do Discord, vale a escada do servidor: só se mexe em quem está ABAIXO de você nela.
  if (!isBoss(executor)) {
    const ladder = rankLadder(guild);
    const targetIdx = currentRankIndex(target, ladder);
    if (targetIdx >= 0 && targetIdx >= currentRankIndex(executor, ladder)) {
      return `Você não pode usar isso em alguém com nível de cargo igual ou maior que o seu (<@&${ladder[targetIdx]}>).`;
    }
  }
  return null;
}

/** Cargos que o Randolinha nunca distribui (evita que alguém vire admin pelo bot). */
function isDangerousRole(role) {
  if (!role) return false;
  return [PermissionFlagsBits.Administrator, PermissionFlagsBits.ManageGuild, PermissionFlagsBits.ManageRoles, PermissionFlagsBits.ManageWebhooks].some((p) => role.permissions.has(p));
}

/**
 * Mais rígido: cargos que o Randolinha dá sozinho (Membro, 1.adv, 2.adv) não podem ter NENHUM poder de
 * moderação. Assim, mesmo com a configuração mexida, aprovar um formulário nunca dá poder a ninguém.
 */
const PRIVILEGED = ['Administrator', 'ManageGuild', 'ManageRoles', 'ManageWebhooks', 'ManageChannels', 'ManageMessages',
  'ManageNicknames', 'ManageGuildExpressions', 'ManageEvents', 'ManageThreads', 'BanMembers', 'KickMembers', 'ModerateMembers',
  'MentionEveryone', 'ViewAuditLog', 'MoveMembers', 'MuteMembers', 'DeafenMembers'];
function isPrivilegedRole(role) {
  if (!role) return false;
  return PRIVILEGED.some((p) => PermissionFlagsBits[p] !== undefined && role.permissions.has(PermissionFlagsBits[p]));
}

/** Dono do servidor ou administrador: não tem limite de escada. */
function isBoss(member) {
  return member.id === member.guild.ownerId || member.permissions.has(PermissionFlagsBits.Administrator);
}

function rankLadder(guild) {
  return getConfig(guild.id).rankRoleIds.filter((id) => guild.roles.cache.has(id));
}

function currentRankIndex(member, ladder) {
  let idx = -1;
  ladder.forEach((id, i) => { if (member.roles.cache.has(id)) idx = i; });
  return idx;
}

async function log(guild, channelId, embed) {
  if (!channelId) return;
  const ch = await guild.channels.fetch(channelId).catch(() => null);
  if (ch?.isTextBased()) await ch.send({ embeds: [embed] }).catch((e) => console.error('[mod] Erro ao registrar:', e.message));
}

/** Sobe (direction = 1) ou desce (direction = -1) o membro um nível na escada de cargos. */
async function changeRank(executor, target, direction, reason) {
  const err = checkHierarchy(executor, target);
  if (err) return { ok: false, message: err };
  const guild = target.guild;
  const ladder = rankLadder(guild);
  if (!ladder.length) return { ok: false, message: 'Nenhum cargo de nível configurado. Um administrador pode definir com `/configurar niveis`.' };

  const cur = currentRankIndex(target, ladder);
  const next = cur + direction;
  if (direction > 0 && next >= ladder.length) return { ok: false, message: `${target} já está no cargo mais alto (<@&${ladder[cur]}>).` };
  if (direction < 0 && cur < 0) return { ok: false, message: `${target} não tem nenhum cargo de nível para ser rebaixado.` };

  const newRoleId = next >= 0 ? ladder[next] : null;
  if (newRoleId && isDangerousRole(guild.roles.cache.get(newRoleId))) {
    return { ok: false, message: `🚫 <@&${newRoleId}> tem permissões de administração. Por segurança, o Randolinha não dá esse cargo.` };
  }
  if (newRoleId && executor.id !== guild.ownerId && guild.roles.cache.get(newRoleId).comparePositionTo(executor.roles.highest) >= 0) {
    return { ok: false, message: `Você não pode dar o cargo <@&${newRoleId}>, ele é igual ou maior que o seu.` };
  }
  if (direction > 0 && !isBoss(executor) && next >= currentRankIndex(executor, ladder)) {
    return { ok: false, message: `Você só pode upar alguém até um nível abaixo do seu. <@&${ladder[next]}> não é abaixo do seu cargo.` };
  }

  const why = `${direction > 0 ? 'Up' : 'Rebaixamento'} por ${executor.user.username}${reason ? `: ${reason}` : ''}`;
  try {
    if (newRoleId) await target.roles.add(newRoleId, why);
    if (cur >= 0) await target.roles.remove(ladder[cur], why);
  } catch (e) {
    return { ok: false, message: `Não consegui trocar o cargo: ${e.message}` };
  }

  const up = direction > 0;
  const embed = new EmbedBuilder()
    .setColor(up ? 0x23a55a : 0xf23f43)
    .setTitle(up ? '📈 Membro upado!' : '📉 Membro rebaixado')
    .setDescription(
      `${target} ${up ? 'subiu' : 'desceu'} de ${cur >= 0 ? `<@&${ladder[cur]}>` : '**sem cargo**'} para ${newRoleId ? `<@&${newRoleId}>` : '**sem cargo**'}.`,
    )
    .addFields({ name: 'Responsável', value: `${executor}`, inline: true })
    .setThumbnail(target.user.displayAvatarURL({ size: 128 }))
    .setTimestamp();
  if (reason) embed.addFields({ name: 'Motivo', value: reason.slice(0, 1024), inline: true });
  await log(guild, getConfig(guild.id).rankLogChannelId, embed);

  const newName = newRoleId ? guild.roles.cache.get(newRoleId).name : 'sem cargo';
  await target
    .send(up
      ? `📈 Parabéns! Você foi **upado** para **${newName}** no **${guild.name}**.${reason ? `\nMotivo: ${reason}` : ''}`
      : `📉 Você foi **rebaixado** para **${newName}** no **${guild.name}**.${reason ? `\nMotivo: ${reason}` : ''}`)
    .catch(() => {});

  return { ok: true, message: `✅ ${target} agora está em ${newRoleId ? `<@&${newRoleId}>` : '**sem cargo de nível**'}.` };
}

function activeWarnings(guildId, userId) {
  return db.data.warnings.filter((w) => w.guildId === guildId && w.userId === userId && w.active);
}

/** Coloca o cargo de adv certo de acordo com quantas advertências ativas o membro tem. */
async function syncWarnRoles(member) {
  const cfg = getConfig(member.guild.id);
  const count = activeWarnings(member.guild.id, member.id).length;
  const want = count === 1 ? cfg.warn1RoleId : count === 2 ? cfg.warn2RoleId : null;
  for (const id of [cfg.warn1RoleId, cfg.warn2RoleId].filter(Boolean)) {
    if (isPrivilegedRole(member.guild.roles.cache.get(id))) continue; // segurança: nunca dá cargo com poderes
    if (id === want && !member.roles.cache.has(id)) await member.roles.add(id, 'Advertências').catch(() => {});
    if (id !== want && member.roles.cache.has(id)) await member.roles.remove(id, 'Advertências').catch(() => {});
  }
}

async function warn(executor, target, reason) {
  const err = checkHierarchy(executor, target);
  if (err) return { ok: false, message: err };
  const guild = target.guild;
  const cfg = getConfig(guild.id);

  const warning = {
    id: db.nextId('warning'),
    guildId: target.guild.id,
    userId: target.id,
    username: target.user.username,
    reason,
    by: { id: executor.id, name: executor.user.username },
    at: new Date().toISOString(),
    active: true,
  };
  db.data.warnings.push(warning);
  db.save();
  const count = activeWarnings(target.guild.id, target.id).length;
  const banned = count >= cfg.maxWarnings;

  const embed = new EmbedBuilder()
    .setColor(banned ? 0xf23f43 : 0xf0b232)
    .setTitle(`⚠️ ${ordinal(count)} advertência${banned ? ' — BANIDO' : ''}`)
    .setDescription(`${target} recebeu uma advertência (**${count}/${cfg.maxWarnings}**).`)
    .addFields({ name: 'Motivo', value: reason.slice(0, 1024) }, { name: 'Responsável', value: `${executor}`, inline: true })
    .setThumbnail(target.user.displayAvatarURL({ size: 128 }))
    .setTimestamp();
  await log(guild, cfg.warnLogChannelId, embed);

  if (!banned) {
    await syncWarnRoles(target);
    await target
      .send(`⚠️ Você recebeu sua **${ordinal(count)} advertência** no **${guild.name}** (${count}/${cfg.maxWarnings}).\n**Motivo:** ${reason}\nNa ${ordinal(cfg.maxWarnings)} advertência você será **banido** do servidor.`)
      .catch(() => {});
    return { ok: true, message: `⚠️ ${target} recebeu a ${ordinal(count)} advertência (${count}/${cfg.maxWarnings}).` };
  }

  // 3ª advertência: banimento. Confere antes se dá para banir, para não avisar "você foi banido" à toa.
  if (!target.bannable) {
    return { ok: false, message: `⚠️ ${target} chegou a ${count} advertências, mas não consigo banir (cargo dele é maior que o meu ou me falta a permissão Banir membros). Bana manualmente.` };
  }
  const history = activeWarnings(target.guild.id, target.id).map((w, i) => `${i + 1}. ${w.reason}`).join('\n');
  await target
    .send(`⛔ Você recebeu a **${ordinal(count)} advertência** e foi **banido** do **${guild.name}**.\n**Advertências:**\n${history}`)
    .catch(() => {});
  try {
    await guild.members.ban(target.id, { reason: `${ordinal(count)} advertência (por ${executor.user.username}): ${reason}`.slice(0, 512) });
  } catch (e) {
    return { ok: false, message: `${target} chegou a ${count} advertências, mas não consegui banir: ${e.message}` };
  }
  pendingBanInfo.set(`${guild.id}:${target.id}`, { executor: executor.id, history });
  return { ok: true, message: `⛔ ${target.user.username} chegou a ${count} advertências e foi **banido**.` };
}

async function removeWarning(executor, target) {
  const list = activeWarnings(target.guild.id, target.id);
  if (!list.length) return { ok: false, message: `${target} não tem advertências ativas.` };
  const err = checkHierarchy(executor, target);
  if (err) return { ok: false, message: err };
  const last = list[list.length - 1];
  last.active = false;
  last.removedBy = { id: executor.id, name: executor.user.username };
  last.removedAt = new Date().toISOString();
  db.save();
  await syncWarnRoles(target);
  const left = list.length - 1;
  await log(target.guild, getConfig(target.guild.id).warnLogChannelId, new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle('♻️ Advertência removida')
    .setDescription(`${executor} removeu uma advertência de ${target}. Agora: **${left}/${getConfig(target.guild.id).maxWarnings}**.`)
    .setTimestamp());
  return { ok: true, message: `♻️ Advertência removida. ${target} agora tem ${left}/${getConfig(target.guild.id).maxWarnings}.` };
}

function warningsSummary(guildId, user) {
  const cfg = getConfig(guildId);
  const all = db.data.warnings.filter((w) => w.guildId === guildId && w.userId === user.id);
  const active = all.filter((w) => w.active);
  const embed = new EmbedBuilder()
    .setColor(active.length ? 0xf0b232 : 0x23a55a)
    .setTitle(`Advertências de ${user.username}`)
    .setDescription(`Ativas: **${active.length}/${cfg.maxWarnings}**`)
    .setThumbnail(user.displayAvatarURL({ size: 128 }));
  for (const w of all.slice(-10)) {
    embed.addFields({
      name: `${w.active ? '⚠️' : '♻️'} #${w.id} • ${new Date(w.at).toLocaleDateString('pt-BR')}${w.active ? '' : ' (removida)'}`,
      value: `${w.reason.slice(0, 900)}\nPor: ${w.by.name}`,
    });
  }
  if (!all.length) embed.addFields({ name: 'Ficha limpa', value: 'Nenhuma advertência. ✨' });
  return embed;
}

// Informações do ban feito pelo /adv, para o anúncio em #banidos (que é feito pelo evento de ban).
const pendingBanInfo = new Map();

/** Anuncia qualquer banimento (pelo /adv ou manual) no canal de banidos. */
async function onBan(ban) {
  const cfg = getConfig(ban.guild.id);
  const key = `${ban.guild.id}:${ban.user.id}`;
  const info = pendingBanInfo.get(key);
  pendingBanInfo.delete(key);

  // Advertências não importam mais depois do ban; ficam arquivadas.
  for (const w of activeWarnings(ban.guild.id, ban.user.id)) { w.active = false; w.archivedByBan = true; }
  db.save();

  let reason = ban.reason;
  let executorId = info?.executor;
  if (!reason || !executorId) {
    const full = await ban.guild.bans.fetch(ban.user.id).catch(() => null);
    reason = reason || full?.reason;
    const logs = await ban.guild.fetchAuditLogs({ type: 22, limit: 5 }).catch(() => null); // 22 = MemberBanAdd
    const entry = logs?.entries.find((e) => e.target?.id === ban.user.id);
    if (entry && !executorId) executorId = entry.executor?.id;
  }

  const embed = new EmbedBuilder()
    .setColor(0x2b2d31)
    .setTitle('🔨 Membro banido')
    .setDescription(`**${ban.user.username}** (\`${ban.user.id}\`) foi banido do ${ban.guild.name}.`)
    .addFields({ name: 'Motivo', value: (reason || 'não informado').slice(0, 1024) })
    .setThumbnail(ban.user.displayAvatarURL({ size: 128 }))
    .setTimestamp();
  if (executorId && executorId !== ban.client.user.id) embed.addFields({ name: 'Responsável', value: `<@${executorId}>`, inline: true });
  if (info?.history) embed.addFields({ name: 'Advertências', value: info.history.slice(0, 1024) });
  await log(ban.guild, cfg.banLogChannelId, embed);
}

module.exports = { changeRank, warn, removeWarning, warningsSummary, syncWarnRoles, activeWarnings, onBan, rankLadder, currentRankIndex, checkHierarchy, isDangerousRole, isPrivilegedRole, isBoss };
