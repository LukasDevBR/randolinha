// /setup: monta o servidor completo do Randolinha (sem duplicar o que já existe) e salva a configuração.
// Ordem das categorias: Recepção, Atendimento, Equipe, Chat Geral, Mídia, Moderação, Canais de Voz, Anti-raid.
const { ChannelType, EmbedBuilder, PermissionFlagsBits: P } = require('discord.js');
const { getConfig, setConfig, OWNER_TAG } = require('./config');
const { formPanelMessage } = require('./forms');
const { ticketPanelMessage } = require('./tickets');
const { trapWarningMessage } = require('./antiraid');

/** Permissões que o Randolinha precisa (as mesmas do link de convite). */
const REQUIRED_PERMISSIONS = [
  ['ViewChannel', 'Ver canais'],
  ['SendMessages', 'Enviar mensagens'],
  ['EmbedLinks', 'Inserir links'],
  ['AttachFiles', 'Anexar arquivos'],
  ['ReadMessageHistory', 'Ler histórico de mensagens'],
  ['ManageChannels', 'Gerenciar canais'],
  ['ManageRoles', 'Gerenciar cargos'],
  ['ManageNicknames', 'Gerenciar apelidos'],
  ['ManageMessages', 'Gerenciar mensagens'],
  ['AddReactions', 'Adicionar reações'],
  ['BanMembers', 'Banir membros'],
  ['ModerateMembers', 'Castigar membros'],
  ['KickMembers', 'Expulsar membros'],
  ['ViewAuditLog', 'Ver registro de auditoria'],
];

const FOOTER = 'Randolinha ⚡';
const SLOWMODE = 5; // segundos, nos canais de mídia

function missingPermissions(guild) {
  const me = guild.members.me;
  return REQUIRED_PERMISSIONS.filter(([flag]) => !me.permissions.has(P[flag])).map(([, label]) => label);
}

/** "🗣️ Resenha" -> "resenha", "CHAT GERAL" -> "chatgeral", "mídia📸" -> "midia". */
const norm = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

// ===== Mensagens publicadas pelo setup =====

async function creatorMention(guild) {
  const app = await guild.client.application?.fetch().catch(() => null);
  const id = app?.owner?.ownerId || app?.owner?.id;
  return id ? `<@${id}>` : `**${OWNER_TAG}**`;
}

const footer = (guild) => ({ text: `${FOOTER} • ${guild.name}`.slice(0, 2048) });

function generalMessage(guild, cfg, creator) {
  const fields = [];
  if (cfg.formChannelId) fields.push({ name: '📥 Chegou agora?', value: `Preenche o formulário em <#${cfg.formChannelId}> pra liberar teu acesso. A equipe analisa e te aprova rapidinho.` });
  if (cfg.ticketPanelChannelId) fields.push({ name: '🎫 Precisa de ajuda?', value: `Abre um ticket em <#${cfg.ticketPanelChannelId}> (Ajuda, Compras ou Outros) que alguém da equipe te atende.` });
  fields.push(
    { name: '📜 Regras rápidas', value: '• Sem desrespeito, spam ou divulgação\n• 3 advertências = **ban**\n• Não escreva no canal anti-raid 🚨 (expulsão automática)' },
    { name: '🛠️ Quem me criou', value: `Fui feito pelo ${creator} (kn). Qualquer ideia ou bug, chama ele!` },
  );
  return {
    embeds: [new EmbedBuilder().setColor(0x22d3ee).setTitle(`⚡ Bem-vindo ao ${guild.name}!`.slice(0, 256))
      .setDescription('E aí, galera! Eu sou o **Randolinha** ⚡, o bot oficial do servidor.\n\nAqui é o canal **geral**: chega mais, troca ideia, zoa e faz amizade. Só respeita todo mundo que tá tudo certo. 🍺')
      .addFields(fields).setFooter(footer(guild))],
    allowedMentions: { parse: [] },
  };
}

const simpleEmbed = (color, title, description) => (guild) => ({
  embeds: [new EmbedBuilder().setColor(color).setTitle(title).setDescription(description).setFooter(footer(guild))],
  allowedMentions: { parse: [] },
});

