// Calls temporárias: quem entra em "➕ Criar call" escolhe nome e limite (ou cria rápido) e ganha uma call
// só sua, que some quando esvazia. O dono pode mudar nome e limite e desconectar gente (opções do Discord).
const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, MessageFlags, ModalBuilder,
  OverwriteType, PermissionFlagsBits: P, TextInputBuilder, TextInputStyle,
} = require('discord.js');
const db = require('./db');
const { getConfig } = require('./config');

const CREATE_COOLDOWN = 10 * 1000;
const MAX_CALLS = 25; // por servidor
const MAX_LIMIT = 99; // o máximo que o Discord aceita numa call
const lastCreate = new Map();
const prompts = new Map(); // "servidor:pessoa" -> mensagem com os botões
const calls = (guildId) => (db.guild(guildId).tempCalls ||= {}); // canalId -> dono
const ephemeral = (content) => ({ content, flags: MessageFlags.Ephemeral });
const defaultName = (member) => `Call de ${member.displayName}`;

/** Apaga a call temporária se não tiver mais ninguém (bots não contam). */
async function dropIfEmpty(guild, id) {
  const list = calls(guild.id);
  const ch = guild.channels.cache.get(id);
  if (ch && ch.members.some((m) => !m.user.bot)) return;
  if (ch && !(await ch.delete('Call temporária vazia').then(() => true).catch(() => false))) return;
  delete list[id];
  db.save();
}

async function dropPrompt(guildId, userId) {
  const key = `${guildId}:${userId}`;
  const msg = prompts.get(key);
  prompts.delete(key);
  await msg?.delete().catch(() => {});
}

/** Motivo para não criar agora, ou null se pode. Não marca o cooldown. */
function blocked(member) {
  const guild = member.guild;
  if (Date.now() - (lastCreate.get(`${guild.id}:${member.id}`) || 0) < CREATE_COOLDOWN) return '⏳ Espere uns segundos antes de criar outra call.';
  if (Object.keys(calls(guild.id)).filter((id) => guild.channels.cache.has(id)).length >= MAX_CALLS) return '🚫 O servidor já tem muitas calls abertas. Tente daqui a pouco.';
  return null;
}

/** Cria a call e leva a pessoa para ela. Devolve o canal (ou null). */
async function create(member, hub, { name, userLimit = 0 } = {}) {
  const guild = member.guild;
  if (lastCreate.size > 5000) lastCreate.clear(); // não deixa o mapa crescer para sempre
  lastCreate.set(`${guild.id}:${member.id}`, Date.now());
  const me = guild.members.me;
  const ownerPerms = [P.ViewChannel, P.Connect, P.Speak, P.Stream, P.ManageChannels, P.MoveMembers].filter((p) => me.permissions.has(p));
  const overwrites = [...(hub.parent?.permissionOverwrites.cache.values() || [])]
    .filter((o) => o.id !== member.id)
    .map((o) => ({ id: o.id, type: o.type, allow: o.allow, deny: o.deny }));
  overwrites.push({ id: member.id, type: OverwriteType.Member, allow: ownerPerms });
  const ch = await guild.channels.create({
    name: `🔊 ${name || defaultName(member)}`.slice(0, 100),
    type: ChannelType.GuildVoice,
    parent: hub.parentId || undefined,
    userLimit,
    permissionOverwrites: overwrites,
    reason: `Call temporária de ${member.user.tag}`,
  }).catch((e) => { console.warn(`[calls] ${guild.name}: ${e.message}`); return null; });
  if (!ch) return null;
  calls(guild.id)[ch.id] = member.id;
  db.save();
  await member.voice.setChannel(ch).catch(() => dropIfEmpty(guild, ch.id));
  return ch;
}

/** Manda no chat da "➕ Criar call" os botões para a pessoa montar a call. */
async function prompt(member, hub) {
  await dropPrompt(member.guild.id, member.id);
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`call:config:${member.id}`).setLabel('Escolher nome e limite').setEmoji('⚙️').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`call:rapida:${member.id}`).setLabel('Criar rápido').setEmoji('⚡').setStyle(ButtonStyle.Secondary),
  );
  const msg = await hub.send({
    content: `${member}, monta tua call! Escolhe o **nome** e **quantas pessoas** podem entrar, ou cria rápido com o padrão. 🔊`,
    components: [row],
    allowedMentions: { users: [member.id] },
  }).catch(() => null);
  if (msg) prompts.set(`${member.guild.id}:${member.id}`, msg);
  return !!msg;
}

