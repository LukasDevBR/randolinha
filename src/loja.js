// Loja: cada servidor conecta o próprio Mercado Pago (OAuth), cadastra produtos com estoque e vende por Pix.
// O dinheiro cai na conta do vendedor; a plataforma (a aplicação do dono do Synux) fica com LOJA_TAXA por cento.
// A confirmação é por consulta periódica ao pagamento, então o servidor do bot não precisa ficar aberto na internet.
const crypto = require('node:crypto');
const {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  escapeMarkdown,
} = require('discord.js');
const db = require('./db');
const { getConfig, SITE_URL } = require('./config');
const tickets = require('./tickets');

const MP = 'https://api.mercadopago.com';
const PIX_MINUTOS = 31; // o Mercado Pago exige no mínimo 30 minutos de validade
const FECHAR_TICKET_MS = 5 * 60 * 1000; // ticket de compra vencida/cancelada fecha depois de 5 minutos
const SEGURAR_MS = 2 * 60 * 60 * 1000; // sem confirmar o cancelamento no Mercado Pago, o item fica preso até 2 h depois do vencimento
const LIMITE_SEM_PAGAR = 3; // Pix vencidos/cancelados por pessoa em 1 hora antes de bloquear novas compras
const encerrando = new Set(); // pedidos sendo encerrados agora (botão Cancelar e vigia ao mesmo tempo)

/** O pagamento é mesmo deste pedido, aprovado e no valor certo? */
const aprovado = (pg, pedido) => pg?.status === 'approved' && pg.external_reference === `synux-${pedido.id}` && Math.round(Number(pg.transaction_amount) * 100) === pedido.valor;

/** Comentário público: sem links e sem formatação (ninguém usa a avaliação para golpe ou propaganda). */
const limparComentario = (t) => escapeMarkdown(String(t).replace(/\s+/g, ' ').trim().replace(/(https?:\/\/|www\.|discord(app)?\.(gg|com\/invite))\S*/gi, '[link removido]')).slice(0, 300);
const ephemeral = (content) => ({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });

const env = () => ({
  clientId: process.env.MP_CLIENT_ID,
  secret: process.env.MP_CLIENT_SECRET,
  redirect: process.env.MP_REDIRECT_URI || `${SITE_URL}mp/`,
  taxa: Number(process.env.LOJA_TAXA ?? 3),
});
const ativa = () => !!(env().clientId && env().secret);
/** A loja está ligada no bot e este servidor já conectou um Mercado Pago? */
const conectada = (guildId) => ativa() && !!db.guild(guildId).loja?.vendedor;

// ===== Dinheiro (sempre em centavos) =====
const reais = (centavos) => (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
/** "12,50", "12.50", "R$ 12" -> 1250. Inválido -> null. */
function lerPreco(texto) {
  const t = String(texto).replace(/r\$|\s/gi, '');
  if (!/^\d{1,6}([.,]\d{1,2})?$/.test(t)) return null;
  return Math.round(Number(t.replace(',', '.')) * 100);
}
const taxaDe = (centavos) => Math.round((centavos * env().taxa) / 100);

// ===== Segredos dos vendedores: tokens guardados criptografados no db.json =====
const chave = () => crypto.createHash('sha256').update(`synux-loja:${env().secret}`).digest();
function cifrar(texto) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', chave(), iv);
  const dados = Buffer.concat([c.update(texto, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), dados].map((b) => b.toString('base64')).join('.');
}
function decifrar(texto) {
  const [iv, tag, dados] = texto.split('.').map((p) => Buffer.from(p, 'base64'));
  const d = crypto.createDecipheriv('aes-256-gcm', chave(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(dados), d.final()]).toString('utf8');
}

// O "state" do OAuth amarra a conexão ao servidor e à pessoa que clicou, e vale 15 minutos.
const assinar = (t) => crypto.createHmac('sha256', chave()).update(t).digest('base64url').slice(0, 22);
function criarState(guildId, userId) {
  const base = `${guildId}.${userId}.${Date.now().toString(36)}`;
  return `${base}.${assinar(base)}`;
}
function conferirState(state, guildId, userId) {
  const [g, u, t, sig] = String(state).split('.');
  const base = `${g}.${u}.${t}`;
  const ok = sig && sig.length === 22 && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(assinar(base)));
  return ok && g === guildId && u === userId && Date.now() - parseInt(t, 36) < 15 * 60 * 1000;
}

// ===== Dados =====
function loja(guildId) {
  const g = db.guild(guildId);
  g.loja ||= { produtos: [], paineis: [] };
  return g.loja;
}
const pedidos = () => (db.data.orders ||= []);

