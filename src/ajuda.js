// /ajuda: um menu de assuntos; cada assunto mostra o passo a passo (o que faz, onde e como).
const { ActionRowBuilder, EmbedBuilder, MessageFlags, StringSelectMenuBuilder } = require('discord.js');
const { getConfig, BOT_NAME } = require('./config');
const loja = require('./loja');

/** Menção do canal configurado, ou o nome padrão dele quando não existe. */
const canal = (guild, id, nome) => (id && guild.channels.cache.has(id) ? `<#${id}>` : `**#${nome}**`);

// Cada assunto: quem usa, o que faz e os passos. `passos` recebe (guild, cfg) e devolve linhas.
const TOPICOS = [
  {
    id: 'comecar', nome: 'Primeiros passos', quem: 'Administradores', resumo: 'Montar o servidor com o /setup',
    oque: 'O `/setup` cria sozinho os canais, as categorias e os cargos que o bot usa, já com as permissões certas.',
    passos: () => [
      '**Montar tudo de uma vez**',
      '1. Em qualquer canal, digite `/setup` e envie (sem escolher modo).',
      '2. O bot cria o que falta e arruma as permissões. Os canais que você já tem são mantidos.',
      '3. No fim ele mostra o que criou. Pronto: o formulário, os tickets e o resto já funcionam.',
      '',
      '**Criar só alguns canais**',
      '1. Digite `/setup` e em **modo** escolha **Escolher canais**.',
      '2. Marque no menu os canais que quer e confirme.',
      '',
      '**Começar do zero** (só o dono do servidor)',
      '1. `/setup` com **modo: Apagar TODOS os canais e criar de novo**.',
      '2. Confirme no botão vermelho. Isso apaga todos os canais do servidor, sem volta.',
      '',
      'Rode `/setup` de novo sempre que o bot ganhar novidades: ele só acrescenta o que falta.',
    ],
  },
  {
    id: 'entrada', nome: 'Entrar no servidor', quem: 'Todo mundo e equipe', resumo: 'Formulário de entrada e aprovação',
    oque: 'Quem chega preenche um formulário. A equipe aprova e a pessoa ganha o cargo de membro, que libera os canais.',
    passos: (g, c) => [
      '**Para quem chegou**',
      `1. Vá em ${canal(g, c.formChannelId, 'entrada')} e clique em **Preencher formulário**.`,
      '2. Responda as perguntas e envie.',
      '3. Espere: a resposta chega por mensagem privada (deixe a DM aberta).',
      '',
      '**Para a equipe**',
      `1. Cada formulário aparece em ${canal(g, c.reviewChannelId, 'análise-de-membros')}.`,
      '2. Clique em **Aprovar** para dar o cargo de membro, ou em **Recusar** e escreva o motivo (vai na DM da pessoa).',
      `3. Quem tem menos que a idade mínima (${c.minAge} anos) é recusado automaticamente.`,
      '',
      'Os textos de boas-vindas, aprovado e recusado mudam em `/configurar texto`.',
    ],
  },
  {
    id: 'tickets', nome: 'Tickets', quem: 'Todo mundo e equipe', resumo: 'Pedir ajuda e atender',
    oque: 'Um ticket é um canal privado entre a pessoa e a equipe, para dúvidas, compras ou outros assuntos.',
    passos: (g, c) => [
      '**Para abrir um ticket**',
      `1. Vá em ${canal(g, c.ticketPanelChannelId, 'abrir-ticket')}.`,
      '2. No menu, escolha o assunto: **Ajuda**, **Compras** ou **Outros**.',
      '3. O bot cria um canal só seu com a equipe. Escreva ali o que precisa.',
      '',
      '**Para a equipe**',
      '1. Entre no ticket e clique em **Reivindicar ticket**: ele fica no seu nome e você ganha pontos.',
      '2. Atenda a pessoa no próprio canal.',
      '3. Para terminar, clique em **Encerrar ticket** ou use `/fechar-ticket` dentro dele. A pessoa recebe um aviso na DM.',
      '',
      'Reivindicam: administradores, o cargo da equipe e os cargos da escada de níveis.',
    ],
  },
  {
    id: 'niveis', nome: 'Níveis e XP', quem: 'Todo mundo', resumo: 'Ganhar XP conversando e em call',
    oque: 'Conversar e ficar em call dá XP. Ao subir de nível você ganha cargos.',
    passos: (g, c) => [
      '**Como ganhar XP**',
      '1. Mande mensagens no servidor: conta no máximo uma vez por minuto.',
      '2. Fique em call com pelo menos mais uma pessoa e sem estar surdo: 10 XP por minuto.',
      '',
      '**Como ver**',
      '1. `/perfil` mostra o seu nível, o XP e o tempo em call. Escolha um membro para ver o dele.',
      '2. `/ranking-xp` mostra o top 10 do servidor.',
      '',
      '**Cargos**',
      `Nos níveis **5, 10, 20, 30 e 50** você ganha o cargo do nível (fica só o mais alto). Quem sobe aparece em ${canal(g, c.levelUpChannelId, 'subiu-de-nível')}.`,
    ],
  },
  {
    id: 'calls', nome: 'Calls próprias', quem: 'Todo mundo', resumo: 'Criar uma call só sua',
    oque: 'Cada pessoa pode criar a própria call de voz. Ela some sozinha quando fica vazia.',
    passos: () => [
      '1. Entre no canal de voz **Criar call**.',
      '2. O bot te manda dois botões:',
      '   • **Escolher nome e limite**: você dá o nome e quantas pessoas podem entrar.',
      '   • **Criar rápido**: cria na hora com o nome padrão.',
      '3. Você é levado para a sua call. Chame a galera.',
      '4. Quando todo mundo sai, a call é apagada.',
      '',
      'Só quem entrou em Criar call pode usar os botões dele.',
    ],
  },
  {
    id: 'moderacao', nome: 'Moderação', quem: 'Equipe', resumo: 'Advertências, castigo, limpar e cargos',
    oque: 'Comandos para manter a ordem. Tudo fica registrado nos canais de moderação.',
    passos: (g, c) => [
      '**Advertir**',
      `1. \`/adv membro: @pessoa motivo: ...\`. A advertência aparece em ${canal(g, c.warnLogChannelId, 'advertências')} e a pessoa ganha o cargo 1.adv ou 2.adv.`,
      '2. Na **3ª advertência** a pessoa é banida sozinha.',
      '3. Errou? `/tirar-adv membro: @pessoa` tira a última. `/advertencias` mostra todas.',
      '',
      '**Castigo** (deixa sem falar)',
      '1. `/castigo membro: @pessoa minutos: 10 motivo: ...`.',
      '2. Para tirar antes, use o mesmo comando com **minutos: 0**.',
      '',
      '**Limpar o chat**',
      '1. No canal que quer limpar, `/limpar quantidade: 20` (até 100 mensagens recentes).',
      '',
      '**Subir ou descer de cargo**',
      `1. \`/upar membro: @pessoa\` sobe um degrau da escada; \`/rebaixar\` desce um. O anúncio sai em ${canal(g, c.rankLogChannelId, 'ups-e-rebaixamentos')}.`,
      '2. A escada é definida em `/configurar niveis`, do cargo mais baixo ao mais alto.',
    ],
  },
  {
    id: 'pontos', nome: 'Pontos da equipe', quem: 'Equipe e administradores', resumo: 'Meta semanal por ticket atendido',
    oque: 'A equipe ganha pontos por ticket reivindicado e tem uma meta por semana.',
    passos: (g, c) => [
      `1. Cada ticket reivindicado vale **${c.pointsPerTicket ?? '?'}** pontos. A meta da semana é **${c.weeklyGoal ?? '?'}**.`,
      '2. `/pontos` mostra os seus pontos da semana (ou de outra pessoa).',
      `3. \`/ranking-pontos\` mostra o ranking. Ele também sai em ${canal(g, c.pointsChannelId, 'ranking-de-pontos')}.`,
      '4. Os pontos zeram toda segunda-feira às 00:00.',
      '5. Administradores corrigem com `/ajustar-pontos membro: @pessoa quantidade: 10 motivo: ...` (use -10 para tirar).',
      '',
      'Pontos por ticket e meta mudam em `/configurar regras`.',
    ],
  },
  {
    id: 'configurar', nome: 'Ajustes do bot', quem: 'Administradores', resumo: 'Canais, cargos, textos e reações',
    oque: 'O `/configurar` muda o que o `/setup` montou, sem precisar recriar nada.',
    passos: () => [
      '1. `/configurar ver`: mostra tudo o que está configurado agora.',
      '2. `/configurar canais`: troca qual canal faz cada coisa. Só muda os que você preencher.',
      '3. `/configurar cargos`: escolhe o cargo de membro, da equipe e das advertências.',
      '4. `/configurar niveis`: monta a escada do `/upar` e `/rebaixar`, do mais baixo ao mais alto.',
      '5. `/configurar regras`: idade mínima, pontos por ticket, meta semanal e se troca o apelido ao aprovar.',
      '6. `/configurar texto`: edita as mensagens de boas-vindas, volte sempre, aprovado e recusado. Deixe vazio para voltar ao padrão.',
      '7. `/configurar reacoes`: escolha um canal e até 5 emojis; o bot reage em fotos, vídeos, memes e links. Use **desligar** para parar.',
      '',
      '**Painéis**',
      'Apagou a mensagem do formulário ou dos tickets? Vá no canal certo e use `/painel-formulario` ou `/painel-tickets`.',
    ],
  },
  {
    id: 'protecao', nome: 'Proteções', quem: 'Administradores', resumo: 'Armadilha anti-raid',
    oque: 'Contas de raid e spam costumam escrever em todo canal. A armadilha pega elas.',
    passos: (g, c) => [
      `1. O \`/setup\` cria ${canal(g, c.raidTrapChannelId, 'não-escreva-aqui')}.`,
      '2. Quem escrever nesse canal é **expulso na hora** e a mensagem é apagada.',
      '3. A equipe e os administradores não são expulsos.',
      '',
      'Para trocar o canal: `/configurar canais anti-raid: #canal`.',
    ],
  },
  {
    id: 'comprar', nome: 'Loja: como comprar', quem: 'Todo mundo', resumo: 'Comprar com Pix', soLoja: true,
    oque: 'A loja vende produtos digitais por Pix. O bot confere o pagamento e entrega sozinho.',
    passos: (g, c) => [
      `1. Vá em ${canal(g, c.lojaChannelId, 'comprar')} e veja os produtos, o preço e o estoque.`,
      '2. Clique em **Comprar com Pix** e escolha o produto no menu.',
      '3. Digite o seu e-mail (o Mercado Pago exige no Pix).',
      '4. O bot abre um ticket de **Compras** com o QR Code e o código Pix copia e cola.',
      '5. Pague no app do seu banco em até 30 minutos. Use **Copiar código Pix** no celular.',
      '6. Quando o pagamento cai, o produto aparece no ticket e na sua DM.',
      '7. Dê uma nota de 0 a 5 no ticket. Ela aparece em vendas concluídas.',
      '',
      'Não vai pagar? Clique em **Cancelar compra**. Perdeu o produto? Clique em **Meu pedido** no painel.',
    ],
  },
  {
    id: 'vender', nome: 'Loja: como vender', quem: 'Dono do servidor e equipe', resumo: 'Conectar o Mercado Pago e cadastrar produtos', soLoja: true,
    oque: 'Cada servidor vende com o próprio Mercado Pago: o dinheiro cai direto na conta do dono.',
    passos: (g, c) => [
      '**1. Conectar a conta** (só o dono do servidor)',
      '1. `/loja conectar` e clique em **Abrir o Mercado Pago**.',
      '2. Entre na sua conta e autorize. O site do Synux mostra um código: copie.',
      '3. Volte ao Discord, clique em **Colar código** e cole. O código vale 10 minutos.',
      '',
      '**2. Criar os canais**',
      `Rode \`/setup\`. Ele cria a categoria Loja online: ${canal(g, c.lojaChannelId, 'comprar')} com a loja e ${canal(g, c.vendasChannelId, 'vendas-concluídas')} com cada venda e a nota.`,
      '',
      '**3. Cadastrar os produtos** (equipe)',
      '1. `/loja produto-criar nome: ... preco: 15,90 descricao: ...` (mínimo R$ 1,00, até 25 produtos).',
      '2. `/loja estoque produto: ...` abre o estoque atual: escreva **um item por linha** (uma key, um link, um login) e salve. Cada venda entrega um item.',
      '   Para **apagar** um item, abra o mesmo `/loja estoque`, apague a linha dele e salve.',
      '3. O painel se atualiza sozinho com o estoque.',
      '',
      '**Outros comandos**',
      '`/loja produtos` mostra estoque e vendas • `/loja produto-remover` • `/loja painel` publica a loja em outro canal • `/loja canal-vendas` troca o canal das vendas • `/loja desconectar` (só o dono).',
      '',
      `Taxa da plataforma: ${process.env.LOJA_TAXA ?? 3}% por venda, além da taxa do Mercado Pago.`,
    ],
  },
  {
    id: 'outros', nome: 'Outros comandos', quem: 'Todo mundo', resumo: '/sobre e onde usar os comandos',
    oque: 'Comandos gerais.',
    passos: (g, c) => [
      '1. `/ajuda`: este guia.',
      `2. \`/sobre\`: quem é o ${BOT_NAME}, quem criou, o site, os termos e a privacidade.`,
      `3. Use os comandos em ${canal(g, c.memberCommandsChannelId, 'comandos')} para não lotar o chat.`,
      '',
      'Digite **/** no chat para ver a lista de comandos. Só você vê as respostas do bot que têm "Só você pode ver esta mensagem".',
    ],
  },
];

