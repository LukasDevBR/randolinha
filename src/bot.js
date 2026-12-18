// Cliente do Discord: eventos, comandos e botões. Funciona em vários servidores, cada um com sua configuração.
const {
  ActionRowBuilder,
  ActivityType,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  Client,
  EmbedBuilder,
  Events,
  GatewayIntentBits,
  MessageFlags,
  ModalBuilder,
  Partials,
  PermissionFlagsBits,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const db = require('./db');
const { BOT_NAME, OWNER_TAG, LEGAL_URL, SITE_URL, DEFAULT_TEXTS, RANK_SLOTS, getConfig, setConfig, render } = require('./config');
const forms = require('./forms');
const tickets = require('./tickets');
const moderation = require('./moderation');
const points = require('./points');
const antiraid = require('./antiraid');
const autoreact = require('./autoreact');
const voicekeeper = require('./voicekeeper');
const heartbeat = require('./heartbeat');
const levels = require('./levels');
const tempvoice = require('./tempvoice');
const loja = require('./loja');
const { runSetup, REQUIRED_PERMISSIONS, catalogStatus } = require('./setup');

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildModeration, GatewayIntentBits.GuildVoiceStates, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
  partials: [Partials.GuildMember, Partials.User],
  // Segurança: por padrão o bot só menciona usuários. Nada de @everyone/@here/cargos vindos de texto digitado
  // por membros (ex.: nome do formulário). Onde precisa pingar a Equipe, a mensagem libera o cargo explicitamente.
  allowedMentions: { parse: ['users'], repliedUser: false },
});

// ===== Bio / sobre =====
const BIO =
  `Oi! Eu sou o **${BOT_NAME}** e ajudo a cuidar do seu servidor: entrada de membros, tickets, ` +
  'moderação, níveis e calls.';

function inviteUrl() {
  const perms = REQUIRED_PERMISSIONS.reduce((acc, [flag]) => acc | PermissionFlagsBits[flag], 0n);
  return `https://discord.com/oauth2/authorize?client_id=${client.user.id}&permissions=${perms}&scope=bot+applications.commands`;
}

// ===== Comandos =====
const MANAGE = PermissionFlagsBits.ManageGuild;
const userOpt = (name, desc, required = true) => (o) => o.setName(name).setDescription(desc).setRequired(required);

const TEXT_CHOICES = [
  { name: 'Boas-vindas', value: 'welcome' },
  { name: 'Volte sempre', value: 'goodbye' },
  { name: 'Formulário aprovado', value: 'approved' },
  { name: 'Formulário recusado', value: 'rejected' },
  { name: 'Idade abaixo do mínimo', value: 'underage' },
];

const textChannel = (o, name, desc) =>
  o.addChannelOption((c) => c.setName(name).setDescription(desc).addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement));

