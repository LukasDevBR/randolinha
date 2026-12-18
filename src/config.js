const db = require('./db');

const BOT_NAME = 'Synux';
const OWNER_TAG = '@tio_rafas'; // dono/criador do Synux
const HOME_SERVER_NAME = 'Proibido Randolas'; // servidor de origem
// Pasta com TERMOS.md e PRIVACIDADE.md (o repositório precisa continuar público).
const LEGAL_URL = 'https://github.com/LukasDevBR/synux/blob/main/docs';
const SITE_URL = 'https://lukasdevbr.github.io/synux/';

// Textos padrão (editáveis no painel web e no /configurar texto).
// Variáveis: {usuario} menção, {nome} nome, {servidor}, {membros} total de membros,
// {canal_formulario}, {motivo}, {idade_minima}
const DEFAULT_TEXTS = {
  welcome:
    'Seja bem-vindo(a) ao **{servidor}**, {usuario}!\n' +
    'Você é o membro nº **{membros}**. Para liberar seu acesso, preencha o formulário em {canal_formulario}. ' +
    'A equipe vai analisar e te responder em breve!',
  goodbye:
    '**{nome}** saiu do **{servidor}**.\nVolte sempre! As portas estão abertas. Agora somos **{membros}** membros.',
  approved:
    'Parabéns, **{nome}**! Seu formulário no **{servidor}** foi **APROVADO**.\n' +
    'Seu acesso já está liberado. Leia as regras, se apresente e aproveite — seja muito bem-vindo(a) à família!',
  rejected:
    'Olá, **{nome}**. A equipe do **{servidor}** analisou seu formulário e, infelizmente, ele foi **RECUSADO** desta vez.\n' +
    '**Motivo:** {motivo}\n' +
    'Se achar que houve algum engano, você pode revisar suas respostas e enviar um novo formulário.',
  underage:
    'Olá, **{nome}**. Para participar do **{servidor}** é preciso ter pelo menos **{idade_minima} anos**. ' +
    'Por isso, seu formulário não pôde ser aceito. Obrigado pelo interesse!',
};

const CONFIG_KEYS = [
  'welcomeChannelId', // canal de boas-vindas
  'goodbyeChannelId', // canal de "volte sempre"
  'formChannelId', // canal onde fica o botão do formulário
  'reviewChannelId', // canal (privado da equipe) que recebe os formulários
  'ticketPanelChannelId', // canal onde fica o menu de tickets
  'ticketCategoryId', // categoria onde os tickets são criados
  'memberRoleId', // cargo dado ao aprovado
  'staffRoleId', // cargo "Equipe"
  'rankLogChannelId', // anúncios de up / rebaixamento
  'warnLogChannelId', // registro de advertências
  'banLogChannelId', // canal de banidos
  'warn1RoleId', // cargo da 1ª advertência
  'warn2RoleId', // cargo da 2ª advertência
  'pointsChannelId', // ranking semanal de pontos
  'raidTrapChannelId', // canal-armadilha anti-raid (quem escrever é expulso)
];

const RANK_SLOTS = 6; // quantos níveis de cargo o painel deixa configurar

/** Configuração de um servidor, com os valores padrão preenchidos. */
function getConfig(guildId) {
  if (!guildId) throw new Error('getConfig precisa do guildId');
  const saved = db.guild(guildId).config;
  const cfg = { minAge: 16, setNickname: true };
  for (const key of CONFIG_KEYS) cfg[key] = saved[key] || '';
  if (saved.minAge) cfg.minAge = Number(saved.minAge);
  if (saved.setNickname !== undefined) cfg.setNickname = !!saved.setNickname;
  cfg.rankRoleIds = Array.isArray(saved.rankRoleIds) ? saved.rankRoleIds.filter(Boolean) : []; // do mais baixo ao mais alto
  cfg.maxWarnings = 3; // na 3ª advertência o membro é banido
  cfg.pointsPerTicket = Number(saved.pointsPerTicket) || 10;
  cfg.weeklyGoal = Number(saved.weeklyGoal) || 100;
  cfg.texts = { ...DEFAULT_TEXTS, ...(saved.texts || {}) };
  // Canais criados pelo /setup (fora do painel): chat geral e comandos da equipe.
  cfg.generalChannelId = saved.generalChannelId || '';
  cfg.commandsChannelId = saved.commandsChannelId || '';
  cfg.botVoiceChannelId = saved.botVoiceChannelId || ''; // call "Trabalhando" onde o bot fica 24/7
  cfg.memberCommandsChannelId = saved.memberCommandsChannelId || ''; // canal de comandos dos membros
  cfg.updatesChannelId = saved.updatesChannelId || ''; // #novidades(avisos de atualização do bot)
  cfg.levelUpChannelId = saved.levelUpChannelId || ''; // #subiu-de-nível(avisos de nível)
  cfg.createCallChannelId = saved.createCallChannelId || ''; // "Criar call" (calls temporárias)
  cfg.lojaChannelId = saved.lojaChannelId || ''; // #comprar (painel da loja)
  cfg.vendasChannelId = saved.vendasChannelId || ''; // #vendas-concluídas (vendas e avaliações)
  cfg.levelRoleIds = saved.levelRoleIds && typeof saved.levelRoleIds === 'object' ? { ...saved.levelRoleIds } : {}; // nível -> cargo
  // canalId -> lista de emojis das reações automáticas
  cfg.autoReact = {};
  if (saved.autoReact && typeof saved.autoReact === 'object') {
    for (const [ch, list] of Object.entries(saved.autoReact)) if (Array.isArray(list) && list.length) cfg.autoReact[ch] = list.map(String);
  }
  return cfg;
}

/** Salva alterações na configuração de um servidor. */
function setConfig(guildId, patch) {
  const g = db.guild(guildId);
  g.config = { ...g.config, ...patch };
  db.save();
}

function render(text, vars) {
  return String(text).replace(/\{(\w+)\}/g, (m, key) => (vars[key] !== undefined ? String(vars[key]) : m));
}

module.exports = { BOT_NAME, OWNER_TAG, HOME_SERVER_NAME, LEGAL_URL, SITE_URL, DEFAULT_TEXTS, CONFIG_KEYS, RANK_SLOTS, getConfig, setConfig, render };
