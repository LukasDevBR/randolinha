// Formulário de entrada: envio, análise (aprovar / recusar) e mensagens de resultado.
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const db = require('./db');
const { getConfig, render } = require('./config');

const STATUS = {
  pendente: { label: '⏳ Pendente', color: 0xf0b232 },
  aprovado: { label: '✅ Aprovado', color: 0x23a55a },
  recusado: { label: '❌ Recusado', color: 0xf23f43 },
};

function formPanelMessage(guild) {
  const cfg = getConfig(guild.id);
  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`📋 Formulário de entrada — ${guild.name}`.slice(0, 256))
    .setDescription(
      [
        'Para liberar seu acesso ao servidor, clique no botão abaixo e responda:',
        '',
        '• Seu nome real',
        '• O nome que ficará no Discord',
        '• Sua idade',
        '• O que fez você se interessar pelo servidor',
        '• Como você pretende contribuir',
        '',
        `🔞 Idade mínima: **${cfg.minAge} anos**.`,
        '🔒 Suas respostas ficam visíveis apenas para a equipe.',
      ].join('\n'),
    )
    .setFooter({ text: `Randolinha • ${guild.name}`.slice(0, 2048) });
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('form:open').setLabel('Preencher formulário').setEmoji('📝').setStyle(ButtonStyle.Primary),
  );
  return { embeds: [embed], components: [row] };
}

function buildFormModal(guildName) {
  const input = (id, label, style, opts = {}) =>
    new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId(id)
        .setLabel(label)
        .setStyle(style)
        .setRequired(true)
        .setMinLength(opts.min ?? 1)
        .setMaxLength(opts.max ?? 100)
        .setPlaceholder(opts.placeholder ?? ''),
    );
  return new ModalBuilder()
    .setCustomId('form:submit')
    .setTitle(`Formulário — ${guildName}`.slice(0, 45))
    .addComponents(
      input('realName', 'Nome real', TextInputStyle.Short, { min: 2, max: 100, placeholder: 'Seu nome e sobrenome' }),
      input('discordName', 'Nome que ficará no Discord', TextInputStyle.Short, { min: 2, max: 32, placeholder: 'Como quer ser chamado aqui' }),
      input('age', 'Idade', TextInputStyle.Short, { min: 1, max: 3, placeholder: 'Somente números, ex.: 18' }),
      input('interest', 'O que fez você se interessar pelo servidor?', TextInputStyle.Paragraph, { min: 5, max: 1000 }),
      input('contribution', 'Como pretende contribuir para o servidor?', TextInputStyle.Paragraph, { min: 5, max: 1000 }),
    );
}

function buildRejectModal(formId) {
  return new ModalBuilder()
    .setCustomId(`form:rejectreason:${formId}`)
    .setTitle(`Recusar formulário #${formId}`)
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('reason')
          .setLabel('Motivo (vai na mensagem privada)')
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(false)
          .setMaxLength(500)
          .setPlaceholder('Opcional. Ex.: respostas incompletas.'),
      ),
    );
}

function formEmbed(form) {
  const st = STATUS[form.status];
  const embed = new EmbedBuilder()
    .setColor(st.color)
    .setTitle(`Formulário #${form.id} — ${st.label}`)
    .setDescription(`Membro: <@${form.userId}> (\`${form.username}\` • ID ${form.userId})`)
    .addFields(
      { name: 'Nome real', value: form.realName, inline: true },
      { name: 'Nome no Discord', value: form.discordName, inline: true },
      { name: 'Idade', value: String(form.age), inline: true },
      { name: 'O que o interessou no servidor', value: form.interest.slice(0, 1024) },
      { name: 'Como pretende contribuir', value: form.contribution.slice(0, 1024) },
    )
    .setTimestamp(new Date(form.createdAt));
  if (form.avatarUrl) embed.setThumbnail(form.avatarUrl);
  if (form.status !== 'pendente') {
    const who = form.reviewedBy?.name || 'desconhecido';
    let value = `${STATUS[form.status].label} por **${who}** em <t:${Math.floor(new Date(form.reviewedAt).getTime() / 1000)}:f>`;
    if (form.status === 'recusado' && form.reason) value += `\nMotivo: ${form.reason}`;
    if (form.notes?.length) value += `\n⚠️ ${form.notes.join('\n⚠️ ')}`;
    embed.addFields({ name: 'Análise', value: value.slice(0, 1024) });
  }
  return embed;
}

