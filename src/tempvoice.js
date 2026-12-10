// Calls temporárias: quem entra em "➕ Criar call" ganha uma call só sua, que some quando esvazia.
// O dono da call pode mudar nome e limite e desconectar gente dela (pelas opções normais do Discord).
const { ChannelType, PermissionFlagsBits: P, OverwriteType } = require('discord.js');
const db = require('./db');
const { getConfig } = require('./config');

const CREATE_COOLDOWN = 10 * 1000;
const MAX_CALLS = 25; // por servidor
const lastCreate = new Map();
const calls = (guildId) => (db.guild(guildId).tempCalls ||= {}); // canalId -> dono

/** Apaga a call temporária se não tiver mais ninguém (bots não contam). */
async function dropIfEmpty(guild, id) {
  const list = calls(guild.id);
  const ch = guild.channels.cache.get(id);
  if (ch && ch.members.some((m) => !m.user.bot)) return;
  if (ch && !(await ch.delete('Call temporária vazia').then(() => true).catch(() => false))) return;
  delete list[id];
  db.save();
}

async function create(member, hub) {
  const guild = member.guild;
  const me = guild.members.me;
  const ownerPerms = [P.ViewChannel, P.Connect, P.Speak, P.Stream, P.ManageChannels, P.MoveMembers].filter((p) => me.permissions.has(p));
  const overwrites = [...(hub.parent?.permissionOverwrites.cache.values() || [])]
    .filter((o) => o.id !== member.id)
    .map((o) => ({ id: o.id, type: o.type, allow: o.allow, deny: o.deny }));
  overwrites.push({ id: member.id, type: OverwriteType.Member, allow: ownerPerms });
  const ch = await guild.channels.create({
    name: `🔊 Call de ${member.displayName}`.slice(0, 100),
    type: ChannelType.GuildVoice,
    parent: hub.parentId || undefined,
    permissionOverwrites: overwrites,
    reason: `Call temporária de ${member.user.tag}`,
  }).catch((e) => { console.warn(`[calls] ${guild.name}: ${e.message}`); return null; });
  if (!ch) return;
  calls(guild.id)[ch.id] = member.id;
  db.save();
  await member.voice.setChannel(ch).catch(() => dropIfEmpty(guild, ch.id));
}

async function onVoiceState(oldState, newState) {
  const guild = newState.guild;
  if (oldState.channelId && oldState.channelId !== newState.channelId && calls(guild.id)[oldState.channelId]) {
    await dropIfEmpty(guild, oldState.channelId);
  }
  const hubId = getConfig(guild.id).createCallChannelId;
  const member = newState.member;
  if (!hubId || newState.channelId !== hubId || oldState.channelId === hubId || !member || member.user.bot) return;

  // Já tem uma call aberta? Volta para ela em vez de criar outra.
  const own = Object.entries(calls(guild.id)).find(([id, owner]) => owner === member.id && guild.channels.cache.has(id));
  if (own) return member.voice.setChannel(own[0]).catch(() => {});

  const key = `${guild.id}:${member.id}`;
  if (Date.now() - (lastCreate.get(key) || 0) < CREATE_COOLDOWN) return; // anti-spam: espera na call de criar
  if (Object.keys(calls(guild.id)).filter((id) => guild.channels.cache.has(id)).length >= MAX_CALLS) return; // anti-raid: limite de calls abertas por servidor
  if (lastCreate.size > 5000) lastCreate.clear(); // não deixa o mapa crescer para sempre
  lastCreate.set(key, Date.now());
  await create(member, newState.channel);
}

/** Ao ligar: apaga as calls temporárias que ficaram vazias enquanto o bot estava desligado. */
async function sweep(client) {
  for (const guild of client.guilds.cache.values()) {
    for (const id of Object.keys(calls(guild.id))) await dropIfEmpty(guild, id);
  }
}

module.exports = { onVoiceState, sweep };
