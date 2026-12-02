// Painel web (visual escuro estilo Discord): configurações, formulários e tickets.
const crypto = require('node:crypto');
const express = require('express');
const { ChannelType } = require('discord.js');
const db = require('./db');
const { BOT_NAME, HOME_SERVER_NAME: SERVER_NAME, CONFIG_KEYS, DEFAULT_TEXTS, RANK_SLOTS, getConfig: getConfigFor } = require('./config');

// O painel web é só do servidor de origem (GUILD_ID). Os outros servidores usam /setup e /configurar.
const HOME = process.env.GUILD_ID;
const getConfig = () => getConfigFor(HOME);
const homeRows = (key) => db.data[key].filter((r) => r.guildId === HOME);
const forms = require('./forms');
const tickets = require('./tickets');
const points = require('./points');

const COOKIE = 'randolinha_sessao';
const SESSION_MS = 12 * 60 * 60 * 1000;

const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '—');

function startPanel(client) {
  const password = process.env.ADMIN_PASSWORD;
  if (!password) {
    console.warn('[painel] ADMIN_PASSWORD vazio: o painel web NÃO foi iniciado.');
    return;
  }
  if (!HOME) {
    console.warn('[painel] GUILD_ID vazio: o painel web (do servidor de origem) NÃO foi iniciado.');
    return;
  }
  // Por padrão o painel só abre neste computador. Na hospedagem (Discloud) use PANEL_HOST=0.0.0.0.
  const host = process.env.PANEL_HOST || '127.0.0.1';
  const exposed = !['127.0.0.1', 'localhost', '::1'].includes(host);
  if (exposed && password.length < 12) {
    console.error('[painel] O painel ficaria aberto na internet com uma senha fraca. Use ADMIN_PASSWORD com pelo menos 12 caracteres. Painel NÃO iniciado.');
    return;
  }
  if (password.length < 8) console.warn('[painel] Aviso: ADMIN_PASSWORD é curta. Use pelo menos 12 caracteres antes de hospedar.');

  // A senha entra na assinatura: trocar a senha derruba todas as sessões abertas.
  const secret = (process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex')) + crypto.createHash('sha256').update(password).digest('hex');

  const sign = (exp) => `${exp}.${crypto.createHmac('sha256', secret).update(String(exp)).digest('hex')}`;
  const validToken = (tok) => {
    const [exp, mac] = String(tok || '').split('.');
    if (!exp || !mac || Date.now() > Number(exp)) return false;
    const good = sign(exp).split('.')[1];
    return mac.length === good.length && crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(good));
  };
  const samePassword = (input) => {
    const a = crypto.createHash('sha256').update(String(input)).digest();
    const b = crypto.createHash('sha256').update(password).digest();
    return crypto.timingSafeEqual(a, b);
  };
  const cookies = (req) =>
    Object.fromEntries((req.headers.cookie || '').split(';').filter(Boolean).map((p) => {
      const i = p.indexOf('=');
      let v = p.slice(i + 1).trim();
      try { v = decodeURIComponent(v); } catch { v = ''; }
      return [p.slice(0, i).trim(), v];
    }));

  const attempts = new Map(); // ip -> { n, until }
  const globalFails = { n: 0, since: Date.now() }; // trava geral contra ataque vindo de vários IPs

  const app = express();
  // Só confia no cabeçalho X-Forwarded-For se houver um proxy de verdade na frente (TRUST_PROXY=1).
  // Sem proxy, confiar nele deixaria qualquer um "trocar de IP" e escapar do limite de tentativas de senha.
  if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.urlencoded({ extended: false, limit: '100kb' }));
  app.use((req, res, next) => {
    res.set('X-Frame-Options', 'DENY');
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'no-referrer');
    res.set('Cache-Control', 'no-store');
    res.set('Content-Security-Policy', "default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
    next();
  });

  app.get('/login', (req, res) => res.send(loginPage(req.query.erro)));
  app.post('/login', (req, res) => {
    const ip = req.ip;
    const now = Date.now();
    if (now - globalFails.since > 60 * 60 * 1000) { globalFails.n = 0; globalFails.since = now; }
    const a = attempts.get(ip) || { n: 0, until: 0 };
    if (now < a.until || globalFails.n >= 50) return res.status(429).send(loginPage('Muitas tentativas. Espere alguns minutos.'));
    if (!samePassword(req.body.senha || '')) {
      a.n += 1;
      globalFails.n += 1;
      if (a.n >= 5) { a.until = now + 5 * 60 * 1000; a.n = 0; }
      attempts.set(ip, a);
      console.warn(`[painel] Senha errada vinda de ${ip}`);
      return res.redirect('/login?erro=' + encodeURIComponent('Senha incorreta.'));
    }
    attempts.delete(ip);
    const secure = req.secure ? '; Secure' : '';
    res.set('Set-Cookie', `${COOKIE}=${encodeURIComponent(sign(Date.now() + SESSION_MS))}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}${secure}`);
    res.redirect('/');
  });
  app.post('/logout', (req, res) => {
    res.set('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
    res.redirect('/login');
  });

  // Tudo abaixo exige login.
  app.use((req, res, next) => (validToken(cookies(req)[COOKIE]) ? next() : res.redirect('/login')));

  const guild = () => client.guilds.cache.get(process.env.GUILD_ID);
  const back = (res, path, msg, ok = true) => res.redirect(`${path}${path.includes('?') ? '&' : '?'}${ok ? 'ok' : 'erro'}=${encodeURIComponent(msg)}`);
  const panelReviewer = { id: 'painel', name: 'Painel web' };

  app.get('/', (req, res) => {
    const f = homeRows('forms');
    const stats = {
      pendente: f.filter((x) => x.status === 'pendente').length,
      aprovado: f.filter((x) => x.status === 'aprovado').length,
      recusado: f.filter((x) => x.status === 'recusado').length,
      tickets: homeRows('tickets').filter((t) => t.status === 'aberto').length,
    };
    const g = guild();
    const cfg = getConfig();
    const missing = CONFIG_KEYS.filter((k) => !cfg[k]);
    res.send(layout('Início', '/', req, `
      <h1>Olá! Este é o painel do ${esc(BOT_NAME)} ⚡</h1>
      <p class="muted">${client.isReady() ? `🟢 Bot online como <b>${esc(client.user.tag)}</b>` : '🔴 Bot desconectado'}
        ${g ? ` • Servidor <b>${esc(g.name)}</b> • ${g.memberCount} membros` : ''}</p>
      <div class="stats">
        <a class="stat" href="/formularios?status=pendente"><span>${stats.pendente}</span>Formulários pendentes</a>
        <a class="stat green" href="/formularios?status=aprovado"><span>${stats.aprovado}</span>Aprovados</a>
        <a class="stat red" href="/formularios?status=recusado"><span>${stats.recusado}</span>Recusados</a>
        <a class="stat blurple" href="/tickets"><span>${stats.tickets}</span>Tickets abertos</a>
      </div>
      ${missing.length ? `<div class="card warn"><b>⚠️ Configuração incompleta.</b> Falta definir: ${missing.map((k) => esc(LABELS[k])).join(', ')}. <a href="/config">Configurar agora</a></div>` : ''}
    `));
  });

  // ===== Formulários =====
  app.get('/formularios', (req, res) => {
    const status = ['pendente', 'aprovado', 'recusado', 'todos'].includes(req.query.status) ? req.query.status : 'pendente';
    const list = homeRows('forms').filter((f) => status === 'todos' || f.status === status).slice().reverse();
    const tabs = ['pendente', 'aprovado', 'recusado', 'todos']
      .map((s) => `<a class="tab ${s === status ? 'active' : ''}" href="/formularios?status=${s}">${s[0].toUpperCase() + s.slice(1)}</a>`)
      .join('');
    const cards = list.map((f) => formCard(f, status)).join('') || '<p class="muted">Nenhum formulário aqui.</p>';
    res.send(layout('Formulários', '/formularios', req, `<h1>Formulários de entrada</h1><div class="tabs">${tabs}</div>${cards}`));
  });

  app.post('/formularios/:id/:acao', async (req, res) => {
    const decision = { aprovar: 'aprovado', recusar: 'recusado' }[req.params.acao];
    const ret = `/formularios?status=${encodeURIComponent(req.body.voltar || 'pendente')}`;
    if (!decision) return back(res, ret, 'Ação inválida.', false);
    try {
      const r = await forms.decide(client, req.params.id, decision, panelReviewer, req.body.motivo, HOME);
      back(res, ret, r.message, r.ok);
    } catch (err) {
      console.error('[painel] Erro ao decidir formulário:', err);
      back(res, ret, 'Erro: ' + err.message, false);
    }
  });

  // ===== Tickets =====
  app.get('/tickets', (req, res) => {
    const list = homeRows('tickets').slice().reverse();
    const row = (t) => {
      const cat = tickets.CATEGORIES[t.category];
      return `<tr>
        <td>#${t.id}</td><td>${esc(cat ? `${cat.emoji} ${cat.label}` : t.category)}</td><td>${esc(t.username)}</td><td>${esc(t.claimedBy?.name || "—")}</td>
        <td><span class="badge ${t.status === 'aberto' ? 'b-open' : 'b-closed'}">${esc(t.status)}</span></td>
        <td>${fmtDate(t.createdAt)}</td>
        <td class="actions">
          ${t.transcript ? `<a class="btn small" href="/tickets/${t.id}">Ver conversa</a>` : ''}
          ${t.status === 'aberto' ? `<form method="post" action="/tickets/${t.id}/fechar" onsubmit="return confirm('Encerrar o ticket #${t.id}? O canal será apagado.')"><button class="btn small danger">Encerrar</button></form>` : ''}
        </td></tr>`;
    };
    res.send(layout('Tickets', '/tickets', req, `
      <h1>Tickets</h1>
      ${list.length ? `<table><thead><tr><th>#</th><th>Assunto</th><th>Membro</th><th>Reivindicado por</th><th>Status</th><th>Aberto em</th><th></th></tr></thead><tbody>${list.map(row).join('')}</tbody></table>` : '<p class="muted">Nenhum ticket ainda.</p>'}
    `));
  });

  app.get('/tickets/:id', (req, res) => {
    const t = homeRows('tickets').find((x) => x.id === Number(req.params.id));
    if (!t) return back(res, '/tickets', 'Ticket não encontrado.', false);
    const msgs = (t.transcript || []).map((m) => `
      <div class="msg"><div class="msg-head"><b class="${m.bot ? 'botname' : ''}">${esc(m.author)}</b> <span class="muted">${fmtDate(m.at)}</span></div>
      <div class="msg-body">${esc(m.content).replace(/\n/g, '<br>')}${m.attachments.map((u) => `<br><a href="${esc(u)}" target="_blank" rel="noopener">📎 anexo</a>`).join('')}</div></div>`).join('');
    res.send(layout(`Ticket #${t.id}`, '/tickets', req, `
      <p><a href="/tickets">← Voltar</a></p>
      <h1>Ticket #${t.id} — ${esc(tickets.CATEGORIES[t.category]?.label || t.category)}</h1>
      <p class="muted">Aberto por ${esc(t.username)} em ${fmtDate(t.createdAt)} • Encerrado por ${esc(t.closedBy?.name || '—')} em ${fmtDate(t.closedAt)}</p>
      <div class="card chat">${msgs || '<p class="muted">Sem mensagens.</p>'}</div>
    `));
  });

  app.post('/tickets/:id/fechar', async (req, res) => {
    try {
      const r = await tickets.closeTicket(client, req.params.id, panelReviewer, HOME);
      back(res, '/tickets', r.message, r.ok);
    } catch (err) {
      back(res, '/tickets', 'Erro: ' + err.message, false);
    }
  });

  // ===== Pontos =====
  app.get('/pontos', (req, res) => {
    const cfg = getConfig();
    const weeks = [...new Set([points.weekKey(), ...homeRows('points').map((p) => p.week)])].sort().reverse();
    const week = weeks.includes(req.query.semana) ? req.query.semana : weeks[0];
    const list = points.weekTotals(HOME, week);
    const select = `<form method="get" class="row"><select name="semana" style="max-width:260px">${weeks
      .map((w) => `<option value="${w}" ${w === week ? 'selected' : ''}>Semana ${points.weekLabel(w)}${w === points.weekKey() ? ' (atual)' : ''}</option>`)
      .join('')}</select><button class="btn secondary">Ver</button></form>`;
    const rows = list.map((t, i) => {
      const pct = Math.min(100, Math.round((t.total / cfg.weeklyGoal) * 100));
      return `<tr><td>${i + 1}</td><td>${esc(t.username)}</td><td><b>${t.total}</b></td><td>${t.tickets}</td>
        <td><div class="bar"><div style="width:${pct}%"></div></div>${t.total >= cfg.weeklyGoal ? ' 🎯' : ''}</td></tr>`;
    }).join('');
    const history = homeRows('points').filter((p) => p.week === week).slice().reverse().slice(0, 50)
      .map((p) => `<tr><td>${fmtDate(p.at)}</td><td>${esc(p.username)}</td><td>${p.amount > 0 ? '+' : ''}${p.amount}</td><td>${esc(p.reason)}</td></tr>`).join('');
    res.send(layout('Pontos', '/pontos', req, `
      <h1>Pontos</h1>
      <p class="muted">+${cfg.pointsPerTicket} pontos por ticket reivindicado • Meta semanal: <b>${cfg.weeklyGoal}</b> • Zera toda segunda-feira às 00:00 (Brasília). Depois da meta, os pontos continuam contando.</p>
      ${select}
      <div class="card">${list.length ? `<table><thead><tr><th>#</th><th>Membro</th><th>Pontos</th><th>Tickets</th><th>Meta</th></tr></thead><tbody>${rows}</tbody></table>` : '<p class="muted">Ninguém pontuou nesta semana.</p>'}</div>
      <h2>Histórico da semana</h2>
      <div class="card">${history ? `<table><thead><tr><th>Quando</th><th>Membro</th><th>Pontos</th><th>Motivo</th></tr></thead><tbody>${history}</tbody></table>` : '<p class="muted">Sem registros.</p>'}</div>
    `));
  });

  // ===== Configurações =====
  app.get('/config', (req, res) => {
    const g = guild();
    const cfg = getConfig();
    if (!g) return res.send(layout('Configurações', '/config', req, '<h1>Configurações</h1><div class="card warn">O bot ainda não conectou ao servidor. Confira o token e o GUILD_ID e recarregue.</div>'));

    const textChannels = [...g.channels.cache.values()]
      .filter((c) => c.type === ChannelType.GuildText || c.type === ChannelType.GuildAnnouncement)
      .sort((a, b) => a.rawPosition - b.rawPosition);
    const categories = [...g.channels.cache.values()].filter((c) => c.type === ChannelType.GuildCategory).sort((a, b) => a.rawPosition - b.rawPosition);
    const roles = [...g.roles.cache.values()].filter((r) => r.id !== g.id && !r.managed).sort((a, b) => b.position - a.position);

    const select = (key, items, prefix) => `
      <label>${esc(LABELS[key])}<select name="${key}"><option value="">— não definido —</option>
      ${items.map((i) => `<option value="${i.id}" ${cfg[key] === i.id ? 'selected' : ''}>${prefix}${esc(i.name)}</option>`).join('')}
      </select><small>${esc(HELP[key] || '')}</small></label>`;
    const textarea = (key, label) => `
      <label>${label}<textarea name="text_${key}" rows="4">${esc(cfg.texts[key])}</textarea></label>`;

    res.send(layout('Configurações', '/config', req, `
      <h1>Configurações</h1>
      <form method="post" action="/config">
        <div class="card"><h2>Canais</h2><div class="grid">
          ${select('welcomeChannelId', textChannels, '# ')}
          ${select('goodbyeChannelId', textChannels, '# ')}
          ${select('formChannelId', textChannels, '# ')}
          ${select('reviewChannelId', textChannels, '# ')}
          ${select('ticketPanelChannelId', textChannels, '# ')}
          ${select('ticketCategoryId', categories, '📁 ')}
        </div></div>
        <div class="card"><h2>Cargos e regras</h2><div class="grid">
          ${select('memberRoleId', roles, '@')}
          ${select('staffRoleId', roles, '@')}
          <label>Idade mínima<input type="number" name="minAge" min="1" max="99" value="${esc(cfg.minAge)}"></label>
          <label class="check"><input type="checkbox" name="setNickname" ${cfg.setNickname ? 'checked' : ''}> Ao aprovar, trocar o apelido para o "nome no Discord" do formulário</label>
        </div></div>
        <div class="card"><h2>Moderação</h2><div class="grid">
          ${select('rankLogChannelId', textChannels, '# ')}
          ${select('warnLogChannelId', textChannels, '# ')}
          ${select('banLogChannelId', textChannels, '# ')}
          ${select('pointsChannelId', textChannels, '# ')}
          ${select('raidTrapChannelId', textChannels, '# ')}
          ${select('warn1RoleId', roles, '@')}
          ${select('warn2RoleId', roles, '@')}
        </div>
          <h2 style="margin-top:8px">Níveis de cargo (/upar e /rebaixar)</h2>
          <p class="muted">Do mais baixo (nível 1) ao mais alto. O /upar sobe um nível e o /rebaixar desce um. Deixe vazios os níveis que não usar.</p>
          <div class="grid">${Array.from({ length: RANK_SLOTS }, (_, i) => `
            <label>Nível ${i + 1}<select name="rank_${i + 1}"><option value="">— não usado —</option>
            ${roles.map((r) => `<option value="${r.id}" ${cfg.rankRoleIds[i] === r.id ? 'selected' : ''}>@${esc(r.name)}</option>`).join('')}
            </select></label>`).join('')}</div>
        </div>
        <div class="card"><h2>Mensagens</h2>
          <p class="muted">Variáveis: <code>{usuario}</code> menção • <code>{nome}</code> • <code>{servidor}</code> • <code>{membros}</code> • <code>{canal_formulario}</code> • <code>{motivo}</code> (recusa) • <code>{idade_minima}</code>. Deixe vazio para voltar ao texto padrão.</p>
          ${textarea('welcome', '👋 Boas-vindas (canal de boas-vindas)')}
          ${textarea('goodbye', '😢 Volte sempre (canal de saída)')}
          ${textarea('approved', '✅ Aprovado (mensagem privada)')}
          ${textarea('rejected', '❌ Recusado (mensagem privada)')}
          ${textarea('underage', '🔞 Idade abaixo do mínimo (mensagem privada)')}
        </div>
        <button class="btn">Salvar configurações</button>
      </form>
      <div class="card"><h2>Publicar painéis no Discord</h2>
        <p class="muted">Envia a mensagem com o botão do formulário / o menu de tickets nos canais escolhidos acima.</p>
        <div class="row">
          <form method="post" action="/config/publicar/formulario"><button class="btn secondary">📝 Publicar formulário</button></form>
          <form method="post" action="/config/publicar/tickets"><button class="btn secondary">🎫 Publicar tickets</button></form>
        </div>
      </div>
    `));
  });

  app.post('/config', (req, res) => {
    const saved = { ...db.guild(HOME).config };
    for (const key of CONFIG_KEYS) saved[key] = /^\d{0,25}$/.test(req.body[key] || '') ? req.body[key] || '' : '';
    const age = Number.parseInt(req.body.minAge, 10);
    saved.minAge = age >= 1 && age <= 99 ? age : 16;
    saved.setNickname = req.body.setNickname === 'on';
    saved.rankRoleIds = [];
    for (let i = 1; i <= RANK_SLOTS; i++) {
      const id = req.body[`rank_${i}`];
      if (/^\d{5,25}$/.test(id || '') && !saved.rankRoleIds.includes(id)) saved.rankRoleIds.push(id);
    }
    const g = guild();
    const { isPrivilegedRole } = require('./moderation');
    for (const key of ['memberRoleId', 'warn1RoleId', 'warn2RoleId']) {
      if (saved[key] && isPrivilegedRole(g?.roles.cache.get(saved[key]))) {
        return back(res, '/config', `🚫 "${LABELS[key]}" tem permissões de moderação/administração. O bot dá esse cargo automaticamente, então escolha um cargo comum.`, false);
      }
    }
    if (saved.raidTrapChannelId) {
      const used = CONFIG_KEYS.filter((k) => k !== 'raidTrapChannelId').map((k) => saved[k])
        .concat(saved.generalChannelId, saved.commandsChannelId, Object.keys(saved.autoReact || {}), g?.systemChannelId, g?.rulesChannelId);
      if (used.includes(saved.raidTrapChannelId)) {
        return back(res, '/config', '🚫 O canal anti-raid expulsa quem escreve nele: ele precisa ser um canal só dele, que ninguém usa.', false);
      }
    }
    saved.texts = {};
    for (const key of Object.keys(DEFAULT_TEXTS)) {
      const v = String(req.body[`text_${key}`] || '').replace(/\r\n/g, '\n').trim().slice(0, 1800);
      if (v && v !== DEFAULT_TEXTS[key]) saved.texts[key] = v;
    }
    db.guild(HOME).config = saved;
    db.save();
    back(res, '/config', 'Configurações salvas!');
  });

  app.post('/config/publicar/:tipo', async (req, res) => {
    const cfg = getConfig();
    const which = req.params.tipo === 'tickets' ? 'tickets' : 'formulario';
    const channelId = which === 'tickets' ? cfg.ticketPanelChannelId : cfg.formChannelId;
    if (!channelId) return back(res, '/config', `Escolha e salve o canal do ${which === 'tickets' ? 'painel de tickets' : 'formulário'} primeiro.`, false);
    try {
      const channel = await client.channels.fetch(channelId);
      await channel.send(which === 'tickets' ? tickets.ticketPanelMessage(channel.guild) : forms.formPanelMessage(channel.guild));
      back(res, '/config', 'Painel publicado no Discord!');
    } catch (err) {
      back(res, '/config', 'Não consegui publicar: ' + err.message, false);
    }
  });

  const port = Number(process.env.PORT) || 8080;
  app.listen(port, host, () =>
    console.log(`[painel] Painel web em http://localhost:${port}${exposed ? ` (aberto na rede em ${host})` : ' (só neste computador)'}`));
}

const LABELS = {
  welcomeChannelId: 'Canal de boas-vindas',
  goodbyeChannelId: 'Canal de volte sempre',
  formChannelId: 'Canal do formulário',
  reviewChannelId: 'Canal de análise (equipe)',
  ticketPanelChannelId: 'Canal do painel de tickets',
  ticketCategoryId: 'Categoria dos tickets',
  memberRoleId: 'Cargo de membro (aprovado)',
  staffRoleId: 'Cargo da Equipe',
  rankLogChannelId: 'Canal de ups e rebaixamentos',
  warnLogChannelId: 'Canal de advertências',
  banLogChannelId: 'Canal de banidos',
  warn1RoleId: 'Cargo da 1ª advertência',
  warn2RoleId: 'Cargo da 2ª advertência',
  pointsChannelId: 'Canal do ranking de pontos',
  raidTrapChannelId: 'Canal anti-raid (armadilha)',
};
const HELP = {
  formChannelId: 'Visível para quem ainda não foi aprovado.',
  reviewChannelId: 'Deixe privado: só administradores e Equipe.',
  memberRoleId: 'Dá acesso aos canais do servidor. O cargo do bot precisa estar ACIMA dele.',
  staffRoleId: 'Pode analisar formulários, atender tickets e usar /upar, /rebaixar e /adv.',
  banLogChannelId: 'Todo banimento (pelo /adv ou manual) é anunciado aqui.',
  warn2RoleId: 'Na 3ª advertência o membro é banido.',
};

function formCard(f, status) {
  const st = forms.STATUS[f.status];
  const field = (label, value) => `<div class="field"><div class="label">${label}</div><div>${esc(value).replace(/\n/g, '<br>')}</div></div>`;
  const review = f.status === 'pendente'
    ? `<div class="row">
        <form method="post" action="/formularios/${f.id}/aprovar"><input type="hidden" name="voltar" value="${esc(status)}"><button class="btn success">✅ Aprovar</button></form>
        <form method="post" action="/formularios/${f.id}/recusar" class="row grow"><input type="hidden" name="voltar" value="${esc(status)}">
          <input name="motivo" placeholder="Motivo da recusa (opcional, vai na mensagem privada)" maxlength="500"><button class="btn danger">❌ Recusar</button></form>
      </div>`
    : `<p class="muted">${esc(st.label)} por <b>${esc(f.reviewedBy?.name || '—')}</b> em ${fmtDate(f.reviewedAt)}${f.reason ? ` • Motivo: ${esc(f.reason)}` : ''}</p>
       ${(f.notes || []).map((n) => `<p class="note">⚠️ ${esc(n)}</p>`).join('')}`;
  return `<div class="card form-card" style="border-left-color:#${st.color.toString(16).padStart(6, '0')}">
    <div class="form-head">
      ${f.avatarUrl ? `<img src="${esc(f.avatarUrl)}" alt="">` : ''}
      <div><b>#${f.id} • ${esc(f.discordName)}</b> <span class="muted">@${esc(f.username)} • ${fmtDate(f.createdAt)}</span><br><span class="badge" style="background:#${st.color.toString(16).padStart(6, '0')}">${esc(st.label)}</span></div>
    </div>
    <div class="fields">
      ${field('Nome real', f.realName)}${field('Nome no Discord', f.discordName)}${field('Idade', f.age)}
    </div>
    ${field('O que o interessou no servidor', f.interest)}
    ${field('Como pretende contribuir', f.contribution)}
    ${review}
  </div>`;
}

function flash(req) {
  if (req.query.ok) return `<div class="flash ok">${esc(req.query.ok).replace(/\n/g, '<br>')}</div>`;
  if (req.query.erro) return `<div class="flash err">${esc(req.query.erro).replace(/\n/g, '<br>')}</div>`;
  return '';
}

function layout(title, active, req, body) {
  const pending = homeRows('forms').filter((f) => f.status === 'pendente').length;
  const link = (href, label, extra = '') => `<a href="${href}" class="${active === href ? 'active' : ''}">${label}${extra}</a>`;
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${esc(title)} • ${BOT_NAME}</title><style>${CSS}</style></head><body>
  <nav><div class="brand"><div class="logo">R</div><div><b>${BOT_NAME}</b><small>${SERVER_NAME}</small></div></div>
    ${link('/', '🏠 Início')}
    ${link('/formularios', '📋 Formulários', pending ? ` <span class="pill">${pending}</span>` : '')}
    ${link('/tickets', '🎫 Tickets')}
    ${link('/pontos', '⭐ Pontos')}
    ${link('/config', '⚙️ Configurações')}
    <form method="post" action="/logout"><button class="link">Sair</button></form>
  </nav>
  <main>${flash(req)}${body}</main></body></html>`;
}

function loginPage(error) {
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Entrar • ${BOT_NAME}</title><style>${CSS}</style></head><body class="login">
  <form method="post" action="/login" class="card login-box">
    <div class="logo big">R</div><h1>${BOT_NAME}</h1><p class="muted">Painel do ${SERVER_NAME}</p>
    ${error ? `<div class="flash err">${esc(error)}</div>` : ''}
    <label>Senha<input type="password" name="senha" autofocus required></label>
    <button class="btn">Entrar</button>
  </form></body></html>`;
}

const CSS = `
*{box-sizing:border-box}body{margin:0;font-family:"gg sans","Noto Sans","Segoe UI",Helvetica,Arial,sans-serif;background:#313338;color:#dbdee1;display:flex;min-height:100vh}
a{color:#00a8fc;text-decoration:none}a:hover{text-decoration:underline}
nav{width:240px;background:#2b2d31;padding:16px 8px;display:flex;flex-direction:column;gap:2px;flex-shrink:0}
nav a,nav .link{color:#949ba4;padding:8px 12px;border-radius:4px;font-size:15px;display:block;background:none;border:0;text-align:left;width:100%;cursor:pointer;font:inherit}
nav a:hover,nav .link:hover{background:#35373c;color:#dbdee1;text-decoration:none}nav a.active{background:#404249;color:#fff}
nav form{margin-top:auto}
.brand{display:flex;align-items:center;gap:10px;padding:4px 8px 16px;border-bottom:1px solid #1f2023;margin-bottom:8px}.brand small{display:block;color:#949ba4;font-size:12px}
.logo{width:40px;height:40px;border-radius:50%;background:#5865f2;color:#fff;display:grid;place-items:center;font-weight:800;font-size:20px}.logo.big{width:72px;height:72px;font-size:34px;margin:0 auto 8px}
.pill{background:#f23f43;color:#fff;border-radius:10px;padding:0 6px;font-size:12px;font-weight:700}
main{flex:1;padding:28px 36px;max-width:1100px}
h1{color:#f2f3f5;font-size:24px;margin:0 0 12px}h2{color:#f2f3f5;font-size:16px;margin:0 0 12px;text-transform:uppercase;letter-spacing:.02em}
.muted{color:#949ba4}.card{background:#2b2d31;border-radius:8px;padding:16px 20px;margin:16px 0}.card.warn{border-left:4px solid #f0b232}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px;margin-top:20px}
.stat{background:#2b2d31;border-radius:8px;padding:16px;color:#b5bac1;border-top:4px solid #f0b232}.stat span{display:block;font-size:32px;font-weight:800;color:#f2f3f5}
.stat.green{border-color:#23a55a}.stat.red{border-color:#f23f43}.stat.blurple{border-color:#5865f2}.stat:hover{text-decoration:none;background:#35373c}
.tabs{display:flex;gap:4px;border-bottom:1px solid #3f4147;margin-bottom:8px}.tab{padding:8px 14px;color:#b5bac1;border-bottom:2px solid transparent}.tab.active{color:#fff;border-color:#5865f2}.tab:hover{text-decoration:none;color:#fff}
.form-card{border-left:4px solid}.form-head{display:flex;gap:12px;align-items:center;margin-bottom:12px}.form-head img{width:48px;height:48px;border-radius:50%}
.fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:8px}.field{margin-bottom:10px}.field .label{font-size:12px;font-weight:700;color:#b5bac1;text-transform:uppercase;margin-bottom:2px}
.badge{display:inline-block;color:#fff;font-size:12px;border-radius:4px;padding:1px 8px;margin-top:4px;font-weight:600}.b-open{background:#23a55a}.b-closed{background:#4e5058}
.row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.row.grow{flex:1}.row.grow input{flex:1;min-width:200px}
.btn{background:#5865f2;color:#fff;border:0;border-radius:4px;padding:9px 16px;font:inherit;font-weight:600;cursor:pointer}.btn:hover{background:#4752c4}
.btn.success{background:#248046}.btn.success:hover{background:#1a6334}.btn.danger{background:#da373c}.btn.danger:hover{background:#a12828}
.btn.secondary{background:#4e5058}.btn.secondary:hover{background:#6d6f78}.btn.small{padding:5px 10px;font-size:13px;display:inline-block}
input,select,textarea{width:100%;background:#1e1f22;color:#dbdee1;border:0;border-radius:4px;padding:9px 10px;font:inherit;margin-top:6px}
textarea{resize:vertical}label{display:block;font-size:13px;font-weight:700;color:#b5bac1;margin-bottom:14px}label small{display:block;font-weight:400;color:#80848e;margin-top:4px}
label.check{display:flex;gap:8px;align-items:center;font-weight:400}label.check input{width:auto;margin:0}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:0 20px}
code{background:#1e1f22;padding:1px 5px;border-radius:3px}
table{width:100%;border-collapse:collapse;background:#2b2d31;border-radius:8px;overflow:hidden}th,td{padding:10px 12px;text-align:left;border-bottom:1px solid #1f2023}th{color:#b5bac1;font-size:12px;text-transform:uppercase}
td.actions{display:flex;gap:6px;justify-content:flex-end}td form{margin:0}
.flash{padding:10px 14px;border-radius:4px;margin-bottom:12px}.flash.ok{background:#1f3b2a;color:#9ff0b8}.flash.err{background:#4a1f21;color:#ffb3b5}.note{color:#f0b232;margin:4px 0}
.bar{display:inline-block;width:160px;height:10px;background:#1e1f22;border-radius:5px;overflow:hidden;vertical-align:middle}.bar div{height:100%;background:#23a55a}
.chat .msg{padding:6px 0}.msg-head{font-size:14px}.botname{color:#5865f2}.msg-body{margin-top:2px}
body.login{align-items:center;justify-content:center}.login-box{width:360px;text-align:center}.login-box label{text-align:left}.login-box .btn{width:100%}
@media(max-width:700px){body{flex-direction:column}nav{width:100%;flex-direction:row;flex-wrap:wrap}.brand{display:none}nav form{margin:0}main{padding:16px}}
`;

module.exports = { startPanel };