// ===== Mercado Pago =====
async function mp(metodo, caminho, token, corpo, idem) {
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  if (idem) headers['X-Idempotency-Key'] = idem;
  const r = await fetch(MP + caminho, { method: metodo, headers, body: corpo && JSON.stringify(corpo) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(`Mercado Pago ${r.status}: ${j.message || j.error || 'erro'}`);
    e.status = r.status;
    throw e;
  }
  return j;
}

async function trocarToken(corpo) {
  const { clientId, secret } = env();
  const r = await fetch(`${MP}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_id: clientId, client_secret: secret, ...corpo }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(j.message || j.error_description || j.error || `erro ${r.status}`);
  return {
    access: cifrar(j.access_token),
    refresh: j.refresh_token ? cifrar(j.refresh_token) : null,
    expiraEm: Date.now() + (Number(j.expires_in) || 15552000) * 1000,
    mpUserId: j.user_id,
  };
}

// Conta do Mercado Pago dona da aplicação (a plataforma). Vendas dela mesma não levam taxa:
// o Mercado Pago recusa application_fee quando quem recebe é o próprio dono da aplicação.
let donoMP;
async function idDonoMP() {
  if (donoMP) return donoMP;
  try {
    const { clientId, secret } = env();
    const r = await fetch(`${MP}/oauth/token`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_id: clientId, client_secret: secret, grant_type: 'client_credentials' }) });
    const j = await r.json().catch(() => ({}));
    donoMP = j.user_id || (j.access_token && (await mp('GET', '/users/me', j.access_token).catch(() => null))?.id) || null;
  } catch (e) {
    console.error('[loja] Não consegui ver a conta dona da aplicação:', e.message);
  }
  return donoMP;
}

/** Token do vendedor, renovado quando falta menos de 30 dias para vencer. */
async function tokenDo(guildId) {
  const l = loja(guildId);
  if (!l.vendedor) return null;
  if (l.vendedor.refresh && l.vendedor.expiraEm - Date.now() < 30 * 24 * 60 * 60 * 1000) {
    try {
      const novo = await trocarToken({ grant_type: 'refresh_token', refresh_token: decifrar(l.vendedor.refresh) });
      l.vendedor = { ...l.vendedor, ...novo };
      db.save();
    } catch (e) {
      console.error('[loja] Não renovei o token do vendedor:', guildId, e.message);
    }
  }
  return decifrar(l.vendedor.access);
}

/** Data no formato que o Mercado Pago aceita: 2026-12-18T15:30:00.000-03:00 */
function dataMP(ms) {
  return new Date(ms - 3 * 60 * 60 * 1000).toISOString().replace('Z', '-03:00');
}

// ===== Telas =====
// O painel do canal só explica como comprar; a lista com preço e estoque abre em "Ver produtos".
const COMO_COMPRAR = [
  '1. Clique em **Ver produtos** e escolha o que quer.',
  '2. Digite o seu e-mail. O bot abre um ticket só seu com o Pix.',
  '3. Pague pelo QR Code ou pelo Pix copia e cola em até 30 minutos.',
  '4. Assim que o pagamento cai, o produto aparece no ticket e na sua DM.',
  '',
  'Perdeu o produto? Clique em **Meu pedido**.',
].join('\n');

function painelMensagem(guild) {
  const v = loja(guild.id).vitrine || {};
  const embed = new EmbedBuilder()
    .setColor(0x9b5cff)
    .setAuthor({ name: `${guild.name} • LOJA`.slice(0, 256) })
    .setTitle((v.titulo || 'Como comprar').slice(0, 256))
    .setDescription((v.descricao || COMO_COMPRAR).slice(0, 4096))
    .setFooter({ text: 'Pagamento por Pix com Mercado Pago' });
  const icone = guild.iconURL?.({ size: 256 });
  if (icone) embed.setThumbnail(icone);
  return {
    embeds: [embed],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('loja:abrir').setLabel('Ver produtos').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('loja:meus').setLabel('Meu pedido').setStyle(ButtonStyle.Secondary),
    )],
  };
}

/** A lista que abre em "Ver produtos": preço e estoque de cada um, e o menu para comprar. */
function vitrineMensagem(guild) {
  const l = loja(guild.id);
  const embed = new EmbedBuilder().setColor(0x9b5cff).setTitle('Produtos');
  for (const p of l.produtos.slice(0, 25)) {
    const estoque = p.itens.length ? `${p.itens.length} em estoque` : '**Esgotado**';
    embed.addFields({ name: p.nome.slice(0, 256), value: `**${reais(p.preco)}** no Pix\n${estoque}${p.descricao ? `\n${p.descricao}` : ''}`.slice(0, 1024), inline: true });
  }
  if (!l.produtos.length) embed.setDescription('Nenhum produto ainda.');
  const comEstoque = l.produtos.filter((p) => p.itens.length);
  if (l.produtos.length && !comEstoque.length) embed.setDescription('Tudo esgotado no momento. Volte mais tarde.');
  const components = comEstoque.length ? [new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder().setCustomId('loja:comprar').setPlaceholder('Escolha o que você quer comprar')
      .addOptions(comEstoque.slice(0, 25).map((p) => ({ value: String(p.id), label: p.nome.slice(0, 100), description: `${reais(p.preco)} • ${p.itens.length} em estoque`.slice(0, 100) }))),
  )] : [];
  return { embeds: [embed], components, flags: MessageFlags.Ephemeral };
}

/** Publica o painel num canal (ou só atualiza, se já tem um lá). Usado pelo /setup. */
async function publicarPainel(guild, channelId) {
  const l = loja(guild.id);
  const canal = await guild.channels.fetch(channelId).catch(() => null);
  if (!canal?.isTextBased()) return null;
  const ja = l.paineis.find((p) => p.channelId === channelId);
  if (ja && (await canal.messages.fetch(ja.messageId).catch(() => null))) { await atualizarPaineis(guild); return 'atualizado'; }
  const m = await canal.send(painelMensagem(guild));
  l.paineis = l.paineis.filter((p) => p.channelId !== channelId).concat({ channelId, messageId: m.id });
  db.save();
  return 'publicado';
}
function definirCanalVendas(guildId, channelId) {
  const l = loja(guildId);
  if (l.canalVendas !== channelId) { l.canalVendas = channelId; db.save(); }
}

const NOTAS = ['Péssimo', 'Ruim', 'Fraco', 'Bom', 'Muito bom', 'Excelente'];
const estrelas = (n) => '★'.repeat(n) + '☆'.repeat(5 - n);

/** Atualiza os painéis já publicados (estoque mudou). Painel apagado sai da lista. */
async function atualizarPaineis(guild) {
  const l = loja(guild.id);
  const msg = painelMensagem(guild);
  const vivos = [];
  for (const p of l.paineis) {
    const canal = await guild.channels.fetch(p.channelId).catch(() => null);
    const m = canal && (await canal.messages.fetch(p.messageId).catch(() => null));
    if (m) { vivos.push(p); await m.edit(msg).catch(() => {}); }
  }
  if (vivos.length !== l.paineis.length) { l.paineis = vivos; db.save(); }
}

function compraBotoes(pedido, ativo) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`loja:copiar:${pedido.id}`).setLabel('Copiar código Pix').setStyle(ButtonStyle.Primary).setDisabled(!ativo),
    new ButtonBuilder().setCustomId(`loja:cancelar:${pedido.id}`).setLabel('Cancelar compra').setStyle(ButtonStyle.Danger).setDisabled(!ativo),
  );
}

// ===== Comando /loja =====
async function comando(interaction, isStaff) {
  const sub = interaction.options.getSubcommand();
  const guild = interaction.guild;
  if (!ativa()) return interaction.reply(ephemeral('A loja ainda não está disponível neste bot.'));
  const l = loja(guild.id);
  const dono = interaction.user.id === guild.ownerId; // só o dono do servidor escolhe a conta que recebe

  if (sub === 'conectar' || sub === 'desconectar') {
    if (!dono) return interaction.reply(ephemeral('Só o dono do servidor conecta ou desconecta a conta do Mercado Pago.'));
    if (sub === 'desconectar') {
      if (pedidos().some((p) => p.guildId === guild.id && p.status === 'pendente')) return interaction.reply(ephemeral('Tem compra esperando pagamento. Espere ela terminar para desconectar.'));
      delete l.vendedor;
      db.save();
      return interaction.reply(ephemeral('Conta do Mercado Pago desconectada. Para cortar o acesso de vez, remova o Synux em "Aplicações conectadas" no Mercado Pago.'));
    }
    const { clientId, redirect } = env();
    const url = `https://auth.mercadopago.com.br/authorization?${new URLSearchParams({ client_id: clientId, response_type: 'code', platform_id: 'mp', state: criarState(guild.id, interaction.user.id), redirect_uri: redirect })}`;
    return interaction.reply({
      ...ephemeral([
        l.vendedor ? 'Este servidor já tem uma conta conectada. Conectar de novo troca a conta.' : 'Conecte a conta do Mercado Pago que vai **receber** as vendas.',
        '',
        '1. Clique em **Abrir o Mercado Pago**, entre na sua conta e autorize.',
        '2. Você volta para o site do Synux, que mostra um código. Copie.',
        '3. Clique em **Colar código** aqui e cole. O código vale 10 minutos.',
        '',
        `Taxa da plataforma: ${env().taxa}% por venda, além da taxa do próprio Mercado Pago.`,
      ].join('\n')),
      components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Abrir o Mercado Pago').setURL(url),
        new ButtonBuilder().setCustomId('loja:colar').setLabel('Colar código').setStyle(ButtonStyle.Success),
      )],
    });
  }

  if (!isStaff) return interaction.reply(ephemeral('Só a equipe mexe na loja.'));

  if (sub === 'produto-criar') {
    const preco = lerPreco(interaction.options.getString('preco', true));
    if (!preco || preco < 100) return interaction.reply(ephemeral('Preço inválido. Use algo como 15 ou 15,90 (mínimo R$ 1,00).'));
    if (l.produtos.length >= 25) return interaction.reply(ephemeral('O painel aceita até 25 produtos.'));
    const nome = interaction.options.getString('nome', true).trim();
    l.produtos.push({ id: db.nextId('produto'), nome, preco, descricao: interaction.options.getString('descricao')?.trim() || '', itens: [] });
    db.save();
    await atualizarPaineis(guild);
    return interaction.reply(ephemeral(`Produto **${nome}** criado por ${reais(preco)}. Agora coloque estoque com \`/loja estoque\`.`));
  }

  const produto = l.produtos.find((p) => p.id === interaction.options.getInteger('produto'));
  if (sub === 'estoque') {
    if (!produto) return interaction.reply(ephemeral('Produto não encontrado. Veja a lista em `/loja produtos`.'));
    // Abre com o estoque atual para editar (apagar linhas = tirar do estoque). Se não couber no formulário, só acrescenta.
    const atual = produto.itens.join('\n');
    const editar = atual.length <= 4000;
    const campo = new TextInputBuilder().setCustomId('itens').setStyle(TextInputStyle.Paragraph).setMaxLength(4000).setRequired(false)
      .setLabel(editar ? 'Um item por linha. Apague o que quer tirar' : 'Estoque grande: escreva só os itens novos');
    if (editar && atual) campo.setValue(atual);
    return interaction.showModal(new ModalBuilder().setCustomId(`loja:estoque:${produto.id}:${editar ? 'editar' : 'somar'}`).setTitle(`Estoque: ${produto.nome}`.slice(0, 45)).addComponents(new ActionRowBuilder().addComponents(campo)));
  }
  if (sub === 'produto-remover') {
    if (!produto) return interaction.reply(ephemeral('Produto não encontrado.'));
    if (pedidos().some((p) => p.guildId === guild.id && p.produtoId === produto.id && p.status === 'pendente')) return interaction.reply(ephemeral('Tem compra desse produto esperando pagamento. Tente de novo em alguns minutos.'));
    l.produtos = l.produtos.filter((p) => p !== produto);
    db.save();
    await atualizarPaineis(guild);
    return interaction.reply(ephemeral(`Produto **${produto.nome}** removido, com ${produto.itens.length} item(ns) que estavam no estoque.`));
  }
  if (sub === 'produtos') {
    const vendas = (id) => pedidos().filter((p) => p.guildId === guild.id && p.produtoId === id && p.status === 'pago').length;
    const conta = l.vendedor ? 'Mercado Pago conectado.' : 'Mercado Pago **não conectado**: use `/loja conectar`.';
    const lista = l.produtos.map((p) => `**${p.nome}** — ${reais(p.preco)} • estoque ${p.itens.length} • vendidos ${vendas(p.id)}`).join('\n');
    return interaction.reply(ephemeral(`${conta}\n\n${lista || 'Nenhum produto. Crie com `/loja produto-criar`.'}`));
  }
  if (sub === 'painel') {
    const titulo = interaction.options.getString('titulo');
    const descricao = interaction.options.getString('descricao');
    if (titulo || descricao) l.vitrine = { titulo: titulo || l.vitrine?.titulo, descricao: descricao?.replace(/\\n/g, '\n') || l.vitrine?.descricao };
    const m = await interaction.channel.send(painelMensagem(guild));
    l.paineis.push({ channelId: m.channelId, messageId: m.id });
    db.save();
    await atualizarPaineis(guild);
    return interaction.reply(ephemeral('Painel da loja publicado. Ele se atualiza sozinho quando o estoque muda.'));
  }
  if (sub === 'canal-vendas') {
    l.canalVendas = interaction.options.getChannel('canal', true).id;
    db.save();
    return interaction.reply(ephemeral(`Cada venda vai ser registrada em <#${l.canalVendas}>.`));
  }
}

