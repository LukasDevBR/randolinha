// /setup: monta o servidor completo do Synux (sem duplicar o que já existe) e salva a configuração.
// Ordem das categorias: Anti-raid (no topo, para quem entra ver o aviso primeiro), Recepção, Atendimento, Equipe, Chat Geral, Mídia, Moderação, Canais de Voz.
const { ChannelType, EmbedBuilder, PermissionsBitField, PermissionFlagsBits: P } = require('discord.js');
const { getConfig, setConfig, OWNER_TAG } = require('./config');
const { formPanelMessage } = require('./forms');
const { ticketPanelMessage } = require('./tickets');
const { trapWarningMessage } = require('./antiraid');
const { LEVEL_ROLES } = require('./levels');
const loja = require('./loja');

/** Permissões que o Synux precisa (as mesmas do link de convite). */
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

const FOOTER = 'Synux';
const SLOWMODE = 5; // segundos, nos canais de mídia

function missingPermissions(guild) {
  const me = guild.members.me;
  return REQUIRED_PERMISSIONS.filter(([flag]) => !me.permissions.has(P[flag])).map(([, label]) => label);
}

/** "Resenha" -> "resenha", "CHAT GERAL" -> "chatgeral", "mídia" -> "midia". */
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
  if (cfg.formChannelId) fields.push({ name: 'Chegou agora?', value: `Preenche o formulário em <#${cfg.formChannelId}> pra liberar teu acesso. A equipe analisa e te aprova rapidinho.` });
  if (cfg.ticketPanelChannelId) fields.push({ name: 'Precisa de ajuda?', value: `Abre um ticket em <#${cfg.ticketPanelChannelId}> (Ajuda, Compras ou Outros) que alguém da equipe te atende.` });
  fields.push(
    { name: 'Níveis e calls', value: 'Conversar e ficar em call dá **XP**: veja o seu com `/perfil` e o top com `/ranking-xp`.' + (cfg.createCallChannelId ? ' Quer uma call só sua? Entra em **Criar call**.' : '') },
    { name: 'Perdido?', value: 'Digita `/ajuda` que eu te mostro todos os comandos.' + (cfg.memberCommandsChannelId ? ` Usa os comandos lá no <#${cfg.memberCommandsChannelId}>.` : '') },
    { name: 'Regras rápidas', value: '• Sem desrespeito, spam ou divulgação\n• 3 advertências = **ban**' + (cfg.raidTrapChannelId ? '\n• Não escreva no canal anti-raid (expulsão automática)' : '') },
    { name: 'Quem me criou', value: `Fui feito pelo ${creator} (kn). Qualquer ideia ou bug, chama ele!` },
  );
  return {
    embeds: [new EmbedBuilder().setColor(0x22d3ee).setTitle(`Bem-vindo ao ${guild.name}!`.slice(0, 256))
      .setDescription('E aí, galera! Eu sou o **Synux**, o bot oficial do servidor.\n\nAqui é o canal **geral**: chega mais, troca ideia, zoa e faz amizade. Só respeita todo mundo que tá tudo certo.')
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
    embeds: [new EmbedBuilder().setColor(0x5865f2).setTitle('Canal de comandos da equipe')
      .setDescription('Use os comandos do Synux aqui. Só a **equipe** e o **dono** veem este canal.')
      .addFields(
        { name: 'Moderação', value: '`/upar` • `/rebaixar` • `/adv` (3ª = ban) • `/tirar-adv` • `/advertencias` • `/castigo` • `/limpar`' },
        { name: 'Tickets e pontos', value: '`/fechar-ticket` • `/pontos` • `/ranking-pontos` • `/ajustar-pontos` (admins)' },
        { name: 'Configuração (gerenciar servidor)', value: '`/setup` atualiza o servidor (`modo: Escolher canais` cria só os que você marcar, `modo: Apagar TODOS` monta do zero) • `/configurar ver | canais | cargos | niveis | regras | reacoes | texto`\n`/painel-formulario` • `/painel-tickets`' },
        { name: 'Níveis', value: '`/perfil` • `/ranking-xp`' },
        { name: 'Outros', value: '`/ajuda` • `/sobre`' },
      ).setFooter(footer(guild))],
    allowedMentions: { parse: [] },
  };
}

const RULES_MEDIA = '• Nada de conteúdo +18, gore ou ofensivo\n• Sem divulgação de outros servidores';

// ===== Setup =====

/** Cargos que o Synux procura antes de criar (nomes comparados sem acento, emoji ou maiúscula). */
const ROLE_NAMES = {
  member: ['Membro', 'Membros', 'Member', 'Members', 'Verificado', 'Verificados', 'Verified'],
  staff: ['Equipe', 'Staff', 'Moderador', 'Moderadores', 'Moderação', 'Mod', 'Mods'],
  warn1: ['1.adv', '1 adv', 'adv1', 'adv 1', 'Advertência 1', 'Warn 1'],
  warn2: ['2.adv', '2 adv', 'adv2', 'adv 2', 'Advertência 2', 'Warn 2'],
};
for (const l of LEVEL_ROLES) ROLE_NAMES[`lvl${l}`] = [`Nível ${l}`, `Nível ${l}`, `Level ${l}`, `Lvl ${l}`];
const LEVEL_COLORS = [0x57f287, 0x22d3ee, 0x5865f2, 0xa855f7, 0xf0b232];

