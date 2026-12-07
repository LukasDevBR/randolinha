// Mantém o Randolinha 24/7 na call "⚡ Trabalhando" de cada servidor (criada pelo /setup).
// O bot entra mudo e surdo: não ouve nem grava ninguém, só fica lá.
// Se a biblioteca de voz não carregar (Node antigo, por exemplo), o bot segue funcionando sem a call.
let voice = null;
try { voice = require('@discordjs/voice'); } catch (e) { console.warn('[voz] biblioteca de voz indisponível: ' + e.message); }
const { joinVoiceChannel, getVoiceConnection, VoiceConnectionStatus, entersState } = voice || {};
const { ChannelType, PermissionFlagsBits: P } = require('discord.js');
const { getConfig } = require('./config');

const CHECK_EVERY = 5 * 60 * 1000; // confere todas as calls a cada 5 minutos

/** Entra (ou continua) na call de trabalho do servidor. */
function keep(guild) {
  if (!voice) return;
  const id = getConfig(guild.id).botVoiceChannelId;
  const ch = id && guild.channels.cache.get(id);
  const current = getVoiceConnection(guild.id);
  if (!ch || ch.type !== ChannelType.GuildVoice || !ch.permissionsFor(guild.members.me)?.has([P.ViewChannel, P.Connect])) {
    current?.destroy();
    return;
  }
  if (current && current.joinConfig.channelId === ch.id && current.state.status !== VoiceConnectionStatus.Destroyed) return;
  current?.destroy();

  const conn = joinVoiceChannel({ channelId: ch.id, guildId: guild.id, adapterCreator: guild.voiceAdapterCreator, selfDeaf: true, selfMute: true });
  conn.on('error', (e) => console.warn(`[voz] ${guild.name}: ${e.message}`));
  // Caiu (ou alguém tirou o bot da call): tenta voltar sozinho; se não der, a checagem periódica refaz.
  conn.on(VoiceConnectionStatus.Disconnected, async () => {
    try {
      await Promise.race([entersState(conn, VoiceConnectionStatus.Signalling, 5000), entersState(conn, VoiceConnectionStatus.Connecting, 5000)]);
    } catch {
      conn.destroy();
      setTimeout(() => keep(guild), 15000).unref();
    }
  });
}

function keepAll(client) {
  for (const guild of client.guilds.cache.values()) {
    try { keep(guild); } catch (e) { console.warn(`[voz] ${guild.name}: ${e.message}`); }
  }
}

function start(client) {
  keepAll(client);
  setInterval(() => keepAll(client), CHECK_EVERY).unref();
}

module.exports = { start, keep };