/** Sugestões do campo "produto" nos comandos. */
async function autocomplete(interaction) {
  const busca = String(interaction.options.getFocused()).toLowerCase();
  const lista = loja(interaction.guildId).produtos.filter((p) => p.nome.toLowerCase().includes(busca)).slice(0, 25);
  return interaction.respond(lista.map((p) => ({ name: `${p.nome} (${reais(p.preco)}, estoque ${p.itens.length})`.slice(0, 100), value: p.id })));
}

// ===== Botões, menus e formulários =====
async function interacao(interaction, isStaff) {
  const [, acao, id] = interaction.customId.split(':');
  const guild = interaction.guild;
  const l = loja(guild.id);

  if (acao === 'colar') {
    return interaction.showModal(new ModalBuilder().setCustomId('loja:codigo').setTitle('Conectar Mercado Pago').addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('codigo').setLabel('Código que apareceu no site do Synux').setStyle(TextInputStyle.Paragraph).setMaxLength(500).setRequired(true)),
    ));
  }

  if (acao === 'codigo') {
    if (interaction.user.id !== guild.ownerId) return interaction.reply(ephemeral('Só o dono do servidor conecta a conta do Mercado Pago.'));
    const [state, code] = interaction.fields.getTextInputValue('codigo').trim().split('~');
    if (!code || !conferirState(state, guild.id, interaction.user.id)) return interaction.reply(ephemeral('Esse código não é deste servidor, é de outra pessoa ou já venceu. Use `/loja conectar` de novo.'));
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      const trocou = !!l.vendedor;
      l.vendedor = { ...(await trocarToken({ grant_type: 'authorization_code', code, redirect_uri: env().redirect, test_token: 'false' })), conectadoPor: interaction.user.id, conectadoEm: new Date().toISOString() };
      db.save();
      console.log(`[loja] Mercado Pago ${trocou ? 'trocado' : 'conectado'} em ${guild.id} por ${interaction.user.id}`);
      return interaction.editReply('Mercado Pago conectado! Agora rode `/setup` para criar a categoria **Loja online** (#comprar e #vendas-concluídas) e cadastre os produtos com `/loja produto-criar`.');
    } catch (e) {
      console.error('[loja] Erro ao conectar:', e.message);
      return interaction.editReply('O Mercado Pago recusou o código (ele vale 10 minutos e só funciona uma vez). Use `/loja conectar` de novo.');
    }
  }

  if (acao === 'estoque') {
    if (!isStaff) return interaction.reply(ephemeral('Sem permissão.'));
    const produto = l.produtos.find((p) => p.id === Number(id));
    if (!produto) return interaction.reply(ephemeral('Esse produto não existe mais.'));
    let itens = interaction.fields.getTextInputValue('itens').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    if (interaction.customId.split(':')[3] === 'editar') {
      // Alguém pode ter comprado enquanto o formulário estava aberto: item reservado ou vendido não volta ao estoque.
      const saiu = new Set(pedidos().filter((p) => p.guildId === guild.id && p.produtoId === produto.id && ['pendente', 'pago'].includes(p.status) && p.item).map((p) => p.item));
      itens = itens.filter((i) => !saiu.has(i));
      const antes = produto.itens.length;
      produto.itens = itens;
      db.save();
      await interaction.reply(ephemeral(`Estoque de **${produto.nome}** salvo: ${antes} antes, ${produto.itens.length} agora.`));
      return atualizarPaineis(guild);
    }
    if (!itens.length) return interaction.reply(ephemeral('Nenhum item escrito.'));
    produto.itens.push(...itens);
    db.save();
    await interaction.reply(ephemeral(`${itens.length} item(ns) adicionado(s) em **${produto.nome}**. Estoque agora: ${produto.itens.length}.`));
    return atualizarPaineis(guild);
  }

  if (acao === 'abrir') return interaction.reply(vitrineMensagem(guild));

  if (acao === 'meus') {
    const meus = pedidos().filter((p) => p.guildId === guild.id && p.compradorId === interaction.user.id && p.status !== 'falhou').slice(-5).reverse();
    if (!meus.length) return interaction.reply(ephemeral('Você ainda não comprou nada aqui.'));
    const nomeStatus = { pendente: 'esperando pagamento', pago: 'pago e entregue', expirado: 'Pix venceu', cancelado: 'cancelado' };
    const linhas = meus.map((p) => `**Pedido #${p.id}** • ${p.produtoNome} • ${reais(p.valor)} • ${nomeStatus[p.status] || p.status} • <t:${Math.floor(new Date(p.criadoEm).getTime() / 1000)}:R>${p.status === 'pendente' || p.status === 'pago' ? ` • <#${p.channelId}>` : ''}${p.status === 'pago' && p.item ? `\n> Produto: ||${escapeMarkdown(p.item).slice(0, 300)}||` : ''}`);
    return interaction.reply(ephemeral(`Seus últimos pedidos:\n${linhas.join('\n')}`.slice(0, 2000)));
  }

  if (acao === 'comprar') {
    const produto = l.produtos.find((p) => p.id === Number(interaction.values[0]));
    if (!l.vendedor) return interaction.reply(ephemeral('A loja deste servidor ainda não está pronta para receber pagamentos.'));
    if (!produto?.itens.length) return interaction.reply(ephemeral('Esse produto esgotou.'));
    const aberto = pedidos().find((p) => p.guildId === guild.id && p.compradorId === interaction.user.id && p.status === 'pendente');
    if (aberto) return interaction.reply(ephemeral(`Você já tem uma compra esperando pagamento: <#${aberto.channelId}>`));
    return interaction.showModal(new ModalBuilder().setCustomId(`loja:email:${produto.id}`).setTitle(`Comprar: ${produto.nome}`.slice(0, 45)).addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('email').setLabel('Seu e-mail (o Mercado Pago exige no Pix)').setStyle(TextInputStyle.Short).setMaxLength(120).setRequired(true)),
    ));
  }

  if (acao === 'email') return criarPedido(interaction, Number(id));

  if (acao === 'nota' || acao === 'avaliar') {
    const pedido = pedidos().find((p) => p.id === Number(id) && p.guildId === guild.id);
    if (!pedido || pedido.status !== 'pago') return interaction.reply(ephemeral('Compra não encontrada.'));
    if (interaction.user.id !== pedido.compradorId) return interaction.reply(ephemeral('Só quem comprou pode avaliar.'));
    if (pedido.avaliacao) return interaction.reply(ephemeral('Você já avaliou essa compra. Obrigado!'));
    if (acao === 'nota') {
      const nota = Number(interaction.values[0]);
      return interaction.showModal(new ModalBuilder().setCustomId(`loja:avaliar:${pedido.id}:${nota}`).setTitle(`Sua nota: ${nota} de 5`).addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('comentario').setLabel('Quer deixar um comentário? (opcional)').setStyle(TextInputStyle.Paragraph).setMaxLength(300).setRequired(false)),
      ));
    }
    const nota = Number(interaction.customId.split(':')[3]);
    if (!(nota >= 0 && nota <= 5)) return interaction.reply(ephemeral('Nota inválida.'));
    pedido.avaliacao = { nota, comentario: limparComentario(interaction.fields.getTextInputValue('comentario')), em: new Date().toISOString() };
    db.save();
    if (pedido.vendaMsg) {
      const canal = await guild.channels.fetch(pedido.vendaMsg.channelId).catch(() => null);
      const msg = canal && (await canal.messages.fetch(pedido.vendaMsg.messageId).catch(() => null));
      await msg?.edit({ embeds: [vendaEmbed(pedido)], allowedMentions: { parse: [] } }).catch(() => {});
    }
    await interaction.message?.edit({ content: `Nota enviada: ${estrelas(nota)} ${nota}/5. Obrigado!`, components: [] }).catch(() => {});
    return interaction.reply(ephemeral('Obrigado pela avaliação!'));
  }

  const pedido = pedidos().find((p) => p.id === Number(id) && p.guildId === guild.id);
  if (!pedido) return interaction.reply(ephemeral('Compra não encontrada.'));

  if (acao === 'copiar') {
    if (pedido.status !== 'pendente') return interaction.reply(ephemeral('Essa compra não está mais esperando pagamento.'));
    return interaction.reply(ephemeral(pedido.pixCodigo)); // texto puro: no celular é só segurar e copiar
  }
  if (acao === 'cancelar') {
    if (interaction.user.id !== pedido.compradorId && !isStaff) return interaction.reply(ephemeral('Só quem comprou ou a equipe pode cancelar.'));
    if (pedido.status !== 'pendente') return interaction.reply(ephemeral('Essa compra já terminou.'));
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await encerrar(interaction.client, pedido, 'cancelado');
    return interaction.editReply(pedido.status === 'pago' ? 'O pagamento já tinha caído, então a compra foi entregue.' : pedido.status === 'pendente' ? 'Não consegui cancelar no Mercado Pago agora. Tente de novo em instantes.' : 'Compra cancelada.');
  }
}