/** Calls que versões antigas do setup criavam e o modo atualizar remove (só dentro da categoria de voz do bot). */
const RETIRED_CALLS = new Set(['Resenha', 'Casal 1', 'Casal 2', 'Casal 3', 'Jogando 1', 'Jogando 2', 'Jogando 3'].map(norm));

/**
 * Canais que dá para escolher um a um no `/setup modo: Escolher canais` (no máximo 25: limite do menu do Discord).
 * `key` é o nome na configuração; mídia, memes e clipes não ficam nela e são achados pelo nome.
 */
const CATALOG = [
  { key: 'raidTrapChannelId', name: 'não-escreva-aqui', about: 'Armadilha anti-raid: quem escrever é expulso', category: 'Anti-raid' },
  { key: 'welcomeChannelId', name: 'boas-vindas', about: 'Mensagem para quem entra no servidor', category: 'Recepção' },
  { key: 'formChannelId', name: 'entrada', about: 'Formulário de entrada (cria a análise junto)', category: 'Recepção' },
  { key: 'goodbyeChannelId', name: 'volte-sempre', about: 'Avisa quem saiu do servidor', category: 'Recepção' },
  { key: 'ticketPanelChannelId', name: 'abrir-ticket', about: 'Menu para pedir ajuda à equipe', category: 'Atendimento' },
  { key: 'reviewChannelId', name: 'análise-de-membros', about: 'Onde a equipe aprova os formulários', category: 'Equipe' },
  { key: 'commandsChannelId', name: 'comandos-staff', about: 'Comandos da equipe (só equipe e dono veem)', category: 'Equipe' },
  { key: 'generalChannelId', name: 'geral', about: 'Bate-papo dos membros', category: 'Chat Geral' },
  { key: 'memberCommandsChannelId', name: 'comandos', about: 'Para os membros usarem os comandos', category: 'Chat Geral' },
  { key: 'updatesChannelId', name: 'novidades', about: 'Novidades do Synux (só leitura)', category: 'Chat Geral' },
  { key: 'levelUpChannelId', name: 'subiu-de-nível', about: 'Avisa quem subiu de nível e cria os cargos', category: 'Chat Geral' },
  { key: 'media', name: 'mídia', about: 'Fotos e vídeos, com reações automáticas', category: 'Mídia' },
  { key: 'memes', name: 'memes', about: 'Memes, com reações automáticas', category: 'Mídia' },
  { key: 'clips', name: 'clipes', about: 'Clipes de jogo, com reações automáticas', category: 'Mídia' },
  { key: 'rankLogChannelId', name: 'ups-e-rebaixamentos', about: 'Anúncios do /upar e /rebaixar', category: 'Moderação' },
  { key: 'warnLogChannelId', name: 'advertências', about: 'Registro das advertências (cria 1.adv e 2.adv)', category: 'Moderação' },
  { key: 'banLogChannelId', name: 'banidos', about: 'Registro de banidos e expulsos', category: 'Moderação' },
  { key: 'pointsChannelId', name: 'ranking-de-pontos', about: 'Ranking semanal da equipe', category: 'Moderação' },
  { key: 'createCallChannelId', name: 'Criar call', about: 'Cada um cria a própria call', category: 'Canais de Voz' },
  { key: 'botVoiceChannelId', name: 'Trabalhando', about: 'Call onde o Synux fica 24/7', category: 'Canais de Voz' },
  { key: 'lojaChannelId', name: 'comprar', about: 'Loja: o cliente escolhe o produto e paga por Pix', category: 'Loja online' },
  { key: 'vendasChannelId', name: 'vendas-concluídas', about: 'Cada venda concluída e a nota do cliente', category: 'Loja online' },
];

/** Canais escolhidos que existem no catálogo, com os que eles precisam para funcionar. */
function withDependencies(keys) {
  const out = new Set(CATALOG.map((c) => c.key).filter((k) => keys.includes(k)));
  if (out.has('formChannelId')) out.add('reviewChannelId'); // sem a análise, ninguém veria os formulários
  return out;
}

/**
 * Catálogo com `exists`: o Synux já usa esse canal aqui? Um canal de mesmo nome que ele ainda não usa
 * continua na lista: ao ser escolhido, é reaproveitado em vez de duplicado.
 */
