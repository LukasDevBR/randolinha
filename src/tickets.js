// Tickets privados: Ajuda, Compras e Outros. Encerramento apenas pela equipe.
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  StringSelectMenuBuilder,
} = require('discord.js');
const db = require('./db');
const { getConfig } = require('./config');

const CATEGORIES = {
  ajuda: { label: 'Ajuda', description: 'Dúvidas, problemas e suporte' },
  compras: { label: 'Compras', description: 'Compras, pagamentos e pedidos' },
  outros: { label: 'Outros', description: 'Qualquer outro assunto' },
};

function ticketPanelMessage(guild) {
  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`Central de atendimento — ${guild.name}`.slice(0, 256))
    .setDescription(
      [
        'Precisa falar com a equipe? Escolha o assunto no menu abaixo e um canal privado será aberto só para você e a equipe.',
        '',
        ...Object.values(CATEGORIES).map((c) => `**${c.label}** — ${c.description}`),
      ].join('\n'),
    )
    .setFooter({ text: `Synux • ${guild.name}`.slice(0, 2048) });
  const menu = new StringSelectMenuBuilder()
    .setCustomId('ticket:open')
    .setPlaceholder('Selecione o assunto do ticket')
    .addOptions(Object.entries(CATEGORIES).map(([value, c]) => ({ value, label: c.label, description: c.description })));
  return { embeds: [embed], components: [new ActionRowBuilder().addComponents(menu)] };
}

async function openTicket(interaction, category) {
  const cat = CATEGORIES[category];
  if (!cat) return interaction.reply({ content: 'Categoria inválida.', flags: MessageFlags.Ephemeral });
  const guild = interaction.guild;
  const cfg = getConfig(guild.id);

  const existing = db.data.tickets.find((t) => t.guildId === guild.id && t.userId === interaction.user.id && t.status === 'aberto');
  if (existing) {
    const stillThere = await guild.channels.fetch(existing.channelId).catch(() => null);
    if (stillThere) {
      return interaction.reply({ content: `Você já tem um ticket aberto: <#${existing.channelId}>`, flags: MessageFlags.Ephemeral });
    }
    existing.status = 'fechado';
    existing.closedAt = new Date().toISOString();
    existing.closedBy = { id: 'sistema', name: 'Canal apagado' };
    db.save();
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const id = db.nextId('ticket');
  const view = PermissionFlagsBits.ViewChannel;
  const talk = [view, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AttachFiles, PermissionFlagsBits.EmbedLinks];
  const overwrites = [
    { id: guild.roles.everyone.id, deny: [view] },
    { id: interaction.user.id, allow: talk },
    { id: interaction.client.user.id, allow: [...talk, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageRoles] },
  ];
  if (cfg.staffRoleId) overwrites.push({ id: cfg.staffRoleId, allow: talk });
  if (donoRoleId(interaction.guildId) && donoRoleId(interaction.guildId) !== cfg.staffRoleId) overwrites.push({ id: donoRoleId(interaction.guildId), allow: talk });

  let channel;
  try {
    channel = await guild.channels.create({
      name: `${category}-${String(id).padStart(4, '0')}-${interaction.user.username}`.slice(0, 90),
      type: ChannelType.GuildText,
      parent: cfg.ticketCategoryId || undefined,
      topic: `Ticket #${id} • ${cat.label} • aberto por ${interaction.user.username} (${interaction.user.id})`,
      permissionOverwrites: overwrites,
      reason: `Ticket #${id} (${cat.label})`,
    });
  } catch (err) {
    console.error('[ticket] Erro ao criar canal:', err);
    return interaction.editReply('Não consegui criar o ticket. Avise a equipe (o bot precisa da permissão **Gerenciar Canais**).');
  }

  const ticket = {
    id,
    guildId: guild.id,
    userId: interaction.user.id,
    username: interaction.user.username,
    category,
    channelId: channel.id,
    status: 'aberto',
    createdAt: new Date().toISOString(),
  };
  db.data.tickets.push(ticket);
  db.save();

  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`Ticket #${id} — ${cat.label}`)
    .setDescription(
      `Olá ${interaction.user}! Descreva com detalhes o que você precisa e aguarde: a equipe vai te atender aqui.\n\n` +
        'Quem da equipe clicar em **Reivindicar ticket** primeiro fica responsável pelo atendimento.',
    );
  await channel.send({
    content: `${interaction.user}${cfg.staffRoleId ? ` <@&${cfg.staffRoleId}>` : ''}`,
    embeds: [embed],
    components: [ticketButtons(ticket)],
    allowedMentions: { users: [interaction.user.id], roles: cfg.staffRoleId ? [cfg.staffRoleId] : [] },
  });

  return interaction.editReply(`Ticket criado: ${channel}`);
}