const commands = [
  new SlashCommandBuilder().setName('ajuda').setDescription('Lista os comandos do Synux'),
  new SlashCommandBuilder().setName('sobre').setDescription('Quem é o Synux, o que ele faz e quem o criou'),
  new SlashCommandBuilder()
    .setName('setup').setDescription('Cria automaticamente os canais e cargos do Synux neste servidor').setDefaultMemberPermissions(MANAGE)
    .addStringOption((o) => o.setName('modo').setDescription('Padrão: atualizar o servidor')
      .addChoices(
        { name: 'Atualizar servidor (cria o que falta e tira o que saiu)', value: 'atualizar' },
        { name: 'Escolher canais (cria só os que você marcar)', value: 'escolher' },
        { name: 'Apagar TODOS os canais e criar de novo (só o dono)', value: 'zero' },
      )),
  new SlashCommandBuilder()
    .setName('configurar')
    .setDescription('Configura o Synux neste servidor')
    .setDefaultMemberPermissions(MANAGE)
    .addSubcommand((s) => s.setName('ver').setDescription('Mostra a configuração atual'))
    .addSubcommand((s) => {
      s.setName('canais').setDescription('Escolhe os canais (só muda os que você preencher)');
      textChannel(s, 'boas-vindas', 'Canal de boas-vindas');
      textChannel(s, 'volte-sempre', 'Canal de volte sempre');
      textChannel(s, 'formulario', 'Canal com o botão do formulário');
      textChannel(s, 'analise', 'Canal privado onde a equipe analisa formulários');
      textChannel(s, 'painel-tickets', 'Canal com o menu de tickets');
      s.addChannelOption((c) => c.setName('categoria-tickets').setDescription('Categoria onde os tickets são criados').addChannelTypes(ChannelType.GuildCategory));
      textChannel(s, 'ups', 'Canal de ups e rebaixamentos');
      textChannel(s, 'advertencias', 'Canal de advertências');
      textChannel(s, 'banidos', 'Canal de banidos');
      textChannel(s, 'ranking', 'Canal do ranking semanal de pontos');
      textChannel(s, 'anti-raid', 'Canal-armadilha: quem escrever nele é expulso na hora');
      return s;
    })
    .addSubcommand((s) =>
      s.setName('cargos').setDescription('Escolhe os cargos (só muda os que você preencher)')
        .addRoleOption((o) => o.setName('membro').setDescription('Cargo dado a quem é aprovado no formulário'))
        .addRoleOption((o) => o.setName('equipe').setDescription('Cargo da equipe (analisa formulários, tickets e moderação)'))
        .addRoleOption((o) => o.setName('adv1').setDescription('Cargo da 1ª advertência'))
        .addRoleOption((o) => o.setName('adv2').setDescription('Cargo da 2ª advertência')))
    .addSubcommand((s) => {
      s.setName('niveis').setDescription('Define a escada de cargos do /upar e /rebaixar, do mais baixo ao mais alto');
      for (let i = 1; i <= RANK_SLOTS; i++) s.addRoleOption((o) => o.setName(`nivel${i}`).setDescription(`Nível ${i}${i === 1 ? ' (o mais baixo)' : ''}`).setRequired(i === 1));
      return s;
    })
    .addSubcommand((s) =>
      s.setName('regras').setDescription('Idade mínima, pontos e apelido')
        .addIntegerOption((o) => o.setName('idade-minima').setDescription('Idade mínima do formulário').setMinValue(1).setMaxValue(99))
        .addIntegerOption((o) => o.setName('pontos-por-ticket').setDescription('Pontos por ticket reivindicado').setMinValue(1).setMaxValue(1000))
        .addIntegerOption((o) => o.setName('meta-semanal').setDescription('Meta de pontos por semana').setMinValue(1).setMaxValue(100000))
        .addBooleanOption((o) => o.setName('trocar-apelido').setDescription('Ao aprovar, trocar o apelido para o nome do formulário')))
    .addSubcommand((s) =>
      s.setName('reacoes').setDescription('Reações automáticas em fotos, vídeos, memes e links de um canal')
        .addChannelOption((c) => c.setName('canal').setDescription('Canal').setRequired(true).addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
        .addStringOption((o) => o.setName('emojis').setDescription('Até 5 emojis separados por espaço (padrão: 🔥 😂)').setMaxLength(200))
        .addBooleanOption((o) => o.setName('desligar').setDescription('Desliga as reações automáticas neste canal')))
    .addSubcommand((s) =>
      s.setName('texto').setDescription('Edita uma das mensagens automáticas')
        .addStringOption((o) => o.setName('mensagem').setDescription('Qual mensagem').setRequired(true).addChoices(...TEXT_CHOICES))),
  new SlashCommandBuilder().setName('painel-formulario').setDescription('Publica neste canal o botão do formulário de entrada').setDefaultMemberPermissions(MANAGE),
  new SlashCommandBuilder().setName('painel-tickets').setDescription('Publica neste canal o menu para abrir tickets').setDefaultMemberPermissions(MANAGE),
  new SlashCommandBuilder().setName('fechar-ticket').setDescription('Encerra o ticket deste canal (equipe ou quem reivindicou)'),
  new SlashCommandBuilder()
    .setName('upar').setDescription('Sobe o membro para o próximo cargo (equipe)')
    .addUserOption(userOpt('membro', 'Quem vai ser upado'))
    .addStringOption((o) => o.setName('motivo').setDescription('Motivo do up').setMaxLength(500)),
  new SlashCommandBuilder()
    .setName('rebaixar').setDescription('Desce o membro para o cargo anterior (equipe)')
    .addUserOption(userOpt('membro', 'Quem vai ser rebaixado'))
    .addStringOption((o) => o.setName('motivo').setDescription('Motivo do rebaixamento').setMaxLength(500)),
  new SlashCommandBuilder()
    .setName('adv').setDescription('Dá uma advertência. Na 3ª o membro é banido (equipe)')
    .addUserOption(userOpt('membro', 'Quem vai receber a advertência'))
    .addStringOption((o) => o.setName('motivo').setDescription('Motivo da advertência').setRequired(true).setMaxLength(500)),
  new SlashCommandBuilder().setName('tirar-adv').setDescription('Remove a última advertência do membro (equipe)').addUserOption(userOpt('membro', 'De quem tirar')),
  new SlashCommandBuilder().setName('advertencias').setDescription('Mostra as advertências de um membro (equipe)').addUserOption(userOpt('membro', 'Membro')),
  new SlashCommandBuilder()
    .setName('castigo').setDescription('Deixa o membro sem falar por um tempo (equipe)')
    .addUserOption(userOpt('membro', 'Quem vai ficar de castigo'))
    .addIntegerOption((o) => o.setName('minutos').setDescription('Duração em minutos (0 tira o castigo)').setRequired(true).setMinValue(0).setMaxValue(40320))
    .addStringOption((o) => o.setName('motivo').setDescription('Motivo').setMaxLength(500)),
  new SlashCommandBuilder()
    .setName('limpar').setDescription('Apaga mensagens recentes deste canal (até 100)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .addIntegerOption((o) => o.setName('quantidade').setDescription('Quantas mensagens apagar').setRequired(true).setMinValue(1).setMaxValue(100)),
  new SlashCommandBuilder().setName('pontos').setDescription('Mostra os pontos da semana').addUserOption(userOpt('membro', 'De quem (padrão: você)', false)),
  new SlashCommandBuilder().setName('ranking-pontos').setDescription('Mostra o ranking de pontos da semana'),
  new SlashCommandBuilder().setName('perfil').setDescription('Mostra nível, XP e tempo em call').addUserOption(userOpt('membro', 'De quem (padrão: você)', false)),
  new SlashCommandBuilder().setName('ranking-xp').setDescription('Mostra quem tem mais XP no servidor'),
  new SlashCommandBuilder()
    .setName('ajustar-pontos').setDescription('Adiciona ou remove pontos de alguém (administradores)')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addUserOption(userOpt('membro', 'Membro'))
    .addIntegerOption((o) => o.setName('quantidade').setDescription('Ex.: 10 para dar, -10 para tirar').setRequired(true).setMinValue(-1000).setMaxValue(1000))
    .addStringOption((o) => o.setName('motivo').setDescription('Motivo do ajuste').setRequired(true).setMaxLength(200)),
  new SlashCommandBuilder()
    .setName('loja').setDescription('Loja com Pix: produtos, estoque e vendas')
    .addSubcommand((s) => s.setName('conectar').setDescription('Conecta a conta do Mercado Pago que recebe as vendas (administradores)'))
    .addSubcommand((s) => s.setName('desconectar').setDescription('Desconecta a conta do Mercado Pago (administradores)'))
    .addSubcommand((s) => s.setName('produto-criar').setDescription('Cria um produto (equipe)')
      .addStringOption((o) => o.setName('nome').setDescription('Nome do produto').setRequired(true).setMaxLength(80))
      .addStringOption((o) => o.setName('preco').setDescription('Preço em reais, ex.: 15 ou 15,90').setRequired(true).setMaxLength(12))
      .addStringOption((o) => o.setName('descricao').setDescription('Uma linha sobre o produto').setMaxLength(200)))
    .addSubcommand((s) => s.setName('estoque').setDescription('Adiciona itens ao estoque de um produto (equipe)')
      .addIntegerOption((o) => o.setName('produto').setDescription('Produto').setRequired(true).setAutocomplete(true)))
    .addSubcommand((s) => s.setName('produto-remover').setDescription('Remove um produto e o estoque dele (equipe)')
      .addIntegerOption((o) => o.setName('produto').setDescription('Produto').setRequired(true).setAutocomplete(true)))
    .addSubcommand((s) => s.setName('produtos').setDescription('Lista os produtos, o estoque e as vendas (equipe)'))
    .addSubcommand((s) => s.setName('painel').setDescription('Publica a loja neste canal (equipe)')
      .addStringOption((o) => o.setName('titulo').setDescription('Título do painel (padrão: Produtos)').setMaxLength(100))
      .addStringOption((o) => o.setName('descricao').setDescription('Texto do painel. Use \\n para pular linha').setMaxLength(1000)))
    .addSubcommand((s) => s.setName('canal-vendas').setDescription('Canal onde cada venda é registrada (equipe)')
      .addChannelOption((c) => c.setName('canal').setDescription('Canal da equipe').setRequired(true).addChannelTypes(ChannelType.GuildText))),
].map((c) => c.setContexts?.(0) ?? c); // 0 = só em servidores (nada de DM)

// Comandos do criador do bot: registrados só no servidor de origem e conferidos pelo dono do aplicativo.
const ownerCommands = [
  new SlashCommandBuilder().setName('servidores').setDescription('Lista os servidores em que o Synux está (só o criador do bot)')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
].map((c) => c.setContexts?.(0) ?? c);

/** O usuário é o dono do aplicativo do bot (ou membro do time dele)? */
async function isBotOwner(userId) {
  const app = await client.application.fetch().catch(() => null);
  const owner = app?.owner;
  if (!owner) return false;
  return owner.members ? owner.members.has(userId) : owner.id === userId;
}

// ===== Utilidades =====
function isStaff(member) {
  if (!member) return false;
  if (member.permissions?.has(PermissionFlagsBits.Administrator)) return true;
  const { staffRoleId } = getConfig(member.guild.id);
  return !!staffRoleId && member.roles?.cache?.has(staffRoleId);
}

const canManage = (interaction) => interaction.memberPermissions?.has(MANAGE);
const reviewerOf = (user) => ({ id: user.id, name: user.username });
const ephemeral = (content) => ({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });

// Anti-spam simples: limite de uso por pessoa (e por servidor no /setup).
const cooldowns = new Map();
function onCooldown(key, ms) {
  const now = Date.now();
  const until = cooldowns.get(key) || 0;
  if (now < until) return Math.ceil((until - now) / 1000);
  cooldowns.set(key, now + ms);
  return 0;
}
setInterval(() => { const now = Date.now(); for (const [k, v] of cooldowns) if (v < now) cooldowns.delete(k); }, 10 * 60 * 1000).unref();

// ===== Ciclo de vida =====
client.once(Events.ClientReady, async (c) => {
  console.log(`[bot] ${BOT_NAME} online como ${c.user.tag} em ${c.guilds.cache.size} servidor(es)`);
  c.user.setActivity('/ajuda • cuidando dos servidores', { type: ActivityType.Watching });

  // Comandos globais (valem em todos os servidores). Remove os antigos que eram só do servidor de origem.
  await c.application.commands.set(commands.map((cmd) => cmd.toJSON()));
  const home = process.env.GUILD_ID && c.guilds.cache.get(process.env.GUILD_ID);
  if (home) await home.commands.set(ownerCommands.map((cmd) => cmd.toJSON())).catch((e) => console.warn('[bot] comandos do criador:', e.message));
  console.log('[bot] Comandos registrados.');

  for (const guild of c.guilds.cache.values()) await syncApprovedRoles(guild).catch(() => {});
  db.prune();
  setInterval(() => db.prune(), 24 * 60 * 60 * 1000).unref();
  points.startWeeklyReset(c);
  voicekeeper.start(c);
  levels.start(c);
  heartbeat.start(c);
  loja.iniciar(c);
  await tempvoice.sweep(c).catch((e) => console.warn('[calls] limpeza:', e.message));
});

client.on(Events.GuildCreate, async (guild) => {
  console.log(`[bot] Entrei no servidor ${guild.name} (${guild.id}) — ${guild.memberCount} membros`);
  const ch = guild.systemChannel;
  if (ch?.permissionsFor(guild.members.me)?.has([PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) {
    await ch.send({
      embeds: [new EmbedBuilder().setColor(0x5865f2).setTitle(`E aí, ${guild.name}!`)
        .setDescription(`${BIO}\n\nPara começar, um administrador pode usar **/setup** (cria tudo sozinho) e depois **/ajuda**.`)],
    }).catch(() => {});
  }
});

// Quando o Synux é removido de um servidor, apaga os dados dele (inclui dados pessoais dos formulários).
client.on(Events.GuildDelete, (guild) => {
  if (guild.available === false) return; // queda do Discord, não remoção
  // O servidor de origem nunca é apagado: se o Synux for removida por engano, nada se perde.
  if (guild.id === process.env.GUILD_ID) {
    console.warn(`[bot] Fui removido do servidor de origem (${guild.name}). Os dados dele foram mantidos.`);
    return;
  }
  console.log(`[bot] Saí do servidor ${guild.name} (${guild.id}). Apagando os dados dele.`);
  db.purgeGuild(guild.id);
});

// Dá o cargo de membro a quem foi aprovado mas ficou sem ele (ex.: o cargo do bot estava baixo demais).
async function syncApprovedRoles(guild) {
  const { memberRoleId } = getConfig(guild.id);
  if (!memberRoleId) return;
  if (moderation.isPrivilegedRole(guild.roles.cache.get(memberRoleId))) {
    console.warn(`[bot] ${guild.name}: o cargo de membro tem permissões de moderação; por segurança não vou distribuí-lo.`);
    return;
  }
  const userIds = new Set(db.data.forms.filter((f) => f.guildId === guild.id && f.status === 'aprovado').map((f) => f.userId));
  let fixed = 0;
  for (const userId of userIds) {
    if (forms.latestFormOf(guild.id, userId)?.status !== 'aprovado') continue;
    const member = await guild.members.fetch(userId).catch(() => null);
    if (!member || member.roles.cache.has(memberRoleId)) continue;
    try {
      await member.roles.add(memberRoleId, 'Aprovado anteriormente; cargo pendente');
      fixed++;
    } catch (e) {
      console.error(`[bot] ${guild.name}: não consegui dar o cargo de membro (${e.message}). O cargo do Synux precisa estar acima de "Membro".`);
      return;
    }
  }
  if (fixed) console.log(`[bot] ${guild.name}: cargo de membro entregue a ${fixed} aprovado(s) que estavam sem ele.`);
}

// ===== Boas-vindas (e reentrada) =====
client.on(Events.GuildMemberAdd, async (member) => {
  const cfg = getConfig(member.guild.id);

  // Quem já foi aprovado antes e voltou recebe o cargo de volta, sem novo formulário.
  const last = forms.latestFormOf(member.guild.id, member.id);
  const returning = last?.status === 'aprovado';
  if (returning && cfg.memberRoleId && !moderation.isPrivilegedRole(member.guild.roles.cache.get(cfg.memberRoleId))) {
    await member.roles.add(cfg.memberRoleId, `Reentrada: formulário #${last.id} já aprovado`).catch((e) => console.error('[bot] Erro ao devolver cargo:', e.message));
  }
  if (moderation.activeWarnings(member.guild.id, member.id).length) await moderation.syncWarnRoles(member);

  if (!cfg.welcomeChannelId) return;
  const channel = await member.guild.channels.fetch(cfg.welcomeChannelId).catch(() => null);
  if (!channel?.isTextBased()) return;
  const text = render(cfg.texts.welcome, {
    usuario: `${member}`,
    nome: member.user.username,
    servidor: member.guild.name,
    membros: member.guild.memberCount,
    canal_formulario: cfg.formChannelId ? `<#${cfg.formChannelId}>` : 'o canal do formulário',
  });
  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setAuthor({ name: 'Novo membro!', iconURL: member.guild.iconURL() || undefined })
    .setDescription(returning ? `${text}\n\nBem-vindo(a) de volta! Seu acesso foi restaurado.` : text)
    .setThumbnail(member.user.displayAvatarURL({ size: 256 }))
    .setTimestamp();
  await channel.send({ content: `${member}`, embeds: [embed] }).catch((e) => console.error('[bot] Erro nas boas-vindas:', e.message));
});

// ===== Volte sempre =====
client.on(Events.GuildMemberRemove, async (member) => {
  const cfg = getConfig(member.guild.id);
  if (!cfg.goodbyeChannelId) return;
  const channel = await member.guild.channels.fetch(cfg.goodbyeChannelId).catch(() => null);
  if (!channel?.isTextBased()) return;
  const user = member.user;
  const text = render(cfg.texts.goodbye, {
    usuario: `<@${member.id}>`,
    nome: member.nickname || user?.globalName || user?.username || 'Alguém',
    servidor: member.guild.name,
    membros: member.guild.memberCount,
  });
  const embed = new EmbedBuilder().setColor(0x80848e).setDescription(text).setTimestamp();
  if (user) embed.setThumbnail(user.displayAvatarURL({ size: 256 }));
  await channel.send({ embeds: [embed] }).catch((e) => console.error('[bot] Erro no volte sempre:', e.message));
});

client.on(Events.ChannelDelete, (channel) => tickets.onChannelDelete(channel));
client.on(Events.MessageCreate, (message) => {
  antiraid.onMessage(message).catch((e) => console.error('[antiraid] Erro:', e));
  autoreact.onMessage(message).catch((e) => console.error('[reações] Erro:', e));
  levels.onMessage(message).catch((e) => console.error('[xp] Erro:', e));
});
client.on(Events.VoiceStateUpdate, (oldState, newState) => tempvoice.onVoiceState(oldState, newState).catch((e) => console.error('[calls] Erro:', e)));
client.on(Events.GuildBanAdd, (ban) => moderation.onBan(ban).catch((e) => console.error('[mod] Erro no anúncio de ban:', e)));

// ===== Interações =====
client.on(Events.InteractionCreate, async (interaction) => {
  // Só dentro de servidores: em DM não há permissões para conferir.
  if (!interaction.inGuild() || !interaction.member) {
    if (interaction.isRepliable()) await interaction.reply(ephemeral('Use meus comandos dentro de um servidor.')).catch(() => {});
    return;
  }
  try {
    if (interaction.isAutocomplete()) return await loja.autocomplete(interaction);
    if (interaction.customId?.startsWith('loja:')) {
      const wait = onCooldown(`${interaction.user.id}:loja`, 2000);
      if (wait) return interaction.reply(ephemeral(`Calma! Espere ${wait}s.`));
      return await loja.interacao(interaction, isStaff(interaction.member));
    }
    if (interaction.isChatInputCommand()) {
      const wait = onCooldown(`${interaction.user.id}:cmd`, 2000);
      if (wait) return interaction.reply(ephemeral(`Calma! Espere ${wait}s.`));
      return await onCommand(interaction);
    }
    if (interaction.isButton()) return await onButton(interaction);
    if (interaction.isStringSelectMenu() && interaction.customId === 'ticket:open') {
      const wait = onCooldown(`${interaction.user.id}:ticket`, 10000);
      if (wait) return interaction.reply(ephemeral(`Espere ${wait}s para abrir outro ticket.`));
      return await tickets.openTicket(interaction, interaction.values[0]);
    }
    if (interaction.isStringSelectMenu() && interaction.customId === 'setup:escolher') return await createChosen(interaction, interaction.values);
    if (interaction.isModalSubmit()) return await onModal(interaction);
  } catch (err) {
    console.error('[bot] Erro na interação:', err);
    const reply = ephemeral('Algo deu errado. Tente de novo ou avise a equipe.');
    if (interaction.deferred || interaction.replied) await interaction.editReply(reply).catch(() => {});
    else await interaction.reply(reply).catch(() => {});
  }
});

async function onCommand(interaction) {
  const name = interaction.commandName;
  const guild = interaction.guild;

  switch (name) {
    case 'loja':
      return loja.comando(interaction, isStaff(interaction.member));

    case 'ajuda':
      return interaction.reply({ embeds: [helpEmbed(guild)], flags: MessageFlags.Ephemeral });

    case 'servidores': {
      if (!(await isBotOwner(interaction.user.id))) return interaction.reply(ephemeral('Só o criador do Synux pode usar este comando.'));
      const list = [...client.guilds.cache.values()].sort((a, b) => b.memberCount - a.memberCount);
      const total = list.reduce((n, g) => n + g.memberCount, 0);
      const lines = [];
      let size = 0;
      for (const [i, g] of list.entries()) {
        const joined = g.joinedTimestamp ? ` • entrou <t:${Math.floor(g.joinedTimestamp / 1000)}:R>` : '';
        const line = `**${i + 1}. ${g.name}**\n${g.memberCount} membros • <@${g.ownerId}>${joined}`;
        if (size + line.length > 3800) { lines.push(`…e mais ${list.length - i} servidor(es).`); break; }
        lines.push(line);
        size += line.length + 2;
      }
      const embed = new EmbedBuilder().setColor(0x22d3ee).setTitle(`${BOT_NAME} está em ${list.length} servidor(es)`)
        .setDescription(lines.join('\n\n') || 'Nenhum servidor.').setFooter({ text: `${total} membros no total` });
      return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    }

    case 'sobre': {
      const embed = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle(`Sobre o ${BOT_NAME}`)
        .setDescription(BIO)
        .addFields(
          { name: 'Criador', value: OWNER_TAG, inline: true },
          { name: 'Servidores', value: String(client.guilds.cache.size), inline: true },
          { name: 'Online desde', value: `<t:${Math.floor((Date.now() - client.uptime) / 1000)}:R>`, inline: true },
          { name: 'Privacidade', value: 'Respostas do formulário ficam visíveis só para a equipe do servidor. Dados antigos são apagados sozinhos, e se eu for removido de um servidor apago os dados dele. Veja os botões abaixo.' },
        )
        .setThumbnail(client.user.displayAvatarURL({ size: 256 }));
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Site').setURL(SITE_URL),
        new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Adicionar ao servidor').setURL(inviteUrl()),
        new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Termos de Uso').setURL(`${LEGAL_URL}/TERMOS.md`),
        new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Privacidade').setURL(`${LEGAL_URL}/PRIVACIDADE.md`),
      );
      return interaction.reply({ embeds: [embed], components: [row], flags: MessageFlags.Ephemeral });
    }

    case 'setup': {
      if (!canManage(interaction)) return interaction.reply(ephemeral('Só quem pode gerenciar o servidor.'));
      if (interaction.options.getString('modo') === 'escolher') return interaction.reply({ ...pickerMessage(guild), flags: MessageFlags.Ephemeral });
      const wait = onCooldown(`${guild.id}:setup`, 60000);
      if (wait) return interaction.reply(ephemeral(`O setup acabou de rodar. Espere ${wait}s.`));
      if (interaction.options.getString('modo') === 'zero') {
        cooldowns.delete(`${guild.id}:setup`); // só conta quando confirmar
        if (interaction.user.id !== guild.ownerId) return interaction.reply(ephemeral('Só o **dono do servidor** pode apagar os canais antigos.'));
        const n = guild.channels.cache.size;
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId(`setup:limpar:${Date.now()}`).setLabel('Sim, apagar tudo e montar do zero').setStyle(ButtonStyle.Danger),
          new ButtonBuilder().setCustomId('setup:cancelar').setLabel('Cancelar').setStyle(ButtonStyle.Secondary),
        );
        return interaction.reply({
          flags: MessageFlags.Ephemeral,
          components: [row],
          embeds: [new EmbedBuilder().setColor(0xf23f43).setTitle('Apagar todos os canais?')
            .setDescription([
              `Vou criar toda a estrutura do Synux do zero e depois **APAGAR os ${n} canais e categorias que existem hoje**, com todas as mensagens deles.`,
              '**Isso não pode ser desfeito.** Cargos e membros não são apagados.',
              'O botão vale por 2 minutos.',
            ].join(String.fromCharCode(10, 10)))],
        });
      }
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const res = await runSetup(guild).catch((e) => ({ ok: false, message: `Erro no setup: ${e.message}` }));
      if (res.ok) { await syncApprovedRoles(guild).catch(() => {}); voicekeeper.keep(guild); }
      return interaction.editReply({ content: res.message.slice(0, 2000), allowedMentions: { parse: [] } });
    }

    case 'configurar':
      if (!canManage(interaction)) return interaction.reply(ephemeral('Só quem pode gerenciar o servidor.'));
      return onConfigure(interaction);

    case 'painel-formulario':
    case 'painel-tickets': {
      // Confere no código também: as permissões padrão de comando podem ser alteradas em Integrações.
      if (!canManage(interaction)) return interaction.reply(ephemeral('Só quem pode gerenciar o servidor.'));
      const msg = name === 'painel-tickets' ? tickets.ticketPanelMessage(guild) : forms.formPanelMessage(guild);
      const sent = await interaction.channel.send(msg).catch((e) => e);
      if (sent instanceof Error) return interaction.reply(ephemeral(`Não consegui enviar aqui: ${sent.message}`));
      return interaction.reply(ephemeral('Painel publicado.'));
    }

    case 'fechar-ticket': {
      const ticket = db.data.tickets.find((t) => t.guildId === guild.id && t.channelId === interaction.channelId && t.status === 'aberto');
      if (!ticket) return interaction.reply(ephemeral('Este canal não é um ticket aberto.'));
      if (!tickets.canClose(interaction.member, ticket, isStaff(interaction.member))) return interaction.reply(ephemeral('Apenas a equipe ou quem reivindicou pode encerrar este ticket.'));
      await interaction.reply(ephemeral('Encerrando...'));
      const res = await tickets.closeTicket(client, ticket.id, reviewerOf(interaction.user), guild.id);
      return interaction.editReply(res.message).catch(() => {});
    }

    case 'upar':
    case 'rebaixar':
    case 'adv':
    case 'tirar-adv':
    case 'advertencias':
    case 'castigo':
      return onModeration(interaction);

    case 'limpar': {
      if (!interaction.memberPermissions.has(PermissionFlagsBits.ManageMessages)) return interaction.reply(ephemeral('Você precisa da permissão Gerenciar Mensagens.'));
      const amount = interaction.options.getInteger('quantidade', true);
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const deleted = await interaction.channel.bulkDelete(amount, true).catch((e) => e);
      if (deleted instanceof Error) return interaction.editReply(`Não consegui apagar: ${deleted.message}`);
      return interaction.editReply(`Apaguei ${deleted.size} mensagem(ns). Mensagens com mais de 14 dias o Discord não deixa apagar em massa.`);
    }

    case 'pontos': {
      const user = interaction.options.getUser('membro') || interaction.user;
      return interaction.reply({ embeds: [points.userEmbed(guild.id, user)], flags: MessageFlags.Ephemeral });
    }
    case 'perfil':
    case 'ranking-xp': {
      // Fora do #comandosa resposta aparece só para quem usou, para não poluir os chats.
      const cmdCh = getConfig(guild.id).memberCommandsChannelId;
      const quiet = !!cmdCh && guild.channels.cache.has(cmdCh) && interaction.channelId !== cmdCh;
      const embed = name === 'perfil'
        ? levels.profileEmbed(guild, interaction.options.getUser('membro') || interaction.user)
        : levels.rankingEmbed(guild);
      return interaction.reply({
        embeds: [embed],
        ...(quiet ? { content: `Só você está vendo. Use no <#${cmdCh}> para mostrar para a galera!`, flags: MessageFlags.Ephemeral } : {}),
        allowedMentions: { parse: [] },
      });
    }
    case 'ranking-pontos':
      return interaction.reply({ embeds: [points.rankingEmbed(guild)], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    case 'ajustar-pontos': {
      if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) return interaction.reply(ephemeral('Só administradores podem ajustar pontos.'));
      const user = interaction.options.getUser('membro', true);
      const amount = interaction.options.getInteger('quantidade', true);
      if (amount === 0) return interaction.reply(ephemeral('A quantidade não pode ser 0.'));
      const reason = interaction.options.getString('motivo', true);
      points.addPoints({ guildId: guild.id, userId: user.id, username: user.username, amount, reason: `Ajuste: ${reason}`, by: reviewerOf(interaction.user) });
      const total = points.userWeekTotal(guild.id, user.id);
      return interaction.reply(ephemeral(`${amount > 0 ? '+' : ''}${amount} pontos para ${user}. Total da semana: **${total}/${getConfig(guild.id).weeklyGoal}**.`));
    }
  }
}

function helpEmbed(guild) {
  const cfg = getConfig(guild.id);
  const ch = (id, name) => (id && guild.channels.cache.has(id) ? `<#${id}>` : `**#${name}**`);
  return new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`Comandos do ${BOT_NAME}`)
    .setDescription('Digite **/** no chat e escolha o comando na lista. Só você vê esta mensagem.')
    .addFields(
      { name: '━━━━ PARA TODO MUNDO ━━━━', value: '​' },
      { name: 'Entrar no servidor', value: `Clique no botão do canal ${ch(cfg.formChannelId, 'entrada')} e preencha o formulário. A equipe aprova e você libera o chat, a mídia e as calls.` },
      { name: 'Níveis', value: 'Conversar e ficar em call com a galera dá **XP**.\n`/perfil` mostra seu nível (ou o de alguém) • `/ranking-xp` mostra o top 10.\nNos níveis **5, 10, 20, 30 e 50** você ganha um cargo.' + (cfg.levelUpChannelId && guild.channels.cache.has(cfg.levelUpChannelId) ? ` Quem sobe de nível aparece no <#${cfg.levelUpChannelId}>.` : '') },
      { name: 'Calls', value: 'Entre em **Criar call**, escolha o **nome** e **quantas pessoas** podem entrar (ou crie rápido) e ganhe uma call só sua. Ela some quando todo mundo sai.' },
      { name: 'Precisa de ajuda?', value: `Abra um ticket no canal ${ch(cfg.ticketPanelChannelId, 'abrir-ticket')} que a equipe te atende.` },
      { name: 'Outros', value: '`/ajuda` esta lista • `/sobre` quem sou eu, quem me criou e o meu site' + (cfg.memberCommandsChannelId && guild.channels.cache.has(cfg.memberCommandsChannelId) ? `\nUse os comandos no <#${cfg.memberCommandsChannelId}>.` : '') },
      { name: '━━━━ EQUIPE ━━━━', value: '​' },
      { name: 'Moderação', value: '`/adv` dá advertência (a 3ª = ban) • `/tirar-adv` • `/advertencias`\n`/castigo` deixa sem falar • `/limpar` apaga mensagens\n`/upar` • `/rebaixar` sobem ou descem o cargo' },
      { name: 'Tickets e pontos', value: 'Botão **Reivindicar** no ticket (+pontos): administradores, equipe e cargos dos níveis • `/fechar-ticket`\n`/pontos` • `/ranking-pontos` • `/ajustar-pontos` (admins). Os pontos zeram toda segunda 00:00.' },
      { name: '━━━━ ADMINISTRAÇÃO ━━━━', value: '​' },
      { name: 'Montar o servidor', value: '`/setup` cria e **atualiza** tudo sozinho.\n`/setup modo: Escolher canais` cria só os canais que você marcar.\n`/setup modo: Apagar TODOS` apaga os canais e monta do zero (só o dono).' },
      { name: 'Ajustes', value: '`/configurar ver | canais | cargos | niveis | regras | reacoes | texto`\n`/painel-formulario` • `/painel-tickets`' },
      { name: 'Proteções', value: 'Quem escrever no canal anti-raid é **expulso na hora**. Reações automáticas em fotos, vídeos e memes (`/configurar reacoes`).' },
      ...(loja.ativa() ? [{ name: 'Loja com Pix', value: '`/loja conectar` (só o dono do servidor) liga o seu Mercado Pago (o dinheiro cai direto na sua conta).\n`/loja produto-criar` • `/loja estoque` (um item por linha) • `/loja painel` publica a loja\n`/loja produtos` • `/loja canal-vendas` • `/loja produto-remover`\nCada compra abre um ticket de Compras: o bot gera o Pix com QR Code, confere o pagamento e entrega sozinho, e a equipe atende ali se precisar. O `/setup` cria a categoria **Loja online**: #comprar e #vendas-concluídas, onde cada venda aparece com a nota de 0 a 5 do cliente.' }] : []),
    );
}

async function onConfigure(interaction) {
  const guild = interaction.guild;
  const sub = interaction.options.getSubcommand();
  const o = interaction.options;

  if (sub === 'ver') return interaction.reply({ embeds: [configEmbed(guild)], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });

  if (sub === 'texto') {
    const key = o.getString('mensagem', true);
    const cfg = getConfig(guild.id);
    const modal = new ModalBuilder()
      .setCustomId(`config:text:${key}`)
      .setTitle('Editar mensagem')
      .addComponents(new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('text').setLabel('Texto (vazio = voltar ao padrão)').setStyle(TextInputStyle.Paragraph)
          .setRequired(false).setMaxLength(1800).setValue(cfg.texts[key].slice(0, 1800)),
      ));
    return interaction.showModal(modal);
  }

  const patch = {};
  if (sub === 'canais') {
    const map = {
      'boas-vindas': 'welcomeChannelId', 'volte-sempre': 'goodbyeChannelId', formulario: 'formChannelId', analise: 'reviewChannelId',
      'painel-tickets': 'ticketPanelChannelId', 'categoria-tickets': 'ticketCategoryId', ups: 'rankLogChannelId',
      advertencias: 'warnLogChannelId', banidos: 'banLogChannelId', ranking: 'pointsChannelId', 'anti-raid': 'raidTrapChannelId',
    };
    for (const [opt, key] of Object.entries(map)) { const ch = o.getChannel(opt); if (ch) patch[key] = ch.id; }
    if (patch.raidTrapChannelId) {
      const err = trapChannelError(guild, patch.raidTrapChannelId, { ...getConfig(guild.id), ...patch });
      if (err) return interaction.reply(ephemeral(err));
    }
  }
  if (sub === 'cargos') {
    const map = { membro: 'memberRoleId', equipe: 'staffRoleId', adv1: 'warn1RoleId', adv2: 'warn2RoleId' };
    for (const [opt, key] of Object.entries(map)) {
      const role = o.getRole(opt);
      if (!role) continue;
      // Equipe não é dado pelo bot; os outros são, então passam pela checagem de segurança.
      const err = key === 'staffRoleId' ? basicRoleError(guild, role) : grantableRoleError(interaction.member, role);
      if (err) return interaction.reply(ephemeral(err));
      if (key !== 'staffRoleId' && moderation.isPrivilegedRole(role)) {
        return interaction.reply(ephemeral(`${role} tem permissões de moderação (banir, expulsar, gerenciar...). O Synux dá esse cargo automaticamente, então ele precisa ser um cargo comum, sem poderes.`));
      }
      patch[key] = role.id;
    }
  }
  if (sub === 'niveis') {
    const ids = [];
    for (let i = 1; i <= RANK_SLOTS; i++) {
      const role = o.getRole(`nivel${i}`);
      if (!role) continue;
      const err = grantableRoleError(interaction.member, role);
      if (err) return interaction.reply(ephemeral(err));
      if (!ids.includes(role.id)) ids.push(role.id);
    }
    patch.rankRoleIds = ids;
  }
  if (sub === 'reacoes') {
    const ch = o.getChannel('canal', true);
    const map = { ...getConfig(guild.id).autoReact };
    if (o.getBoolean('desligar')) {
      delete map[ch.id];
    } else {
      const raw = o.getString('emojis');
      const list = raw ? autoreact.parseEmojis(raw, guild) : autoreact.DEFAULT_EMOJIS;
      if (!list.length) return interaction.reply(ephemeral('Não achei nenhum emoji válido. Use emojis normais ou emojis personalizados **deste** servidor.'));
      if (!map[ch.id] && Object.keys(map).length >= autoreact.MAX_CHANNELS) return interaction.reply(ephemeral(`Limite de ${autoreact.MAX_CHANNELS} canais com reações automáticas.`));
      map[ch.id] = list;
    }
    patch.autoReact = map;
  }
  if (sub === 'regras') {
    if (o.getInteger('idade-minima') !== null) patch.minAge = o.getInteger('idade-minima');
    if (o.getInteger('pontos-por-ticket') !== null) patch.pointsPerTicket = o.getInteger('pontos-por-ticket');
    if (o.getInteger('meta-semanal') !== null) patch.weeklyGoal = o.getInteger('meta-semanal');
    if (o.getBoolean('trocar-apelido') !== null) patch.setNickname = o.getBoolean('trocar-apelido');
  }
  if (!Object.keys(patch).length) return interaction.reply(ephemeral('Nada para mudar: preencha pelo menos uma opção.'));
  setConfig(guild.id, patch);
  return interaction.reply({ content: 'Configuração salva!', embeds: [configEmbed(guild)], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
}

function basicRoleError(guild, role) {
  if (role.id === guild.id) return '@everyone não pode ser usado aqui.';
  if (role.managed) return `O cargo ${role} pertence a outro bot/integração e não pode ser usado.`;
  return null;
}

/**
 * Segurança: cargos que o Synux vai DAR (membro, advs, níveis) não podem ser perigosos nem acima de quem
 * está configurando. Senão alguém com "Gerenciar servidor" poderia se promover usando o bot.
 */
function grantableRoleError(member, role) {
  const basic = basicRoleError(member.guild, role);
  if (basic) return basic;
  const dangerous = [PermissionFlagsBits.Administrator, PermissionFlagsBits.ManageGuild, PermissionFlagsBits.ManageRoles, PermissionFlagsBits.ManageWebhooks];
  if (dangerous.some((p) => role.permissions.has(p))) {
    return `${role} tem permissões de administração (Administrador, Gerenciar servidor, cargos ou webhooks). Por segurança, o Synux não distribui esse cargo.`;
  }
  const isOwner = member.id === member.guild.ownerId;
  if (!isOwner && role.comparePositionTo(member.roles.highest) >= 0) return `${role} é igual ou maior que o seu cargo mais alto.`;
  if (role.comparePositionTo(member.guild.members.me.roles.highest) >= 0) return `${role} está acima do meu cargo. Suba o cargo do Synux antes, senão não consigo dar ${role}.`;
  return null;
}

function configEmbed(guild) {
  const cfg = getConfig(guild.id);
  const ch = (id) => (id ? `<#${id}>` : '—');
  const ro = (id) => (id ? `<@&${id}>` : '—');
  return new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`Configuração — ${guild.name}`.slice(0, 256))
    .addFields(
      { name: 'Canais', value: [
        `Boas-vindas: ${ch(cfg.welcomeChannelId)}`, `Volte sempre: ${ch(cfg.goodbyeChannelId)}`, `Formulário: ${ch(cfg.formChannelId)}`,
        `Análise: ${ch(cfg.reviewChannelId)}`, `Painel de tickets: ${ch(cfg.ticketPanelChannelId)}`, `Categoria dos tickets: ${ch(cfg.ticketCategoryId)}`,
        `Ups: ${ch(cfg.rankLogChannelId)}`, `Advertências: ${ch(cfg.warnLogChannelId)}`, `Banidos: ${ch(cfg.banLogChannelId)}`, `Ranking: ${ch(cfg.pointsChannelId)}`, `Anti-raid: ${ch(cfg.raidTrapChannelId)}`,
      ].join('\n') },
      { name: 'Cargos', value: `Membro: ${ro(cfg.memberRoleId)}\nEquipe: ${ro(cfg.staffRoleId)}\n1ª adv: ${ro(cfg.warn1RoleId)}\n2ª adv: ${ro(cfg.warn2RoleId)}`, inline: true },
      { name: 'Níveis (baixo → alto)', value: cfg.rankRoleIds.map(ro).join(' → ') || '—', inline: true },
      { name: 'Reações automáticas', value: Object.entries(cfg.autoReact).map(([id, l]) => `${ch(id)} ${l.join(' ')}`).join('\n') || '—' },
      { name: 'Regras', value: `Idade mínima: ${cfg.minAge}\nPontos por ticket: ${cfg.pointsPerTicket}\nMeta semanal: ${cfg.weeklyGoal}\nTrocar apelido: ${cfg.setNickname ? 'sim' : 'não'}` },
    );
}

// Anti-abuso: se a conta de alguém da equipe for roubada, ela não consegue banir/castigar o servidor inteiro.
const modActions = new Map();
const MOD_LIMIT = 8;
const MOD_WINDOW_MS = 5 * 60 * 1000;
setInterval(() => { const now = Date.now(); for (const [k, l] of modActions) if (!l.some((t) => now - t < MOD_WINDOW_MS)) modActions.delete(k); }, 10 * 60 * 1000).unref();

/** O canal anti-raid expulsa quem escreve nele: não pode ser um canal que as pessoas usam. */
function trapChannelError(guild, channelId, cfg) {
  const used = [cfg.welcomeChannelId, cfg.goodbyeChannelId, cfg.formChannelId, cfg.reviewChannelId, cfg.ticketPanelChannelId,
    cfg.rankLogChannelId, cfg.warnLogChannelId, cfg.banLogChannelId, cfg.pointsChannelId, cfg.generalChannelId, cfg.commandsChannelId,
    ...Object.keys(cfg.autoReact || {})];
  if (used.includes(channelId)) return 'Esse canal já é usado pelo Synux para outra coisa. O canal anti-raid precisa ser um canal só dele (quem escrever lá é expulso).';
  if (channelId === guild.systemChannelId || channelId === guild.rulesChannelId) return 'Esse é o canal de sistema/regras do servidor. Escolha um canal vazio, só para o anti-raid.';
  return null;
}

async function onModeration(interaction) {
  if (!isStaff(interaction.member)) return interaction.reply(ephemeral('Apenas administradores e a Equipe podem usar este comando.'));
  const guildId = interaction.guildId;
  const user = interaction.options.getUser('membro', true);
  if (interaction.commandName === 'advertencias') {
    return interaction.reply({ embeds: [moderation.warningsSummary(guildId, user)], flags: MessageFlags.Ephemeral });
  }
  const target = await interaction.guild.members.fetch(user.id).catch(() => null);
  if (!target) return interaction.reply(ephemeral('Esse usuário não está no servidor.'));
  if (!moderation.isBoss(interaction.member)) {
    const now = Date.now();
    const key = `${guildId}:${interaction.user.id}`;
    const recent = (modActions.get(key) || []).filter((t) => now - t < MOD_WINDOW_MS);
    if (recent.length >= MOD_LIMIT) {
      return interaction.reply(ephemeral(`Limite de segurança: no máximo ${MOD_LIMIT} ações de moderação a cada ${MOD_WINDOW_MS / 60000} minutos. Espere um pouco ou peça a um administrador.`));
    }
    recent.push(now);
    modActions.set(key, recent);
  }
  const reason = interaction.options.getString('motivo')?.trim() || '';
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  let res;
  switch (interaction.commandName) {
    case 'upar': res = await moderation.changeRank(interaction.member, target, 1, reason); break;
    case 'rebaixar': res = await moderation.changeRank(interaction.member, target, -1, reason); break;
    case 'adv': res = await moderation.warn(interaction.member, target, reason); break;
    case 'tirar-adv': res = await moderation.removeWarning(interaction.member, target); break;
    case 'castigo': res = await timeout(interaction.member, target, interaction.options.getInteger('minutos', true), reason); break;
  }
  return interaction.editReply({ content: res.message, allowedMentions: { parse: [] } });
}

async function timeout(executor, target, minutes, reason) {
  const err = moderation.checkHierarchy(executor, target);
  if (err) return { ok: false, message: err };
  if (!target.moderatable) return { ok: false, message: 'Não consigo castigar esse membro (cargo dele é maior que o meu ou ele é administrador).' };
  const why = `${minutes ? 'Castigo' : 'Fim do castigo'} por ${executor.user.username}${reason ? `: ${reason}` : ''}`;
  try {
    await target.timeout(minutes ? minutes * 60 * 1000 : null, why.slice(0, 512));
  } catch (e) {
    return { ok: false, message: `Não consegui: ${e.message}` };
  }
  if (!minutes) return { ok: true, message: `Castigo de ${target} removido.` };
  await target.send(`Você ficou de castigo por **${minutes} min** no **${target.guild.name}**.${reason ? `\nMotivo: ${reason}` : ''}`).catch(() => {});
  return { ok: true, message: `${target} ficou de castigo por ${minutes} min.` };
}

/** `/setup modo: Escolher canais`: lista com os canais que o servidor ainda não tem. */
function pickerMessage(guild) {
  const status = catalogStatus(guild);
  const missing = status.filter((c) => !c.exists);
  const have = status.length - missing.length;
  if (!missing.length) return { content: 'Este servidor já tem todos os canais do Synux!' };
  return {
    embeds: [new EmbedBuilder().setColor(0x22d3ee).setTitle('Quais canais você quer criar?')
      .setDescription([
        'Marque na lista **só os que você quer** (pode marcar vários) e feche a lista para eu criar.',
        'Nenhum canal do servidor é apagado ou movido. Crio também a categoria e os cargos que eles usam.',
        ...(have ? [`${have} canal(is) você já tem, então não aparecem na lista.`] : []),
      ].join(String.fromCharCode(10, 10)))],
    components: [
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder().setCustomId('setup:escolher').setPlaceholder('Escolha os canais...').setMinValues(1).setMaxValues(missing.length)
          .addOptions(missing.map((c) => ({ label: c.name, value: c.key, description: c.about }))),
      ),
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('setup:todos').setLabel(`Criar todos os que faltam (${missing.length})`).setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('setup:cancelar').setLabel('Cancelar').setStyle(ButtonStyle.Secondary),
      ),
    ],
  };
}