function reviewButtons(form) {
  const done = form.status !== 'pendente';
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`form:approve:${form.id}`).setLabel('Aprovar').setEmoji('✅').setStyle(ButtonStyle.Success).setDisabled(done),
    new ButtonBuilder().setCustomId(`form:reject:${form.id}`).setLabel('Recusar').setEmoji('❌').setStyle(ButtonStyle.Danger).setDisabled(done),
  );
}

function latestFormOf(guildId, userId) {
  const list = db.data.forms.filter((f) => f.guildId === guildId && f.userId === userId);
  return list[list.length - 1] || null;
}

async function sendToReviewChannel(client, form) {
  const cfg = getConfig(form.guildId);
  if (!cfg.reviewChannelId) return;
  const channel = await client.channels.fetch(cfg.reviewChannelId).catch(() => null);
  if (!channel?.isTextBased()) return;
  const staffPing = form.status === 'pendente' && cfg.staffRoleId ? `<@&${cfg.staffRoleId}> novo formulário para análise!` : undefined;
  const msg = await channel
    .send({
      content: staffPing,
      embeds: [formEmbed(form)],
      components: form.status === 'pendente' ? [reviewButtons(form)] : [],
      allowedMentions: { roles: cfg.staffRoleId ? [cfg.staffRoleId] : [] },
    })
    .catch((err) => console.error('[form] Não consegui postar no canal da equipe:', err.message));
  if (msg) {
    form.reviewChannelId = channel.id;
    form.reviewMessageId = msg.id;
    db.save();
  }
}

async function updateReviewMessage(client, form) {
  if (!form.reviewChannelId || !form.reviewMessageId) return;
  const channel = await client.channels.fetch(form.reviewChannelId).catch(() => null);
  const msg = await channel?.messages?.fetch(form.reviewMessageId).catch(() => null);
  if (msg) await msg.edit({ content: null, embeds: [formEmbed(form)], components: [reviewButtons(form)] }).catch(() => {});
}

// Chamado quando o membro envia o modal do formulário.
async function handleSubmit(interaction) {
  const cfg = getConfig(interaction.guildId);
  const get = (id) => interaction.fields.getTextInputValue(id).trim();
  const ageRaw = get('age');
  const age = Number.parseInt(ageRaw, 10);
  if (!/^\d{1,3}$/.test(ageRaw) || age < 1 || age > 120) {
    return interaction.reply({ content: '⚠️ Idade inválida. Digite apenas números (ex.: 18) e envie de novo.', flags: MessageFlags.Ephemeral });
  }

  const previous = latestFormOf(interaction.guildId, interaction.user.id);
  if (previous?.status === 'pendente') {
    return interaction.reply({ content: '⏳ Você já tem um formulário em análise. Aguarde a resposta da equipe!', flags: MessageFlags.Ephemeral });
  }
  // Anti-spam: depois de uma recusa, espera 10 minutos para mandar outro.
  const COOLDOWN_MS = 10 * 60 * 1000;
  if (previous?.status === 'recusado' && Date.now() - new Date(previous.reviewedAt).getTime() < COOLDOWN_MS) {
    const min = Math.ceil((COOLDOWN_MS - (Date.now() - new Date(previous.reviewedAt).getTime())) / 60000);
    return interaction.reply({ content: `⏳ Seu último formulário foi recusado há pouco. Revise suas respostas e tente de novo em ${min} min.`, flags: MessageFlags.Ephemeral });
  }
  if (cfg.memberRoleId && interaction.member?.roles?.cache?.has(cfg.memberRoleId)) {
    return interaction.reply({ content: '✅ Você já é membro aprovado do servidor!', flags: MessageFlags.Ephemeral });
  }

  const form = {
    id: db.nextId('form'),
    guildId: interaction.guildId,
    userId: interaction.user.id,
    username: interaction.user.username,
    avatarUrl: interaction.user.displayAvatarURL({ size: 128 }),
    realName: get('realName'),
    discordName: get('discordName'),
    age,
    interest: get('interest'),
    contribution: get('contribution'),
    status: 'pendente',
    createdAt: new Date().toISOString(),
  };
  // Registra antes de qualquer espera: dois envios seguidos não viram dois formulários.
  db.data.forms.push(form);
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const vars = { usuario: `<@${form.userId}>`, nome: form.discordName, servidor: interaction.guild.name, idade_minima: cfg.minAge };

  if (age < cfg.minAge) {
    form.status = 'recusado';
    form.reason = `Idade abaixo do mínimo (${cfg.minAge} anos)`;
    form.reviewedBy = { id: 'auto', name: 'Randolinha (automático)' };
    form.reviewedAt = new Date().toISOString();
    db.save();
    const text = render(cfg.texts.underage, vars);
    await interaction.user.send(text).catch(() => {});
    await sendToReviewChannel(interaction.client, form);
    return interaction.editReply({ content: text });
  }

  db.save();
  await sendToReviewChannel(interaction.client, form);
  return interaction.editReply({
    content: '📨 Formulário enviado! A equipe vai analisar e você receberá a resposta por mensagem privada. Deixe suas DMs abertas para o servidor.',
  });
}