function staffCommandsMessage(guild) {
  return {
    embeds: [new EmbedBuilder().setColor(0x5865f2).setTitle('🛠️ Canal de comandos da equipe')
      .setDescription('Use os comandos do Randolinha aqui. Só a **equipe** e o **dono** veem este canal.')
      .addFields(
        { name: '🛡️ Moderação', value: '`/upar` • `/rebaixar` • `/adv` (3ª = ban) • `/tirar-adv` • `/advertencias` • `/castigo` • `/limpar`' },
        { name: '🎫 Tickets e pontos', value: '`/fechar-ticket` • `/pontos` • `/ranking-pontos` • `/ajustar-pontos` (admins)' },
        { name: '⚙️ Configuração (gerenciar servidor)', value: '`/setup` • `/configurar ver | canais | cargos | niveis | regras | reacoes | texto`\n`/painel-formulario` • `/painel-tickets`' },
        { name: '⚡ Outros', value: '`/ajuda` • `/sobre`' },
      ).setFooter(footer(guild))],
    allowedMentions: { parse: [] },
  };
}

const RULES_MEDIA = '• Nada de conteúdo +18, gore ou ofensivo\n• Sem divulgação de outros servidores';

// ===== Setup =====

async function runSetup(guild) {
  const missing = missingPermissions(guild);
  if (missing.length) return { ok: false, message: `Me falta permissão para fazer o setup: **${missing.join(', ')}**. Dê essas permissões ao meu cargo e tente de novo.` };

  const log = [];
  const me = guild.members.me;
  const old = getConfig(guild.id);
  await guild.roles.fetch();
  const channels = await guild.channels.fetch();

  const role = async (name, opts = {}, configuredId) => {
    if (configuredId && guild.roles.cache.has(configuredId)) return configuredId;
    const found = guild.roles.cache.find((r) => r.name === name && !r.managed);
    if (found) return found.id;
    const created = await guild.roles.create({ name, reason: 'Setup do Randolinha', ...opts });
    log.push(`➕ cargo @${name}`);
    return created.id;
  };
  const memberRole = await role('Membro', {}, old.memberRoleId);
  const staffRole = await role('Equipe', { hoist: true }, old.staffRoleId);
  const warn1 = await role('1.adv', { color: 0xf0b232 }, old.warn1RoleId);
  const warn2 = await role('2.adv', { color: 0xe67e22 }, old.warn2RoleId);
  // "Dono" = cargo mais alto da escada de níveis (se configurado); também vê o canal de comandos.
  const bossRole = old.rankRoleIds.filter((id) => guild.roles.cache.has(id)).at(-1);

  const READ = [P.ViewChannel, P.ReadMessageHistory];
  const NO_TALK = [P.SendMessages, P.SendMessagesInThreads, P.CreatePublicThreads, P.CreatePrivateThreads];
  const TALK = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.EmbedLinks, P.AttachFiles];
  const botOw = { id: me.id, allow: [...TALK, P.ManageChannels, P.ManageMessages, P.ManageRoles, P.AddReactions] };
  const ow = (id, allow = [], deny = []) => ({ id, allow, deny });
  const everyone = guild.roles.everyone.id;

  /**
   * Acha ou cria um canal. Reaproveita primeiro o que já está configurado, depois um canal do mesmo tipo
   * com o mesmo nome (ignorando emojis, acentos e maiúsculas), em qualquer categoria. Assim rodar o
   * /setup de novo, ou num servidor já montado à mão, não duplica nada.
   */
  const channel = async (name, type, overwrites, parent, { aliases = [], configuredId, ...extra } = {}) => {
    if (configuredId) {
      const c = channels.get(configuredId);
      if (c && c.type === type) return c.id;
    }
    const names = [name, ...aliases].map(norm);
    const found = channels.find((c) => c && c.type === type && names.includes(norm(c.name)));
    if (found) return found.id;
    const created = await guild.channels.create({ name, type, parent: parent || undefined, permissionOverwrites: [...overwrites, botOw], reason: 'Setup do Randolinha', ...extra });
    channels.set(created.id, created);
    log.push(`➕ ${type === ChannelType.GuildCategory ? 'categoria ' : type === ChannelType.GuildVoice ? 'voz 🔊 ' : 'canal #'}${name}`);
    return created.id;
  };
  const parentOf = (id) => (id && channels.get(id)?.parentId) || undefined;
  const T = ChannelType.GuildText;
  const V = ChannelType.GuildVoice;
  const CAT = ChannelType.GuildCategory;

  const publicRead = [ow(everyone, READ, NO_TALK)];
  const hidden = ow(everyone, [], [P.ViewChannel]);
  const staffOnly = [hidden, ow(staffRole, TALK)];
  const membersTalk = [hidden, ow(memberRole, TALK), ow(staffRole, TALK)];
  const membersVoice = [hidden, ow(memberRole, READ), ow(staffRole, READ)];
  const modOw = [hidden, ow(memberRole, READ, NO_TALK), ow(staffRole, TALK)];

  // 1. Recepção
  const recep = await channel('📥 Recepção', CAT, publicRead, null, { configuredId: parentOf(old.welcomeChannelId) });
  const welcome = await channel('boas-vindas', T, publicRead, recep, { configuredId: old.welcomeChannelId });
  const form = await channel('entrada', T, publicRead, recep, { configuredId: old.formChannelId });
  const goodbye = await channel('volte-sempre', T, publicRead, recep, { configuredId: old.goodbyeChannelId });

  // 2. Atendimento
  const atend = await channel('🎫 Atendimento', CAT, [hidden], null, { configuredId: old.ticketCategoryId });
  const ticketPanel = await channel('abrir-ticket', T, publicRead, atend, { configuredId: old.ticketPanelChannelId });

  // 3. Equipe (com o canal de comandos: só equipe e dono)
  const equipeCat = await channel('🛡️ Equipe', CAT, staffOnly, null, { configuredId: parentOf(old.reviewChannelId) });
  const review = await channel('análise-de-membros', T, staffOnly, equipeCat, { configuredId: old.reviewChannelId });
  const cmdOw = [...staffOnly, ...(bossRole && bossRole !== staffRole ? [ow(bossRole, TALK)] : [])];
  const commands = await channel('comandos-staff', T, cmdOw, equipeCat, { configuredId: old.commandsChannelId });

  // 4. Chat Geral
  const chatCat = await channel('💬 Chat Geral', CAT, membersTalk, null, { configuredId: parentOf(old.generalChannelId) });
  const general = await channel('geral', T, membersTalk, chatCat, { aliases: ['chat', 'general'], configuredId: old.generalChannelId });

  // 5. Mídia (com reações automáticas)
  const mediaCat = await channel('📸 Mídia', CAT, membersTalk);
  const media = await channel('mídia📸', T, membersTalk, mediaCat, { rateLimitPerUser: SLOWMODE, topic: '📸 Fotos, vídeos e prints! Memes vão no #memes, clipes de jogo no #clipes.' });
  const memes = await channel('memes😂', T, membersTalk, mediaCat, { rateLimitPerUser: SLOWMODE, topic: '😂 Memes, figurinhas e zoeira. Rir é obrigatório.' });
  const clips = await channel('clipes🎮', T, membersTalk, mediaCat, { rateLimitPerUser: SLOWMODE, topic: '🎮 Clipes de jogo, jogadas insanas e highlights.' });

  // 6. Moderação
  const modCat = await channel('⚖️ Moderação', CAT, modOw, null, { configuredId: parentOf(old.banLogChannelId) });
  const rankLog = await channel('ups-e-rebaixamentos', T, modOw, modCat, { configuredId: old.rankLogChannelId });
  const warnLog = await channel('advertências', T, modOw, modCat, { configuredId: old.warnLogChannelId });
  const banLog = await channel('banidos', T, modOw, modCat, { configuredId: old.banLogChannelId });
  const pointsLog = await channel('ranking-de-pontos', T, modOw, modCat, { configuredId: old.pointsChannelId });

  // 7. Canais de Voz
  const voiceCat = await channel('🔊 Canais de Voz', CAT, membersVoice);
  for (const [name, userLimit] of [['🗣️ Resenha', 10], ['💞 Casal 1', 2], ['💞 Casal 2', 2], ['💞 Casal 3', 2], ['🎮 Jogando 1', 5], ['🎮 Jogando 2', 5], ['🎮 Jogando 3', 5]]) {
    await channel(name, V, membersVoice, voiceCat, { userLimit });
  }

  // 8. Anti-raid: canal aberto a todos de propósito (é uma armadilha).
  const raidCat = await channel('🚨 Anti-raid', CAT, [], null, { aliases: ['ant-raid'], configuredId: parentOf(old.raidTrapChannelId) });
  const raidTrap = await channel('não-escreva-aqui', T, [], raidCat, { configuredId: old.raidTrapChannelId, topic: '🚨 NÃO ESCREVA AQUI: quem mandar mensagem neste canal é expulso automaticamente.' });

  // Ordem das categorias (as outras categorias do servidor ficam depois).
  const ours = [...new Set([recep, atend, equipeCat, chatCat, mediaCat, modCat, voiceCat, raidCat])];
  const others = [...channels.values()].filter((c) => c && c.type === CAT && !ours.includes(c.id)).sort((a, b) => a.rawPosition - b.rawPosition).map((c) => c.id);
  await guild.channels.setPositions([...ours, ...others].map((id, position) => ({ channel: id, position })))
    .catch((e) => log.push(`⚠️ não consegui ordenar as categorias: ${e.message}`));

  const autoReact = { ...old.autoReact };
  for (const [id, list] of [[media, ['🔥', '😍']], [memes, ['😂', '💀']], [clips, ['🔥', '🐐']]]) if (!autoReact[id]) autoReact[id] = list;

  setConfig(guild.id, {
    welcomeChannelId: welcome,
    goodbyeChannelId: goodbye,
    formChannelId: form,
    reviewChannelId: review,
    ticketPanelChannelId: ticketPanel,
    ticketCategoryId: atend,
    memberRoleId: memberRole,
    staffRoleId: staffRole,
    warn1RoleId: warn1,
    warn2RoleId: warn2,
    rankLogChannelId: rankLog,
    warnLogChannelId: warnLog,
    banLogChannelId: banLog,
    pointsChannelId: pointsLog,
    raidTrapChannelId: raidTrap,
    generalChannelId: general,
    commandsChannelId: commands,
    autoReact,
  });
  const cfg = getConfig(guild.id);
  const creator = await creatorMention(guild);

  // Painéis e textos (só publica se o Randolinha ainda não tiver mensagem no canal).
  const posts = [
    [form, formPanelMessage, 'painel do formulário'],
    [ticketPanel, ticketPanelMessage, 'painel de tickets'],
    [commands, staffCommandsMessage, 'lista de comandos da equipe', true],
    [general, (g) => generalMessage(g, cfg, creator), 'boas-vindas do #geral', true],
    [media, simpleEmbed(0xa855f7, '📸 Canal de mídia', `Aqui é o lugar das **fotos, vídeos, memes, prints e clipes**! ⚡\n\n${RULES_MEDIA}\n• Bate-papo vai lá no <#${general}>`), 'regras do #mídia', true],
    [memes, simpleEmbed(0xf0b232, '😂 Canal de memes', `Solta os **memes, figurinhas e zoeiras** aqui! ⚡\n\n• Zoeira sim, ofensa não\n${RULES_MEDIA}\n• Bate-papo vai lá no <#${general}>`), 'regras do #memes', true],
    [clips, simpleEmbed(0x22d3ee, '🎮 Canal de clipes', `Mostra aqui teus **clipes de jogo, jogadas insanas e highlights**! ⚡\n\n• Vídeo grande? Manda link (YouTube, Medal, Twitch…)\n${RULES_MEDIA}\n• Conversa longa vai no <#${general}>`), 'regras do #clipes', true],
    [raidTrap, trapWarningMessage, 'aviso anti-raid', true],
  ];
  for (const [id, build, label, pin] of posts) {
    const ch = await guild.channels.fetch(id).catch(() => null);
    if (!ch?.isTextBased()) continue;
    const recent = await ch.messages.fetch({ limit: 10 }).catch(() => null);
    if (recent?.some((m) => m.author.id === me.id)) continue;
    const msg = await ch.send(build(guild)).catch((e) => { log.push(`⚠️ não consegui publicar em <#${id}>: ${e.message}`); return null; });
    if (!msg) continue;
    if (pin) await msg.pin().catch(() => {});
    log.push(`📌 ${label} publicado`);
  }

  const tips = [];
  if (me.roles.highest.comparePositionTo(guild.roles.cache.get(memberRole)) <= 0) {
    tips.push('⚠️ Suba o cargo do **Randolinha** para cima de **Membro** e **Equipe** em Configurações do servidor > Cargos, senão não consigo dar cargos.');
  }
  if (!cfg.rankRoleIds.length) tips.push('ℹ️ Para usar **/upar**, **/rebaixar** e os **tickets com pontos**, defina os níveis de cargo com `/configurar niveis`.');
  tips.push(`ℹ️ Use os comandos em <#${commands}>: só a equipe e o dono veem esse canal.`);
  tips.push('ℹ️ Chat, mídia e voz são só para quem tem **Membro**: quem entra precisa ser aprovado no formulário.');

  return {
    ok: true,
    message: `✅ **Setup concluído!**\n${log.length ? log.join('\n') : 'Tudo já existia; só atualizei a configuração.'}\n\n${tips.join('\n')}`,
  };
}

module.exports = { runSetup, missingPermissions, REQUIRED_PERMISSIONS };