async function createChosen(interaction, keys) {
  const { guild } = interaction;
  if (!canManage(interaction)) return interaction.reply(ephemeral('Só quem pode gerenciar o servidor.'));
  if (!keys.length) return interaction.update({ content: 'Este servidor já tem todos os canais do Synux!', embeds: [], components: [] });
  const wait = onCooldown(`${guild.id}:setup`, 60000);
  if (wait) return interaction.reply(ephemeral(`O setup acabou de rodar. Espere ${wait}s.`));
  await interaction.update({ content: 'Criando os canais que você escolheu...', embeds: [], components: [] });
  const res = await runSetup(guild, { only: keys }).catch((e) => ({ ok: false, message: `Erro no setup: ${e.message}` }));
  if (res.ok) { await syncApprovedRoles(guild).catch(() => {}); voicekeeper.keep(guild); }
  return interaction.editReply({ content: res.message.slice(0, 2000), allowedMentions: { parse: [] } });
}

async function onButton(interaction) {
  const [scope, action, id] = interaction.customId.split(':');
  if (scope === 'call') return tempvoice.onButton(interaction);

  if (scope === 'setup') {
    const guild = interaction.guild;
    if (action === 'cancelar') return interaction.update({ content: 'Cancelado. Nenhum canal foi apagado.', embeds: [], components: [] });
    if (action === 'todos') return createChosen(interaction, catalogStatus(guild).filter((c) => !c.exists).map((c) => c.key));
    if (action !== 'limpar') return;
    if (interaction.user.id !== guild.ownerId) return interaction.reply(ephemeral('Só o dono do servidor pode confirmar.'));
    if (Date.now() - Number(id) > 2 * 60 * 1000) return interaction.update({ content: 'Esse botão expirou. Use o /setup de novo.', embeds: [], components: [] });
    const wait = onCooldown(`${guild.id}:setup`, 60000);
    if (wait) return interaction.reply(ephemeral(`O setup acabou de rodar. Espere ${wait}s.`));
    await interaction.update({ content: 'Montando tudo do zero e apagando os canais antigos... (pode levar 1 minuto)', embeds: [], components: [] });
    const res = await runSetup(guild, { clean: true }).catch((e) => ({ ok: false, message: `Erro no setup: ${e.message}` }));
    if (res.ok) { await syncApprovedRoles(guild).catch(() => {}); voicekeeper.keep(guild); }
    const text = res.message.slice(0, 2000);
    // O canal onde o comando foi usado pode ter sido apagado: o resultado vai para o canal de comandos e por DM.
    await interaction.editReply({ content: text, allowedMentions: { parse: [] } }).catch(() => {});
    if (res.commandsChannelId) {
      const ch = await guild.channels.fetch(res.commandsChannelId).catch(() => null);
      await ch?.send({ content: text, allowedMentions: { parse: [] } }).catch(() => {});
    }
    await interaction.user.send({ content: `Resultado do /setup no **${guild.name}**:${String.fromCharCode(10)}${text}`.slice(0, 2000), allowedMentions: { parse: [] } }).catch(() => {});
    return;
  }

  if (scope === 'form' && action === 'open') {
    return interaction.showModal(forms.buildFormModal(interaction.guild.name));
  }

  if (scope === 'form' && (action === 'approve' || action === 'reject')) {
    if (!isStaff(interaction.member)) return interaction.reply(ephemeral('Apenas administradores e a Equipe podem analisar formulários.'));
    if (action === 'reject') return interaction.showModal(forms.buildRejectModal(id));
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const res = await forms.decide(client, id, 'aprovado', reviewerOf(interaction.user), null, interaction.guildId);
    return interaction.editReply({ content: res.message, allowedMentions: { parse: [] } });
  }

  if (scope === 'ticket' && action === 'claim') return tickets.claimTicket(interaction, id);

  if (scope === 'ticket' && action === 'close') {
    const ticket = db.data.tickets.find((t) => t.id === Number(id) && t.guildId === interaction.guildId);
    if (!tickets.canClose(interaction.member, ticket, isStaff(interaction.member))) return interaction.reply(ephemeral('Apenas a equipe ou quem reivindicou pode encerrar este ticket.'));
    await interaction.reply(ephemeral('Encerrando...'));
    const res = await tickets.closeTicket(client, id, reviewerOf(interaction.user), interaction.guildId);
    return interaction.editReply(res.message).catch(() => {});
  }
}