/** Cargo Dono = o nível mais alto da escada (Painel > Configurações > Níveis de cargo). Sempre vê os tickets. */
function donoRoleId(guildId) {
  const ladder = getConfig(guildId).rankRoleIds;
  return ladder[ladder.length - 1] || null;
}

function ticketButtons(ticket) {
  const claimed = !!ticket.claimedBy;
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`ticket:claim:${ticket.id}`)
      .setLabel(claimed ? `Reivindicado por ${ticket.claimedBy.name}`.slice(0, 80) : 'Reivindicar ticket')
      
      .setStyle(claimed ? ButtonStyle.Secondary : ButtonStyle.Success)
      .setDisabled(claimed),
    new ButtonBuilder().setCustomId(`ticket:close:${ticket.id}`).setLabel('Encerrar ticket').setStyle(ButtonStyle.Danger),
  );
}

/** Cargos que podem reivindicar: a equipe e os níveis configurados (administradores podem sempre). */
function claimRoleIds(guild) {
  const cfg = getConfig(guild.id);
  return [...new Set([cfg.staffRoleId, ...cfg.rankRoleIds])].filter((id) => guild.roles.cache.has(id));
}

function canClaim(member) {
  return member.permissions.has(PermissionFlagsBits.Administrator) || claimRoleIds(member.guild).some((id) => member.roles.cache.has(id));
}

/**
 * Reivindica o ticket: o primeiro que clicar fica com ele, ganha os pontos, e o canal passa a ser visível
 * só para quem abriu o ticket e quem reivindicou (administradores do Discord sempre veem todos os canais).
 */