async function criarPedido(interaction, produtoId) {
  const guild = interaction.guild;
  const l = loja(guild.id);
  const email = interaction.fields.getTextInputValue('email').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return interaction.reply(ephemeral('E-mail inválido. Tente de novo.'));
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  // Reserva o item na hora (código síncrono: dois compradores nunca levam o mesmo item).
  const produto = l.produtos.find((p) => p.id === produtoId);
  if (!produto?.itens.length) return interaction.editReply('Esse produto esgotou.');
  if (pedidos().some((p) => p.guildId === guild.id && p.compradorId === interaction.user.id && p.status === 'pendente')) return interaction.editReply('Você já tem uma compra esperando pagamento.');
  // Segurar estoque gerando Pix sem pagar: depois de alguns, espera 1 hora.
  const umaHora = Date.now() - 60 * 60 * 1000;
  const semPagar = pedidos().filter((p) => p.guildId === guild.id && p.compradorId === interaction.user.id && ['expirado', 'cancelado'].includes(p.status) && new Date(p.criadoEm).getTime() > umaHora).length;
  if (semPagar >= LIMITE_SEM_PAGAR) return interaction.editReply('Você gerou vários Pix sem pagar. Espere uma hora para comprar de novo.');
  const pedido = {
    id: db.nextId('order'), guildId: guild.id, compradorId: interaction.user.id, produtoId, produtoNome: produto.nome,
    valor: produto.preco, taxa: taxaDe(produto.preco), item: produto.itens.shift(), status: 'pendente',
    criadoEm: new Date().toISOString(), expiraEm: Date.now() + PIX_MINUTOS * 60 * 1000,
  };
  pedidos().push(pedido);
  db.save();

  const desfazer = async (msg) => {
    produto.itens.unshift(pedido.item);
    pedido.status = 'falhou';
    delete pedido.item;
    db.save();
    await atualizarPaineis(guild);
    return interaction.editReply(msg);
  };

  let pagamento;
  try {
    const token = await tokenDo(guild.id);
    const dono = await idDonoMP();
    if (dono && String(l.vendedor.mpUserId) === String(dono)) { pedido.taxa = 0; db.save(); }
    const corpo = {
      transaction_amount: pedido.valor / 100,
      description: `${produto.nome} (${guild.name})`.slice(0, 200),
      payment_method_id: 'pix',
      payer: { email },
      external_reference: `synux-${pedido.id}`,
      date_of_expiration: dataMP(pedido.expiraEm),
    };
    if (pedido.taxa > 0) corpo.application_fee = pedido.taxa / 100;
    pagamento = await mp('POST', '/v1/payments', token, corpo, `synux-${guild.id}-${pedido.id}`);
  } catch (e) {
    console.error('[loja] Erro ao gerar Pix:', guild.id, e.message);
    return desfazer(e.status === 401 ? 'A conta do Mercado Pago desta loja precisa ser conectada de novo. Avise a equipe.' : 'Não consegui gerar o Pix agora. Tente de novo em instantes.');
  }
  const dados = pagamento.point_of_interaction?.transaction_data || {};
  pedido.mpId = pagamento.id;
  pedido.pixCodigo = dados.qr_code;
  db.save();

  // A compra abre como um ticket de Compras: a equipe pode reivindicar e encerrar como qualquer ticket.
  const cfg = getConfig(guild.id);
  const view = PermissionFlagsBits.ViewChannel;
  const talk = [view, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AttachFiles, PermissionFlagsBits.EmbedLinks];
  const overwrites = [
    { id: guild.roles.everyone.id, deny: [view] },
    { id: interaction.user.id, allow: talk },
    { id: interaction.client.user.id, allow: [...talk, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageRoles] },
  ];
  if (cfg.staffRoleId) overwrites.push({ id: cfg.staffRoleId, allow: talk });
  const dono = tickets.donoRoleId(guild.id);
  if (dono && dono !== cfg.staffRoleId) overwrites.push({ id: dono, allow: talk });
  const ticket = { id: db.nextId('ticket'), guildId: guild.id, userId: interaction.user.id, username: interaction.user.username, category: 'compras', status: 'aberto', createdAt: new Date().toISOString(), pedidoId: pedido.id };
  let canal;
  try {
    canal = await guild.channels.create({
      name: `compras-${String(ticket.id).padStart(4, '0')}-${interaction.user.username}`.slice(0, 90),
      type: ChannelType.GuildText,
      parent: cfg.ticketCategoryId || interaction.channel?.parentId || undefined,
      topic: `Ticket #${ticket.id} • Compra #${pedido.id} • ${produto.nome} • ${interaction.user.username} (${interaction.user.id})`.slice(0, 1024),
      permissionOverwrites: overwrites,
      reason: `Compra #${pedido.id}`,
    });
  } catch (e) {
    console.error('[loja] Erro ao criar o ticket da compra:', e.message);
    await mp('PUT', `/v1/payments/${pedido.mpId}`, await tokenDo(guild.id), { status: 'cancelled' }).catch(() => {});
    return desfazer('Não consegui abrir o ticket da compra (o bot precisa da permissão **Gerenciar Canais**). Avise a equipe.');
  }
  ticket.channelId = canal.id;
  db.data.tickets.push(ticket);
  pedido.ticketId = ticket.id;
  pedido.channelId = canal.id;
  db.save();

  const files = dados.qr_code_base64 ? [new AttachmentBuilder(Buffer.from(dados.qr_code_base64, 'base64'), { name: 'pix.png' })] : [];
  const embed = new EmbedBuilder()
    .setColor(0x00b1ea)
    .setTitle(`Compra #${pedido.id} — ${produto.nome}`.slice(0, 256))
    .setDescription([
      `Valor: **${reais(pedido.valor)}**`,
      `Pague com Pix até <t:${Math.floor(pedido.expiraEm / 1000)}:t> (<t:${Math.floor(pedido.expiraEm / 1000)}:R>).`,
      '',
      'Leia o QR Code no app do seu banco ou use o Pix copia e cola:',
      `\`\`\`${pedido.pixCodigo}\`\`\``,
      'Assim que o pagamento cair, o produto aparece aqui e na sua DM. Se precisar de ajuda com a compra, é só escrever aqui que a equipe responde.',
    ].join('\n'));
  if (files.length) embed.setImage('attachment://pix.png');
  const msg = await canal.send({ content: `${interaction.user}`, embeds: [embed], files, components: [compraBotoes(pedido, true), tickets.ticketButtons(ticket)], allowedMentions: { users: [interaction.user.id] } });
  pedido.messageId = msg.id;
  db.save();
  await atualizarPaineis(guild);
  return interaction.editReply(`Pix gerado! Pague no seu ticket: ${canal}.`);
}