function catalogStatus(guild) {
  const cfg = getConfig(guild.id);
  const all = guild.channels.cache;
  const byName = (c) => all.some((ch) => ch.type === ChannelType.GuildText && norm(ch.name) === norm(c.name) && norm(all.get(ch.parentId)?.name || '') === norm(c.category));
  return CATALOG.filter((c) => c.category !== 'Loja online' || loja.conectada(guild.id)) // só quem conectou o Mercado Pago
    .map((c) => ({ ...c, exists: c.key in cfg ? all.has(cfg[c.key]) : byName(c) }));
}

/**
 * Monta o servidor.
 * - Modo atualizar (padrão): reaproveita o que já existe (sem duplicar), só ACRESCENTA as permissões que faltam
 *   e remove as calls que o setup não usa mais (RETIRED_CALLS).
 * - Modo limpar (clean: true): cria toda a estrutura nova e depois APAGA todos os canais que existiam antes.
 * - Modo escolher (only: [chaves do CATALOG]): cria só esses canais, as categorias e os cargos que eles usam.
 *   Não apaga, não reordena e não mexe nos outros canais do servidor.
 */
async function runSetup(guild, { clean = false, only: chosen = null } = {}) {
  const only = chosen && withDependencies(chosen);
  if (only && (clean || !only.size)) return { ok: false, message: 'Nenhum canal válido foi escolhido.' };
  const want = (...keys) => !only || keys.some((k) => only.has(k));
  const missing = missingPermissions(guild);
  if (missing.length) return { ok: false, message: `Me falta permissão para fazer o setup: **${missing.join(', ')}**. Dê essas permissões ao meu cargo e tente de novo.` };

  const log = [];
  const warns = [];
  const me = guild.members.me;
  const old = getConfig(guild.id);
  await guild.roles.fetch();
  const channels = await guild.channels.fetch();
  const before = new Set([...channels.keys()]); // canais que existiam antes (apagados no modo limpar)

  // ===== Cargos =====
  const { isPrivilegedRole } = require('./moderation');
  const assignable = (r) => r && !r.managed && r.id !== guild.id && me.roles.highest.comparePositionTo(r) > 0;

  /**
   * Cargo que o Synux DÁ sozinho (Membro, 1.adv, 2.adv): precisa estar abaixo do bot e não pode ter poderes.
   * "Mencionar @everyone" é tirado automaticamente (o Discord coloca essa permissão em cargos novos em alguns
   * servidores). Se o cargo tiver poderes de verdade (banir, gerenciar...), ele é ignorado e um novo é criado.
   */
  const grantedRole = async (key, opts, configuredId) => {
    const names = ROLE_NAMES[key].map(norm);
    const candidates = [guild.roles.cache.get(configuredId), ...guild.roles.cache.filter((r) => names.includes(norm(r.name))).values()];
    for (const r of candidates) {
      if (!assignable(r)) continue;
      if (r.permissions.has(P.MentionEveryone)) {
        const fixed = await r.setPermissions(new PermissionsBitField(r.permissions).remove(P.MentionEveryone), 'Setup do Synux: cargo dado automaticamente não pode marcar @everyone').catch(() => null);
        if (fixed) log.push(`tirei "Mencionar @everyone" do cargo @${r.name}`);
      }
      if (isPrivilegedRole(guild.roles.cache.get(r.id))) { warns.push(`O cargo @${r.name} tem poderes de moderação, então não uso ele: criei outro.`); continue; }
      return r.id;
    }
    const created = await guild.roles.create({ name: ROLE_NAMES[key][0], permissions: [], reason: 'Setup do Synux', ...opts });
    log.push(`cargo @${created.name}`);
    return created.id;
  };
  /** Cargo da equipe: o bot não dá esse cargo, então pode ter poderes e estar acima dele. */
  const staffRoleOf = async () => {
    const names = ROLE_NAMES.staff.map(norm);
    const found = guild.roles.cache.get(old.staffRoleId) || guild.roles.cache.find((r) => !r.managed && r.id !== guild.id && names.includes(norm(r.name)));
    if (found) return found.id;
    const created = await guild.roles.create({ name: 'Equipe', permissions: [], hoist: true, reason: 'Setup do Synux' });
    log.push('cargo @Equipe');
    return created.id;
  };
  // Escolhendo canais, só cria os cargos que eles usam; os outros ficam como já estavam na configuração.
  const PUBLIC = ['raidTrapChannelId', 'welcomeChannelId', 'goodbyeChannelId'];
  const STAFF_ONLY = ['ticketPanelChannelId', 'reviewChannelId', 'commandsChannelId'];
  const usesStaff = !only || [...only].some((k) => !PUBLIC.includes(k));
  const usesMember = !only || [...only].some((k) => ![...PUBLIC, ...STAFF_ONLY].includes(k));
  const memberRole = usesMember ? await grantedRole('member', {}, old.memberRoleId) : old.memberRoleId;
  const staffRole = usesStaff ? await staffRoleOf() : old.staffRoleId;
  const warn1 = want('warnLogChannelId') ? await grantedRole('warn1', { color: 0xf0b232 }, old.warn1RoleId) : old.warn1RoleId;
  const warn2 = want('warnLogChannelId') ? await grantedRole('warn2', { color: 0xe67e22 }, old.warn2RoleId) : old.warn2RoleId;
  const levelRoleIds = { ...old.levelRoleIds };
  if (want('levelUpChannelId')) {
    for (const [i, l] of LEVEL_ROLES.entries()) levelRoleIds[l] = await grantedRole(`lvl${l}`, { color: LEVEL_COLORS[i] }, old.levelRoleIds[l]);
  }
  // "Dono" = cargo mais alto da escada de níveis (se configurado); também vê o canal de comandos.
  const bossRole = old.rankRoleIds.filter((id) => guild.roles.cache.has(id)).at(-1);

  // ===== Permissões =====
  const READ = [P.ViewChannel, P.ReadMessageHistory];
  const NO_TALK = [P.SendMessages, P.SendMessagesInThreads, P.CreatePublicThreads, P.CreatePrivateThreads];
  const TALK = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.EmbedLinks, P.AttachFiles];
  // Voz: entrar e falar. Só coloca no canal se o próprio bot tiver essas permissões (o Discord exige).
  const VOICE = [P.ViewChannel, P.Connect, P.Speak, P.Stream, P.UseVAD].filter((p) => me.permissions.has(p));
  const botOw = { id: me.id, allow: [...TALK, P.ManageChannels, P.ManageMessages, P.ManageRoles, P.AddReactions] };
  const ow = (id, allow = [], deny = []) => ({ id, allow, deny });
  const everyone = guild.roles.everyone.id;
  const T = ChannelType.GuildText;
  const V = ChannelType.GuildVoice;
  const CAT = ChannelType.GuildCategory;

  /** Num canal reaproveitado, só ACRESCENTA o acesso de Membro/Equipe que faltar (nunca tira nada do dono). */
  const ensureAccess = async (ch, overwrites) => {
    for (const o of overwrites) {
      if (o.id === everyone || !o.allow.length) continue;
      const cur = ch.permissionOverwrites.cache.get(o.id);
      const need = new PermissionsBitField(o.allow).remove(cur?.allow || 0n);
      if (!need.bitfield) continue;
      const patch = Object.fromEntries(need.toArray().map((f) => [f, true]));
      await ch.permissionOverwrites.edit(o.id, patch, { reason: 'Setup do Synux: acesso de Membro/Equipe' })
        .then(() => log.push(`liberei <#${ch.id}> para <@&${o.id}>`))
        .catch((e) => warns.push(`não consegui liberar <#${ch.id}>: ${e.message}`));
    }
  };

  /**
   * Acha ou cria um canal.
   * - Modo limpar: sempre cria um novo (os antigos são apagados no fim).
   * - Modo normal: reaproveita o canal configurado ou um com o mesmo nome (ignorando emojis, acentos e
   *   maiúsculas). Categoria: em qualquer lugar. Canal: só dentro da mesma categoria, para não pegar um
   *   canal do servidor que está em outro lugar.
   */
  const channel = async (name, type, overwrites, parent, { aliases = [], configuredId, ...extra } = {}) => {
    if (!clean) {
      let found = configuredId && channels.get(configuredId);
      if (!found || found.type !== type) {
        const names = [name, ...aliases].map(norm);
        found = channels.find((c) => c && c.type === type && names.includes(norm(c.name)) && (type === CAT || c.parentId === (parent || null)));
      }
      if (found) {
        // Escolhendo canais, a categoria que já existe não é alterada (pode ser do próprio servidor).
        if (!only || type !== CAT) await ensureAccess(found, overwrites);
        if (only && type !== CAT) log.push(`<#${found.id}> já existia`);
        return found.id;
      }
    }
    const created = await guild.channels.create({ name, type, parent: parent || undefined, permissionOverwrites: overwrites.some((o) => o.id === me.id) ? overwrites : [...overwrites, botOw], reason: 'Setup do Synux', ...extra });
    channels.set(created.id, created);
    log.push(`${type === CAT ? 'categoria ' : type === V ? 'voz ' : 'canal #'}${name}`);
    return created.id;
  };
  const parentOf = (id) => (id && channels.get(id)?.parentId) || undefined;
  /** Canal do CATALOG: se não foi escolhido, devolve o que já está configurado (ou '') sem criar nem mexer. */
  const pick = async (key, ...args) => (want(key) ? channel(...args) : (channels.has(old[key]) ? old[key] : ''));
  /** Categoria: só cria se algum canal dela foi escolhido. */
  const category = async (keys, ...args) => (want(...keys) ? channel(...args) : '');

  const publicRead = [ow(everyone, READ, NO_TALK)];
  const hidden = ow(everyone, [], [P.ViewChannel]);
  const staffOnly = [hidden, ow(staffRole, TALK)];
  const membersTalk = [hidden, ow(memberRole, TALK), ow(staffRole, TALK)];
  const membersVoice = [hidden, ow(memberRole, VOICE), ow(staffRole, VOICE)];
  const modOw = [hidden, ow(memberRole, READ, NO_TALK), ow(staffRole, TALK)];

  // 1. Recepção
  const recep = await category(['welcomeChannelId', 'formChannelId', 'goodbyeChannelId'], 'Recepção', CAT, publicRead, null, { configuredId: parentOf(old.welcomeChannelId) });
  const welcome = await pick('welcomeChannelId', 'boas-vindas', T, publicRead, recep, { configuredId: old.welcomeChannelId });
  const form = await pick('formChannelId', 'entrada', T, publicRead, recep, { configuredId: old.formChannelId });
  const goodbye = await pick('goodbyeChannelId', 'volte-sempre', T, publicRead, recep, { configuredId: old.goodbyeChannelId });

  // 2. Atendimento
  const atend = !want('ticketPanelChannelId') ? (channels.has(old.ticketCategoryId) ? old.ticketCategoryId : '') : await channel('Atendimento', CAT, [hidden], null, { configuredId: old.ticketCategoryId });
  const ticketPanel = await pick('ticketPanelChannelId', 'abrir-ticket', T, publicRead, atend, { configuredId: old.ticketPanelChannelId });

  // 3. Equipe (com o canal de comandos: só equipe e dono)
  const equipeCat = await category(['reviewChannelId', 'commandsChannelId'], 'Equipe', CAT, staffOnly, null, { configuredId: parentOf(old.reviewChannelId) });
  const review = await pick('reviewChannelId', 'análise-de-membros', T, staffOnly, equipeCat, { configuredId: old.reviewChannelId });
  const cmdOw = [...staffOnly, ...(bossRole && bossRole !== staffRole ? [ow(bossRole, TALK)] : [])];
  const commands = await pick('commandsChannelId', 'comandos-staff', T, cmdOw, equipeCat, { configuredId: old.commandsChannelId });

  // 4. Chat Geral
  const chatCat = await category(['generalChannelId', 'memberCommandsChannelId', 'updatesChannelId', 'levelUpChannelId'], 'Chat Geral', CAT, membersTalk, null, { configuredId: parentOf(old.generalChannelId) });
  const general = await pick('generalChannelId', 'geral', T, membersTalk, chatCat, { aliases: ['chat', 'chat-geral', 'general'], configuredId: old.generalChannelId });
  const botCmds = await pick('memberCommandsChannelId', 'comandos', T, membersTalk, chatCat, { configuredId: old.memberCommandsChannelId, topic: 'Use os comandos do Synux aqui: /perfil, /ranking-xp, /ajuda...' });
  // Novidades do bot: membros e equipe só leem; escrevem só o bot e o dono (o dono do servidor ignora permissões).
  const readOnly = [hidden, ow(memberRole, READ, NO_TALK), ow(staffRole, READ, NO_TALK)];
  const updates = await pick('updatesChannelId', 'novidades', T, readOnly, chatCat, { configuredId: old.updatesChannelId, topic: 'Novidades e atualizações do Synux' });
  // Avisos de "subiu de nível" vão só para cá, para não encher o #geral.
  const levelUps = await pick('levelUpChannelId', 'subiu-de-nível', T, readOnly, chatCat, { configuredId: old.levelUpChannelId, topic: 'Quem sobe de nível aparece aqui. Veja o seu com /perfil!' });

  // 5. Mídia (com reações automáticas)
  const mediaCat = await category(['media', 'memes', 'clips'], 'Mídia', CAT, membersTalk);
  const media = await pick('media', 'mídia', T, membersTalk, mediaCat, { rateLimitPerUser: SLOWMODE, topic: 'Fotos, vídeos e prints! Memes vão no #memes, clipes de jogo no #clipes.' });
  const memes = await pick('memes', 'memes', T, membersTalk, mediaCat, { rateLimitPerUser: SLOWMODE, topic: 'Memes, figurinhas e zoeira. Rir é obrigatório.' });
  const clips = await pick('clips', 'clipes', T, membersTalk, mediaCat, { rateLimitPerUser: SLOWMODE, topic: 'Clipes de jogo, jogadas insanas e highlights.' });

  // 6. Moderação
  const modCat = await category(['rankLogChannelId', 'warnLogChannelId', 'banLogChannelId', 'pointsChannelId'], 'Moderação', CAT, modOw, null, { configuredId: parentOf(old.banLogChannelId) });
  const rankLog = await pick('rankLogChannelId', 'ups-e-rebaixamentos', T, modOw, modCat, { configuredId: old.rankLogChannelId });
  const warnLog = await pick('warnLogChannelId', 'advertências', T, modOw, modCat, { configuredId: old.warnLogChannelId });
  const banLog = await pick('banLogChannelId', 'banidos', T, modOw, modCat, { configuredId: old.banLogChannelId });
  const pointsLog = await pick('pointsChannelId', 'ranking-de-pontos', T, modOw, modCat, { configuredId: old.pointsChannelId });

  // 7. Canais de Voz
  const voiceCat = await category(['createCallChannelId', 'botVoiceChannelId'], 'Canais de Voz', CAT, membersVoice);
  // Quem entra aqui ganha uma call só sua (tempvoice.js).
  // Membros leem o chat dela para ver os botões de montar a call (mas não escrevem lá).
  const hubOw = (id) => ow(id, [...VOICE, P.ReadMessageHistory], [P.SendMessages]);
  const createCall = await pick('createCallChannelId', 'Criar call', V, [hidden, hubOw(memberRole), hubOw(staffRole)], voiceCat, { configuredId: old.createCallChannelId });
  if (want('createCallChannelId') && !me.permissions.has(P.MoveMembers)) warns.push('Para as calls temporárias funcionarem, dê ao meu cargo a permissão **Mover membros**.');
  // Call só do bot: todo mundo vê o Synux "trabalhando", mas ninguém entra.
  const lookOnly = (id) => ow(id, [P.ViewChannel], [P.Connect]);
  const botVoice = await pick('botVoiceChannelId', 'Trabalhando', V, [hidden, lookOnly(memberRole), lookOnly(staffRole), ow(me.id, [...new Set([...botOw.allow, ...VOICE])])], voiceCat,
    { configuredId: old.botVoiceChannelId, userLimit: 1 });

  // 7b. Loja online: membros só veem e clicam (nem escrevem nem reagem); só nos servidores que conectaram o Mercado Pago.
  const lojaOn = loja.conectada(guild.id);
  const shopRead = [hidden, ow(memberRole, READ, [...NO_TALK, P.AddReactions]), ow(staffRole, READ, [...NO_TALK, P.AddReactions])];
  const keepOld = (key) => (channels.has(old[key]) ? old[key] : '');
  const lojaCat = lojaOn ? await category(['lojaChannelId', 'vendasChannelId'], 'Loja online', CAT, shopRead, null, { configuredId: parentOf(old.lojaChannelId) }) : '';
  const lojaCh = lojaOn ? await pick('lojaChannelId', 'comprar', T, shopRead, lojaCat, { configuredId: old.lojaChannelId, topic: 'Clique em Ver produtos, escolha o produto e pague o Pix. A entrega é automática.' }) : keepOld('lojaChannelId');
  const vendasCh = lojaOn ? await pick('vendasChannelId', 'vendas-concluídas', T, shopRead, lojaCat, { configuredId: old.vendasChannelId, topic: 'Cada venda concluída aparece aqui, com a nota que o cliente deu.' }) : keepOld('vendasChannelId');

  // 8. Anti-raid: canal aberto a todos de propósito (é uma armadilha).
  const raidCat = await category(['raidTrapChannelId'], 'Anti-raid', CAT, [], null, { aliases: ['ant-raid'], configuredId: parentOf(old.raidTrapChannelId) });
  const raidTrap = await pick('raidTrapChannelId', 'não-escreva-aqui', T, [], raidCat, { configuredId: old.raidTrapChannelId, topic: 'NÃO ESCREVA AQUI: quem mandar mensagem neste canal é expulso automaticamente.' });

  const ours = [...new Set([raidCat, recep, atend, equipeCat, chatCat, lojaCat, mediaCat, modCat, voiceCat])].filter(Boolean);
  const keep = new Set([lojaCh, vendasCh, levelUps, updates, botCmds, createCall, botVoice, welcome, form, goodbye, ticketPanel, review, commands, general, media, memes, clips, rankLog, warnLog, banLog, pointsLog, raidTrap, ...ours]);

  // Modo atualizar: tira as calls antigas do setup (Resenha, Casal, Jogando).
  if (!clean && !only) {
    // Só apaga se foi o setup que criou (ele sempre deixa uma permissão para o próprio bot): nunca uma call do servidor.
    const madeBySetup = (c) => c.permissionOverwrites.cache.has(me.id);
    for (const c of [...channels.values()].filter((c) => c && c.type === V && c.parentId === voiceCat && RETIRED_CALLS.has(norm(c.name)) && madeBySetup(c))) {
      if (await c.delete('Setup do Synux: call que não é mais usada').then(() => true).catch(() => false)) { channels.delete(c.id); log.push(`call antiga ${c.name}`); }
    }
  }

  // Modo limpar: apaga tudo o que existia antes (primeiro os canais, depois as categorias).
  // Canais exigidos pelo Discord (regras / avisos da comunidade) não podem ser apagados e ficam.
  if (clean) {
    const protectedIds = new Set([guild.rulesChannelId, guild.publicUpdatesChannelId, guild.safetyAlertsChannelId].filter(Boolean));
    const doomed = [...before].map((id) => channels.get(id)).filter((c) => c && !keep.has(c.id) && !protectedIds.has(c.id));
    doomed.sort((a, b) => (a.type === CAT) - (b.type === CAT));
    let deleted = 0;
    for (const c of doomed) {
      const ok = await c.delete('Setup do Synux (modo limpar)').then(() => true).catch(() => false);
      if (ok) { deleted++; channels.delete(c.id); } else warns.push(`não consegui apagar ${c.type === CAT ? 'a categoria' : 'o canal'} "${c.name}"`);
    }
    log.push(`${deleted} canal(is) antigo(s) apagado(s)`);
    if (protectedIds.size) warns.push('Os canais de regras/avisos da Comunidade não podem ser apagados pelo Discord e foram mantidos.');
  }

  // Ordem das categorias (as outras categorias do servidor ficam depois). Escolhendo canais, a ordem do servidor
  // não muda: só a Anti-raid, se acabou de ser criada, vai para o topo.
  const first = only ? [raidCat].filter((id) => id && !before.has(id)) : ours;
  const others = [...channels.values()].filter((c) => c && c.type === CAT && !first.includes(c.id)).sort((a, b) => a.rawPosition - b.rawPosition).map((c) => c.id);
  if (first.length) {
    await guild.channels.setPositions([...first, ...others].map((id, position) => ({ channel: id, position })))
      .catch((e) => warns.push(`não consegui ordenar as categorias: ${e.message}`));
  }

  const autoReact = clean ? {} : { ...old.autoReact };
  for (const [id, list] of [[media, ['🔥', '😍']], [memes, ['😂', '💀']], [clips, ['🔥', '🐐']]]) if (id && !autoReact[id]) autoReact[id] = list;
  for (const id of Object.keys(autoReact)) if (!channels.has(id)) delete autoReact[id]; // canais que não existem mais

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
    memberCommandsChannelId: botCmds,
    updatesChannelId: updates,
    levelUpChannelId: levelUps,
    botVoiceChannelId: botVoice,
    createCallChannelId: createCall,
    lojaChannelId: lojaCh,
    vendasChannelId: vendasCh,
    levelRoleIds,
    autoReact,
  });
  const cfg = getConfig(guild.id);
  const creator = await creatorMention(guild);

  // O #geral pode não existir quando a pessoa escolhe os canais.
  const chat = general ? `<#${general}>` : 'chat geral';

  // Painéis e textos (só publica se o Synux ainda não tiver mensagem no canal).
  const posts = [
    [form, formPanelMessage, 'painel do formulário'],
    [ticketPanel, ticketPanelMessage, 'painel de tickets'],
    [commands, staffCommandsMessage, 'lista de comandos da equipe', true],
    [general, (g) => generalMessage(g, cfg, creator), 'boas-vindas do #geral', true],
    [botCmds, simpleEmbed(0x22d3ee, 'Canal de comandos', [
      `Aqui é o lugar de usar meus comandos, pra não poluir o ${chat}!`,
      '',
      '`/perfil` • seu nível, XP e tempo em call',
      '`/ranking-xp` • quem tem mais XP no servidor',
      '`/pontos` • `/ranking-pontos` • pontos da equipe na semana',
      '`/ajuda` • todos os comandos',
      '`/sobre` • quem sou eu',
      '',
      'Digita **/** e escolhe o comando na lista.',
    ].join('\n')), 'guia do canal de comandos', true],
    [updates, simpleEmbed(0x22d3ee, 'Novidades do Synux', [
      'Aqui eu aviso tudo o que muda em mim: comandos novos, melhorias e correções.',
      '',
      '• Só eu e o dono do servidor escrevemos aqui',
      '• Ativa as notificações do canal pra não perder nada',
      `• Dúvidas sobre as novidades? Manda no ${chat}`,
    ].join('\n')), 'guia do canal de novidades', true],
    [levelUps, simpleEmbed(0x57f287, 'Subiu de nível', [
      'Toda vez que alguém sobe de nível eu aviso aqui!',
      '',
      'Conversar e ficar em call com a galera dá **XP**',
      'Nos níveis **5, 10, 20, 30 e 50** você ganha um cargo',
      `Veja o seu nível com \`/perfil\`${botCmds ? ` lá no <#${botCmds}>` : ''}`,
    ].join('\n')), 'guia do canal de níveis', true],
    [media, simpleEmbed(0xa855f7, 'Canal de mídia', `Aqui é o lugar das **fotos, vídeos, memes, prints e clipes**!\n\n${RULES_MEDIA}\n• Bate-papo vai lá no ${chat}`), 'regras do #mídia', true],
    [memes, simpleEmbed(0xf0b232, 'Canal de memes', `Solta os **memes, figurinhas e zoeiras** aqui!\n\n• Zoeira sim, ofensa não\n${RULES_MEDIA}\n• Bate-papo vai lá no ${chat}`), 'regras do #memes', true],
    [clips, simpleEmbed(0x22d3ee, 'Canal de clipes', `Mostra aqui teus **clipes de jogo, jogadas insanas e highlights**!\n\n• Vídeo grande? Manda link (YouTube, Medal, Twitch…)\n${RULES_MEDIA}\n• Conversa longa vai no ${chat}`), 'regras do #clipes', true],
    [raidTrap, trapWarningMessage, 'aviso anti-raid', true],
  ];
  // Escolhendo canais, só publica nos escolhidos.
  const picked = new Set(Object.entries({ formChannelId: form, ticketPanelChannelId: ticketPanel, commandsChannelId: commands, generalChannelId: general, memberCommandsChannelId: botCmds, updatesChannelId: updates, levelUpChannelId: levelUps, media, memes, clips, raidTrapChannelId: raidTrap })
    .filter(([key]) => want(key)).map(([, id]) => id));
  for (const [id, build, label, pin] of posts) {
    if (!id || !picked.has(id)) continue;
    const ch = await guild.channels.fetch(id).catch(() => null);
    if (!ch?.isTextBased()) continue;
    // Últimas mensagens + fixadas: em canal movimentado a mensagem do setup já saiu das 10 últimas.
    const recent = [
      ...((await ch.messages.fetch({ limit: 10 }).catch(() => null))?.values() || []),
      ...((await ch.messages.fetchPins().catch(() => null))?.items.map((i) => i.message) || []),
    ];
    const payload = build(guild);
    const title = payload.embeds?.[0]?.data?.title;
    // Compara sem emoji e sem o nome do bot: assim acha também os painéis de antes da troca de Randolinha para Synux.
    const key = (t) => norm(String(t || '').replace(/randolinha|synux/gi, ''));
    const mine = recent.find((m) => m.author.id === me.id && title && key(m.embeds[0]?.title) === key(title));
    if (mine) {
      const same = mine.embeds[0].title === title && mine.embeds[0].description === payload.embeds[0].data.description && JSON.stringify(mine.embeds[0].fields.map((f) => f.value)) === JSON.stringify((payload.embeds[0].data.fields || []).map((f) => f.value));
      if (!same && await mine.edit(payload).then(() => true).catch(() => false)) log.push(`${label} atualizado`);
      continue;
    }
    if (recent?.some((m) => m.author.id === me.id)) continue;
    const msg = await ch.send(payload).catch((e) => { warns.push(`não consegui publicar em <#${id}>: ${e.message}`); return null; });
    if (!msg) continue;
    if (pin) await msg.pin().catch(() => {});
    log.push(`${label} publicado`);
  }

  // Loja: o painel vai no #comprar e as vendas no #vendas-concluídas.
  if (lojaOn && lojaCh && want('lojaChannelId')) {
    const r = await loja.publicarPainel(guild, lojaCh).catch((e) => { warns.push(`não consegui publicar a loja: ${e.message}`); return null; });
    if (r === 'publicado') log.push('painel da loja publicado');
  }
  if (lojaOn && vendasCh && want('vendasChannelId')) loja.definirCanalVendas(guild.id, vendasCh);

  if (only) {
    if (usesMember) warns.push(`Parte desses canais só aparece para quem tem o cargo <@&${memberRole}>.${form ? ` Quem for aprovado em <#${form}> ganha ele sozinho.` : ''} Para quem já está no servidor, dê o cargo em Configurações do servidor > Cargos.`);
    if (want('rankLogChannelId') && !cfg.rankRoleIds.length) warns.push('Para usar **/upar** e **/rebaixar**, defina os níveis de cargo com `/configurar niveis`.');
    return { ok: true, commandsChannelId: commands, message: `**Canais prontos!**\n${log.join('\n')}${warns.length ? `\n\n${warns.join('\n')}` : ''}\n\nQuer mais algum? Use \`/setup modo: Escolher canais\` de novo.` };
  }

  const tips = [];
  if (guild.roles.everyone.permissions.has(P.MentionEveryone)) {
    tips.push('Qualquer pessoa do servidor pode marcar **@everyone** (permissão do @everyone). Recomendo tirar em Configurações do servidor > Cargos > @everyone.');
  }
  if (!cfg.rankRoleIds.length) tips.push('Para usar **/upar**, **/rebaixar** e os **tickets com pontos**, defina os níveis de cargo com `/configurar niveis`.');
  tips.push(`Use os comandos em <#${commands}>: só a equipe e o dono veem esse canal.`);
  tips.push('Quem for aprovado no formulário ganha **Membro** e passa a ver chat, mídia e voz.');
  tips.push('Quem entrar em **Criar call** ganha uma call só sua. Conversar e ficar em call dá **XP** (`/perfil`, `/ranking-xp`).');

  return {
    ok: true,
    commandsChannelId: commands,
    message: `**Setup concluído!**\n${log.length ? log.join('\n') : 'Tudo já existia; só atualizei a configuração.'}${warns.length ? `\n\n${warns.join('\n')}` : ''}\n\n${tips.join('\n')}`,
  };
}

module.exports = { runSetup, missingPermissions, REQUIRED_PERMISSIONS, CATALOG, catalogStatus, withDependencies };