/**
 * Aprova ou recusa um formulário. Usado pelos botões no Discord e pelo painel web.
 * @param {'aprovado'|'recusado'} decision
 * @param {{id:string,name:string}} reviewer
 */
async function decide(client, formId, decision, reviewer, reason, guildId) {
  const form = db.data.forms.find((f) => f.id === Number(formId));
  // Segurança: um servidor nunca mexe em formulário de outro.
  if (!form || (guildId && form.guildId !== guildId)) return { ok: false, message: 'Formulário não encontrado.' };
  if (form.status !== 'pendente') return { ok: false, message: `O formulário #${form.id} já foi ${form.status}.` };

  // Marca antes de qualquer await para evitar decisão dupla.
  form.status = decision;
  form.reviewedBy = reviewer;
  form.reviewedAt = new Date().toISOString();
  form.reason = decision === 'recusado' ? (reason || '').trim() || null : null;
  form.notes = [];
  db.save();

  const cfg = getConfig(form.guildId);
  const guild = await client.guilds.fetch(form.guildId);
  const member = await guild.members.fetch(form.userId).catch(() => null);
  const notes = form.notes;

  if (decision === 'aprovado') {
    if (!member) {
      notes.push('O membro não está no servidor; o cargo será dado automaticamente quando ele voltar.');
    } else {
      if (cfg.memberRoleId && require('./moderation').isPrivilegedRole(guild.roles.cache.get(cfg.memberRoleId))) {
        notes.push('O cargo de membro tem permissões de moderação/administração; por segurança não foi dado.');
      } else if (cfg.memberRoleId) {
        await member.roles.add(cfg.memberRoleId, `Formulário #${form.id} aprovado`).catch((e) => notes.push(`Não consegui dar o cargo de membro: ${e.message}`));
      } else {
        notes.push('Cargo de membro não configurado no painel.');
      }
      if (cfg.setNickname && form.discordName) {
        await member.setNickname(form.discordName.slice(0, 32), 'Nome escolhido no formulário').catch(() => notes.push('Não consegui alterar o apelido (cargo do bot abaixo do membro?).'));
      }
    }
  }

  const vars = {
    usuario: `<@${form.userId}>`,
    nome: form.discordName || form.username,
    servidor: guild.name,
    motivo: form.reason || 'não informado',
    idade_minima: cfg.minAge,
  };
  const text = render(decision === 'aprovado' ? cfg.texts.approved : cfg.texts.rejected, vars);
  const user = member?.user || (await client.users.fetch(form.userId).catch(() => null));
  const dmOk = user ? await user.send(text).then(() => true, () => false) : false;
  if (!dmOk) {
    notes.push('Não consegui enviar a mensagem privada (DM fechada).');
    // Aprovado: avisa no canal de boas-vindas como alternativa. Recusado: não expõe publicamente.
    if (decision === 'aprovado' && member && cfg.welcomeChannelId) {
      const ch = await client.channels.fetch(cfg.welcomeChannelId).catch(() => null);
      await ch?.send({ content: `${member} ${text}` }).catch(() => {});
    }
  }

  db.save();
  await updateReviewMessage(client, form);
  const extra = notes.length ? `\n⚠️ ${notes.join('\n⚠️ ')}` : '';
  return { ok: true, message: `Formulário #${form.id} ${decision}.${extra}` };
}

module.exports = {
  STATUS,
  formPanelMessage,
  buildFormModal,
  buildRejectModal,
  handleSubmit,
  decide,
  latestFormOf,
};