/**
 * Termina a compra (Pix vencido ou botão Cancelar). Só devolve o item ao estoque quando o Mercado Pago confirma que
 * o Pix não pode mais ser pago: se o cancelamento não foi confirmado, tenta de novo no próximo ciclo (até 2 h).
 */
async function encerrar(client, pedido, motivo) {
  if (pedido.status !== 'pendente' || encerrando.has(pedido.id)) return;
  encerrando.add(pedido.id);
  try {
    const guild = client.guilds.cache.get(pedido.guildId);
    const desistir = Date.now() > pedido.expiraEm + SEGURAR_MS;
    if (pedido.mpId) {
      const token = await tokenDo(pedido.guildId).catch(() => null);
      if (!token && !desistir) return;
      if (token) {
        const pg = await mp('GET', `/v1/payments/${pedido.mpId}`, token).catch(() => null);
        if (aprovado(pg, pedido)) return entregar(client, pedido);
        await mp('PUT', `/v1/payments/${pedido.mpId}`, token, { status: 'cancelled' }).catch(() => {});
        // Pode ter sido pago entre a consulta e o cancelamento: confere de novo.
        const depois = await mp('GET', `/v1/payments/${pedido.mpId}`, token).catch(() => null);
        if (aprovado(depois, pedido)) return entregar(client, pedido);
        const morto = ['cancelled', 'rejected', 'expired'].includes(depois?.status);
        if (!morto && !desistir) return;
        if (!morto) console.error(`[loja] Pedido #${pedido.id}: o Mercado Pago não confirmou o cancelamento em 2 h; item devolvido ao estoque.`, depois?.status);
      }
    }
    if (pedido.status !== 'pendente') return;
    const produto = loja(pedido.guildId).produtos.find((p) => p.id === pedido.produtoId);
    if (produto && pedido.item) produto.itens.unshift(pedido.item);
    delete pedido.item;
    pedido.status = motivo;
    pedido.fecharTicketEm = Date.now() + FECHAR_TICKET_MS;
    db.save();
    if (!guild) return;
    await atualizarPaineis(guild);
    const canal = pedido.channelId && (await guild.channels.fetch(pedido.channelId).catch(() => null));
    const msg = canal && pedido.messageId && (await canal.messages.fetch(pedido.messageId).catch(() => null));
    await msg?.edit({ components: [compraBotoes(pedido, false), ...msg.components.slice(1)] }).catch(() => {});
    await canal?.send(motivo === 'expirado' ? 'O Pix venceu sem pagamento. Este ticket fecha em 5 minutos.' : 'Compra cancelada. Este ticket fecha em 5 minutos.').catch(() => {});
  } finally {
    encerrando.delete(pedido.id);
  }
}