async function onModal(interaction) {
  if (interaction.customId === 'form:submit') return forms.handleSubmit(interaction);
  const [scope, action, id] = interaction.customId.split(':');
  if (scope === 'call') return tempvoice.onModal(interaction);

  if (scope === 'form' && action === 'rejectreason') {
    if (!isStaff(interaction.member)) return interaction.reply(ephemeral('Sem permissão.'));
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const reason = interaction.fields.getTextInputValue('reason');
    const res = await forms.decide(client, id, 'recusado', reviewerOf(interaction.user), reason, interaction.guildId);
    return interaction.editReply({ content: res.message, allowedMentions: { parse: [] } });
  }

  if (scope === 'config' && action === 'text') {
    if (!canManage(interaction)) return interaction.reply(ephemeral('Sem permissão.'));
    if (!Object.hasOwn(DEFAULT_TEXTS, id)) return interaction.reply(ephemeral('Mensagem inválida.'));
    const value = interaction.fields.getTextInputValue('text').replace(/\r\n/g, '\n').trim();
    const texts = { ...(db.guild(interaction.guildId).config.texts || {}) };
    if (!value || value === DEFAULT_TEXTS[id]) delete texts[id];
    else texts[id] = value.slice(0, 1800);
    setConfig(interaction.guildId, { texts });
    return interaction.reply(ephemeral(value ? 'Mensagem salva!' : 'Mensagem voltou ao texto padrão.'));
  }
}

module.exports = { client, BIO };
