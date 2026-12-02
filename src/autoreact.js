// Reações automáticas: em canais escolhidos, o Randolinha reage em toda mensagem que tiver mídia
// (foto, vídeo, arquivo, figurinha ou link). Mensagem só de texto não ganha reação.
const { PermissionFlagsBits } = require('discord.js');
const { getConfig } = require('./config');

const DEFAULT_EMOJIS = ['🔥', '😂'];
const MAX_EMOJIS = 5;
const MAX_CHANNELS = 20;
const URL_RE = /https?:\/\/\S+/i;
const CUSTOM_RE = /<a?:\w{2,32}:(\d{17,20})>/g;
const UNICODE_RE = /\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic}|\p{Emoji_Modifier})*|[\u{1F1E6}-\u{1F1FF}]{2}/gu;

/** Extrai até 5 emojis de um texto ("🔥 😂 <:pog:123>"). Emoji personalizado só vale se for deste servidor. */
function parseEmojis(text, guild) {
  const found = [];
  for (const m of String(text).matchAll(CUSTOM_RE)) {
    if (guild.emojis.cache.has(m[1])) found.push({ i: m.index, v: m[0] });
  }
  const noCustom = String(text).replace(CUSTOM_RE, (s) => ' '.repeat(s.length));
  for (const m of noCustom.matchAll(UNICODE_RE)) found.push({ i: m.index, v: m[0] });
  return [...new Set(found.sort((a, b) => a.i - b.i).map((f) => f.v))].slice(0, MAX_EMOJIS);
}

function hasMedia(message) {
  return message.attachments.size > 0 || message.stickers.size > 0 || message.embeds.length > 0 || URL_RE.test(message.content);
}

const lastReact = new Map(); // canal:usuário -> horário
setInterval(() => { const now = Date.now(); for (const [k, t] of lastReact) if (now - t > 60 * 1000) lastReact.delete(k); }, 5 * 60 * 1000).unref();

async function onMessage(message) {
  if (!message.inGuild() || message.author.bot || message.webhookId || message.system) return;
  const emojis = getConfig(message.guildId).autoReact[message.channelId];
  if (!emojis?.length || !hasMedia(message)) return;
  const key = `${message.channelId}:${message.author.id}`;
  if (Date.now() - (lastReact.get(key) || 0) < 3000) return;
  lastReact.set(key, Date.now());
  const perms = message.channel.permissionsFor(message.guild.members.me);
  if (!perms?.has([PermissionFlagsBits.AddReactions, PermissionFlagsBits.ReadMessageHistory])) return;
  for (const e of emojis) {
    const ok = await message.react(e).then(() => true).catch(() => false);
    if (!ok) break; // mensagem apagada ou emoji inválido: para por aqui
  }
}

module.exports = { onMessage, parseEmojis, DEFAULT_EMOJIS, MAX_CHANNELS };