async function entregar(client, pedido) {
  if (pedido.status !== 'pendente') return; // só entrega uma vez, e nunca um pedido que já devolveu o item
  pedido.status = 'pago';
  pedido.pagoEm = new Date().toISOString();
  const item = pedido.item;
  db.save();
  const guild = client.guilds.cache.get(pedido.guildId);
  if (!guild) return;
  const canal = pedido.channelId && (await guild.channels.fetch(pedido.channelId).catch(() => null));
  const msg = canal && pedido.messageId && (await canal.messages.fetch(pedido.messageId).catch(() => null));
  await msg?.edit({ components: msg.components.slice(1) }).catch(() => {});
  const entrega = new EmbedBuilder().setColor(0x23a55a).setTitle(`Pagamento confirmado — ${pedido.produtoNome}`.slice(0, 256)).setDescription(`Aqui está o seu produto:\n\`\`\`${item}\`\`\`\nGuarde bem. Compra #${pedido.id} em ${guild.name}.`.slice(0, 4096));
  await canal?.send({
    content: `<@${pedido.compradorId}>`, embeds: [entrega], allowedMentions: { users: [pedido.compradorId] },
  }).catch(() => {});
  const user = await client.users.fetch(pedido.compradorId).catch(() => null);
  await user?.send({ embeds: [entrega] }).catch(() => {});
  const l = loja(pedido.guildId);
  const log = l.canalVendas && (await guild.channels.fetch(l.canalVendas).catch(() => null));
  const venda = await log?.send({ embeds: [vendaEmbed(pedido)], allowedMentions: { parse: [] } }).catch(() => null);
  if (venda) { pedido.vendaMsg = { channelId: venda.channelId, messageId: venda.id }; db.save(); }
  const menu = new StringSelectMenuBuilder().setCustomId(`loja:nota:${pedido.id}`).setPlaceholder('Dê uma nota de 0 a 5 estrelas')
    .addOptions([5, 4, 3, 2, 1, 0].map((n) => ({ value: String(n), label: `${estrelas(n)}  ${n} - ${NOTAS[n]}` })));
  await canal?.send({
    content: `<@${pedido.compradorId}>, como foi a sua compra? Sua nota aparece em ${log ? `<#${log.id}>` : 'vendas concluídas'}.`,
    components: [new ActionRowBuilder().addComponents(menu)],
    allowedMentions: { users: [pedido.compradorId] },
  }).catch(() => {});
}