async function claimTicket(interaction, ticketId) {
  const points = require('./points');
  const cfg = getConfig(interaction.guildId);
  const ticket = db.data.tickets.find((t) => t.id === Number(ticketId) && t.guildId === interaction.guildId);
  if (!ticket || ticket.status !== 'aberto' || ticket.channelId !== interaction.channelId) return interaction.reply({ content: 'Este ticket não está mais aberto.', flags: MessageFlags.Ephemeral });
  if (ticket.claimedBy) return interaction.reply({ content: `Este ticket já foi reivindicado por **${ticket.claimedBy.name}**.`, flags: MessageFlags.Ephemeral });
  if (!canClaim(interaction.member)) {
    const roles = claimRoleIds(interaction.guild).map((id) => `<@&${id}>`);
    const who = roles.length
      ? `Só administradores e quem tem um destes cargos podem reivindicar tickets: ${roles.join(', ')}.`
      : 'Só administradores podem reivindicar tickets aqui. Para liberar a equipe, um administrador usa `/configurar cargos equipe`.';
    return interaction.reply({ content: `${who}`, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  }
  if (ticket.userId === interaction.user.id) return interaction.reply({ content: 'Você não pode reivindicar o seu próprio ticket.', flags: MessageFlags.Ephemeral });

  // Marca na hora (antes de qualquer espera): garante que só o primeiro clique vale.
  ticket.claimedBy = { id: interaction.user.id, name: interaction.user.username };
  ticket.claimedAt = new Date().toISOString();
  db.save();
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  // Anti-farm: a mesma dupla (quem atende + quem abriu) só rende pontos 1 vez a cada 12 h.
  // Evita alguém abrir vários tickets com uma conta fake só para o amigo da equipe ganhar pontos.
  const FARM_MS = 12 * 60 * 60 * 1000;
  const farming = db.data.tickets.some((t) => t.id !== ticket.id && t.guildId === ticket.guildId && t.userId === ticket.userId &&
    t.claimedBy?.id === interaction.user.id && t.pointsEntryId && Date.now() - new Date(t.claimedAt).getTime() < FARM_MS);
  let gained = 0;
  if (!farming) {
    const entry = points.addPoints({
      guildId: interaction.guildId,
      userId: interaction.user.id,
      username: interaction.user.username,
      amount: cfg.pointsPerTicket,
      reason: `Ticket #${ticket.id} (${CATEGORIES[ticket.category]?.label || ticket.category})`,
      ticketId: ticket.id,
    });
    ticket.pointsEntryId = entry.id;
    gained = cfg.pointsPerTicket;
  }
  db.save();

  const channel = interaction.channel;
  const view = PermissionFlagsBits.ViewChannel;
  const talk = [view, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AttachFiles, PermissionFlagsBits.EmbedLinks];
  await channel.permissionOverwrites
    .set([
      { id: interaction.guild.roles.everyone.id, deny: [view] },
      { id: ticket.userId, allow: talk },
      { id: interaction.user.id, allow: talk },
      ...(donoRoleId(interaction.guildId) ? [{ id: donoRoleId(interaction.guildId), allow: talk }] : []),
      { id: interaction.client.user.id, allow: [...talk, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageRoles] },
    ], `Ticket #${ticket.id} reivindicado por ${interaction.user.username}`)
    .catch((e) => console.error('[ticket] Não consegui ajustar permissões do ticket:', e.message));

  // Troca só a linha de botões do ticket (no ticket de compra, a linha do Pix continua).
  const rows = interaction.message.components.map((r) => (r.components.some((c) => c.customId?.startsWith('ticket:')) ? ticketButtons(ticket) : r));
  await interaction.message.edit({ components: rows }).catch(() => {});
  await channel.send(`${interaction.user} reivindicou este ticket e vai te atender, <@${ticket.userId}>!`).catch(() => {});

  const total = points.userWeekTotal(interaction.guildId, interaction.user.id);
  const pts = gained ? `**+${gained} pontos**` : '**sem pontos** (você já pontuou com um ticket dessa pessoa nas últimas 12 h)';
  return interaction.editReply(`Ticket reivindicado! ${pts} • Semana: **${total}/${cfg.weeklyGoal}** ${points.progressBar(total, cfg.weeklyGoal)}`);
}

/** Pode encerrar: equipe/admin ou quem reivindicou. */
function canClose(member, ticket, isStaff) {
  return isStaff || ticket?.claimedBy?.id === member.id;
}

async function collectTranscript(channel) {
  const all = [];
  let before;
  for (let page = 0; page < 5; page++) {
    const batch = await channel.messages.fetch({ limit: 100, before }).catch(() => null);
    if (!batch?.size) break;
    all.push(...batch.values());
    before = batch.last().id;
    if (batch.size < 100) break;
  }
  return all
    .reverse()
    .map((m) => ({
      author: m.author?.username || '?',
      bot: !!m.author?.bot,
      content: m.content || (m.embeds[0]?.description ?? ''),
      attachments: [...m.attachments.values()].map((a) => a.url),
      at: m.createdAt.toISOString(),
    }));
}

/** Encerra um ticket (botão, comando /fechar-ticket ou painel web). */
async function closeTicket(client, ticketId, closer, guildId, { silencioso = false } = {}) {
  const ticket = db.data.tickets.find((t) => t.id === Number(ticketId));
  // Segurança: um servidor nunca encerra ticket de outro.
  if (!ticket || (guildId && ticket.guildId !== guildId)) return { ok: false, message: 'Ticket não encontrado.' };
  if (ticket.status !== 'aberto') return { ok: false, message: `O ticket #${ticket.id} já está encerrado.` };

  ticket.status = 'fechado';
  ticket.closedAt = new Date().toISOString();
  ticket.closedBy = closer;
  db.save();

  const channel = await client.channels.fetch(ticket.channelId).catch(() => null);
  if (channel) {
    ticket.transcript = await collectTranscript(channel);
    db.save();
    await channel.send(`Ticket encerrado por **${closer.name}**. Este canal será apagado em 5 segundos.`).catch(() => {});
    setTimeout(() => channel.delete(`Ticket #${ticket.id} encerrado`).catch(() => {}), 5000);
  }

  if (silencioso) return { ok: true, message: `Ticket #${ticket.id} encerrado.` };
  const user = await client.users.fetch(ticket.userId).catch(() => null);
  await user
    ?.send(`Seu ticket #${ticket.id} (${CATEGORIES[ticket.category]?.label || ticket.category}) no **${channel?.guild?.name || 'servidor'}** foi encerrado pela equipe. Obrigado pelo contato!`)
    .catch(() => {});

  return { ok: true, message: `Ticket #${ticket.id} encerrado.` };
}

/** Se alguém apagar o canal do ticket manualmente, marca como fechado. */
function onChannelDelete(channel) {
  const ticket = db.data.tickets.find((t) => t.channelId === channel.id && t.status === 'aberto');
  if (!ticket) return;
  ticket.status = 'fechado';
  ticket.closedAt = new Date().toISOString();
  ticket.closedBy = { id: 'sistema', name: 'Canal apagado' };
  db.save();
}

module.exports = { CATEGORIES, ticketPanelMessage, openTicket, closeTicket, onChannelDelete, claimTicket, canClose, ticketButtons, donoRoleId };