async function onVoiceState(oldState, newState) {
  const guild = newState.guild;
  if (oldState.channelId && oldState.channelId !== newState.channelId && calls(guild.id)[oldState.channelId]) {
    await dropIfEmpty(guild, oldState.channelId);
  }
  const hubId = getConfig(guild.id).createCallChannelId;
  const member = newState.member;
  if (!hubId || !member || member.user.bot) return;
  // Saiu da "➕ Criar call" sem montar: some com os botões dela.
  if (oldState.channelId === hubId && newState.channelId !== hubId) return dropPrompt(guild.id, member.id);
  if (newState.channelId !== hubId || oldState.channelId === hubId) return;

  // Já tem uma call aberta? Volta para ela em vez de criar outra.
  const own = Object.entries(calls(guild.id)).find(([id, owner]) => owner === member.id && guild.channels.cache.has(id));
  if (own) return member.voice.setChannel(own[0]).catch(() => {});

  if (blocked(member)) return; // anti-spam / anti-raid: a pessoa fica esperando na "➕ Criar call"
  // Sem como mandar os botões (falta permissão no chat da call): cria direto com o padrão.
  if (!(await prompt(member, newState.channel))) await create(member, newState.channel);
}

/** Confere se o botão/formulário é da pessoa e se ela ainda está na "➕ Criar call". */
function check(interaction, ownerId) {
  if (interaction.user.id !== ownerId) return '🚫 Esses botões são de outra pessoa. Entre na **➕ Criar call** para montar a sua.';
  const hubId = getConfig(interaction.guildId).createCallChannelId;
  if (!hubId || interaction.member.voice?.channelId !== hubId) return '🔊 Entre na **➕ Criar call** primeiro e tente de novo.';
  return blocked(interaction.member);
}

async function onButton(interaction) {
  const [, action, ownerId] = interaction.customId.split(':');
  const problem = check(interaction, ownerId);
  if (problem) return interaction.reply(ephemeral(problem));

  if (action === 'config') {
    const modal = new ModalBuilder().setCustomId(`call:criar:${ownerId}`).setTitle('🔊 Montar minha call').addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('nome').setLabel('Nome da call')
        .setStyle(TextInputStyle.Short).setMaxLength(90).setRequired(false).setPlaceholder(defaultName(interaction.member).slice(0, 100))),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('limite').setLabel(`Quantas pessoas podem entrar? (1 a ${MAX_LIMIT})`)
        .setStyle(TextInputStyle.Short).setMaxLength(2).setRequired(false).setPlaceholder('Vazio = sem limite')),
    );
    return interaction.showModal(modal);
  }
  if (action === 'rapida') {
    await interaction.deferUpdate();
    await create(interaction.member, interaction.member.voice.channel);
    return dropPrompt(interaction.guildId, ownerId);
  }
}

/** "5" -> 5, "" -> 0 (sem limite), qualquer outra coisa -> null. */
function parseLimit(raw) {
  const text = String(raw || '').trim();
  if (!text) return 0;
  if (!/^\d{1,2}$/.test(text)) return null;
  const n = Number(text);
  return n >= 1 && n <= MAX_LIMIT ? n : null;
}

async function onModal(interaction) {
  const [, , ownerId] = interaction.customId.split(':');
  const problem = check(interaction, ownerId);
  if (problem) return interaction.reply(ephemeral(problem));
  const userLimit = parseLimit(interaction.fields.getTextInputValue('limite'));
  if (userLimit === null) return interaction.reply(ephemeral(`🔢 O limite tem que ser um número de 1 a ${MAX_LIMIT} (ou vazio para sem limite).`));
  const name = interaction.fields.getTextInputValue('nome').replace(/\s+/g, ' ').trim();
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const ch = await create(interaction.member, interaction.member.voice.channel, { name, userLimit });
  await dropPrompt(interaction.guildId, ownerId);
  return interaction.editReply(ch
    ? `✅ Call **${ch.name}** criada${userLimit ? ` (até ${userLimit} pessoas)` : ''}! Já te levei para lá.`
    : '❌ Não consegui criar a call. Avise a equipe.');
}

/** Ao ligar: apaga as calls temporárias que ficaram vazias enquanto o bot estava desligado. */
async function sweep(client) {
  for (const guild of client.guilds.cache.values()) {
    for (const id of Object.keys(calls(guild.id))) await dropIfEmpty(guild, id);
  }
}

module.exports = { onVoiceState, onButton, onModal, sweep, parseLimit };