function vendaEmbed(pedido) {
  const a = pedido.avaliacao;
  return new EmbedBuilder().setColor(0x23a55a).setTitle(`Venda concluída #${pedido.id}`).addFields(
    { name: 'Produto', value: pedido.produtoNome.slice(0, 1024), inline: true },
    { name: 'Valor', value: reais(pedido.valor), inline: true },
    { name: 'Cliente', value: `<@${pedido.compradorId}>`, inline: true },
    { name: 'Avaliação', value: a ? `${estrelas(a.nota)}  ${a.nota}/5${a.comentario ? `\n"${a.comentario}"` : ''}`.slice(0, 1024) : 'Aguardando a nota do cliente' },
  ).setTimestamp(new Date(pedido.pagoEm || Date.now()));
}

// ===== Vigia: confere os Pix pendentes a cada 10 segundos =====
let rodando = false;
async function vigiar(client) {
  if (rodando) return;
  rodando = true;
  try {
    for (const pedido of pedidos()) {
      if (pedido.status === 'pendente') {
        if (Date.now() > pedido.expiraEm) { await encerrar(client, pedido, 'expirado'); continue; }
        const token = await tokenDo(pedido.guildId).catch(() => null);
        const pg = token && pedido.mpId && (await mp('GET', `/v1/payments/${pedido.mpId}`, token).catch(() => null));
        if (aprovado(pg, pedido)) await entregar(client, pedido);
        else if (pg?.status === 'approved') console.error(`[loja] Pedido #${pedido.id}: pagamento aprovado com valor ou referência diferente. Não entreguei.`, pg.transaction_amount, pg.external_reference);
      } else if (pedido.fecharTicketEm && Date.now() > pedido.fecharTicketEm) {
        delete pedido.fecharTicketEm;
        db.save();
        await tickets.closeTicket(client, pedido.ticketId, { id: 'sistema', name: 'Synux' }, pedido.guildId, { silencioso: true });
      }
    }
  } catch (e) {
    console.error('[loja] Erro no vigia:', e);
  } finally {
    rodando = false;
  }
}
function iniciar(client) {
  if (!ativa()) return;
  setInterval(() => vigiar(client), 10000).unref();
  console.log(`[loja] Ativa (taxa ${env().taxa}%).`);
}

module.exports = { ativa, conectada, comando, autocomplete, interacao, iniciar, publicarPainel, definirCanalVendas, _teste: { limparComentario, lerPreco, taxaDe, cifrar, decifrar, criarState, conferirState, dataMP, reais, vigiar, criarPedido, encerrar, loja, pedidos } };