const disponiveis = (guild) => TOPICOS.filter((t) => !t.soLoja || loja.conectada(guild.id));

function menu(guild, atual) {
  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder().setCustomId('ajuda:topico').setPlaceholder('Escolha um assunto')
      .addOptions(disponiveis(guild).map((t) => ({ value: t.id, label: t.nome, description: `${t.resumo} (${t.quem})`.slice(0, 100), default: t.id === atual }))),
  );
}

function inicio(guild) {
  const lista = disponiveis(guild).map((t) => `**${t.nome}**: ${t.resumo.toLowerCase()} (${t.quem.toLowerCase()})`).join('\n');
  const embed = new EmbedBuilder().setColor(0x5865f2).setTitle(`Ajuda do ${BOT_NAME}`)
    .setDescription(`Escolha um assunto no menu abaixo para ver o passo a passo: o que faz, onde fica e como usar.\n\n${lista}`);
  return { embeds: [embed], components: [menu(guild)], flags: MessageFlags.Ephemeral };
}

function topico(guild, id) {
  const t = TOPICOS.find((x) => x.id === id) || TOPICOS[0];
  const embed = new EmbedBuilder().setColor(0x5865f2).setTitle(t.nome)
    .setDescription(`*${t.quem}.* ${t.oque}\n\n${t.passos(guild, getConfig(guild.id)).join('\n')}`.slice(0, 4096))
    .setFooter({ text: 'Escolha outro assunto no menu' });
  return { embeds: [embed], components: [menu(guild, t.id)] };
}

module.exports = { inicio, topico, TOPICOS };
