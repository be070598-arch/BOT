// index.js (Versão Final: MongoDB + Visual Otimizado)

const { Client, GatewayIntentBits, Collection, REST, Routes, EmbedBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, StringSelectMenuOptionBuilder } = require('discord.js');
const mongoose = require('mongoose'); // Mongoose para MongoDB
require('dotenv').config();

// --- CONFIGURAÇÕES E CONSTANTES ---
const TOKEN = process.env.TOKEN;
const GUILD_ID = process.env.GUILD_ID;
const SENHA_GERENCIAL = process.env.SENHA_GERENCIAL; 
const MONGO_URI = process.env.MONGO_URI; // NOVO: URL de conexão do MongoDB

// 💥 CONSTANTES DE CANAIS/EMOJIS
const RANKING_CHANNEL_ID = '1430302794270638232'; // Substitua pelo ID real
const EMOJI_LAVAR = '💰'; 
const EMOJI_FARM = '💵'; 
const EMOJI_ESTOQUE = '📦';
const EMOJI_RANKING = '👑'; 
const EMOJI_GERENCIAL = '🛠️'; 
const EMOJI_AJUSTE = '⚠️'; 
const EMOJI_LOGS = '📋'; 
const EMOJI_TAXA = '⚖️'; 
const EMOJI_LUCRO_GLOBAL = '🏦'; 
const EMOJI_TITULO = '💻'; 
const EMOJI_GLOBAL_AJUSTE = '🚨'; 
const EMOJI_TRANSFER = '🤝'; 
const EMOJI_CRONOMETRO = '⏱️'; 
const EMOJI_ERRO = '❌';
const EMOJI_SUCESSO = '✅';
const EMOJI_AVISO = '🔔';

// Itens
const ITEM_SUJO = "Dinheiro Sujo";
const ITEM_LIMPO = "Dinheiro Limpo"; 

// --- MODELOS DO MONGOOSE ---

// Schema para o Histórico de Logs
const LogSchema = new mongoose.Schema({
    timestamp: { type: Date, default: Date.now },
    type: String, // farm, lavagem, ajuste, config, transfer, reset_ranking
    executor_id: String,
    item: String, // Item principal afetado
    quantity: mongoose.Schema.Types.Mixed, // Quantidade ajustada/movida, ou ZERAR
    consumed: Object, // Itens consumidos (ex: sujo na lavagem)
    result: Object, // Novo estado do estoque após a ação
    target_user_id: String // Alvo em transferências
});

// Schema para os Dados do Canal (Dono)
const CanalSchema = new mongoose.Schema({
    _id: String, // O ID do canal é a chave primária
    dono_id: String,
    data_criacao: Date,
    estoque: {
        'Dinheiro Sujo': { type: Number, default: 0 },
        'Dinheiro Limpo': { type: Number, default: 0 }
    },
    total_farm_semana: { type: Number, default: 0 }, // Para o Ranking
    history: [LogSchema] // Logs de ações
});
const Canal = mongoose.model('Canal', CanalSchema);

// Schema para Configurações Globais (Uma única entrada)
const ConfigGlobalSchema = new mongoose.Schema({
    _id: { type: String, default: 'GLOBAL_SETTINGS' },
    taxa_lavagem: { type: Number, default: 40 },
    lucro_acumulado: { type: Number, default: 0 },
    last_ranking_reset: { type: Date, default: null },
    global_ranking: { type: Map, of: Number, default: {} } // ID do Usuário: Score
});
const ConfigGlobal = mongoose.model('ConfigGlobal', ConfigGlobalSchema);


// --- FUNÇÕES DE UTILIDADE (SEM ALTERAÇÕES) ---

/**
 * Limpa a entrada de número (remove pontos/vírgulas) e garante que seja um inteiro.
 */
function cleanNumber(input) {
    if (typeof input !== 'string') input = String(input);
    const trimmedInput = input.trim().toUpperCase();

    if (trimmedInput === 'ZERAR') {
        return 'ZERAR';
    }

    const cleaned = trimmedInput.replace(/\./g, '').replace(/,/g, '');
    return parseInt(cleaned) || 0; 
}

/**
 * Calcula a próxima data de reset (Próxima Segunda-feira 00:00:00 UTC).
 */
function getProximoReset(lastReset) {
    let nextReset = new Date(lastReset || Date.now());
    nextReset.setUTCDate(nextReset.getUTCDate() + (7 - nextReset.getUTCDay() + 1) % 7);
    nextReset.setUTCHours(0, 0, 0, 0);
    if (nextReset.getTime() <= Date.now()) { nextReset.setUTCDate(nextReset.getUTCDate() + 7); }
    return nextReset.toISOString();
}

/**
 * Calcula e formata o tempo restante.
 */
function formatTimeRemaining(nextResetIso) {
    const now = Date.now();
    const nextReset = new Date(nextResetIso).getTime();
    let diff = nextReset - now;

    if (diff <= 0) { return "Reiniciando em breve..."; }

    const MS_PER_DAY = 1000 * 60 * 60 * 24;
    const MS_PER_HOUR = 1000 * 60 * 60;
    const MS_PER_MINUTE = 1000 * 60;
    
    const days = Math.floor(diff / MS_PER_DAY);
    diff %= MS_PER_DAY;
    
    const hours = Math.floor(diff / MS_PER_HOUR);
    diff %= MS_PER_HOUR;
    
    const minutes = Math.floor(diff / MS_PER_MINUTE);

    let parts = [];
    if (days > 0) {
        parts.push(`${days} dia${days !== 1 ? 's' : ''}`);
        if (hours > 0) parts.push(`${hours} hora${hours !== 1 ? 's' : ''}`);
    } else if (hours > 0) {
        parts.push(`${hours} hora${hours !== 1 ? 's' : ''}`);
        if (minutes > 0) parts.push(`${minutes} minuto${minutes !== 1 ? 's' : ''}`);
    } else if (minutes > 0) {
        parts.push(`${minutes} minuto${minutes !== 1 ? 's' : ''}`);
    } else {
        return "Menos de 1 minuto";
    }

    return parts.join(', ');
}


// --- FUNÇÕES DE BANCO DE DADOS (MONGOOSE) ---

/**
 * Obtém ou inicializa as configurações globais.
 * @returns {Promise<Document>} O documento de configurações globais.
 */
async function getConfig() {
    let config = await ConfigGlobal.findById('GLOBAL_SETTINGS');
    if (!config) {
        config = await ConfigGlobal.create({ _id: 'GLOBAL_SETTINGS' });
    }
    return config;
}

/**
 * Obtém os dados de um canal.
 * @param {string} channelId - O ID do canal.
 * @returns {Promise<Document | null>} O documento do canal.
 */
async function getCanalData(channelId) {
    return await Canal.findById(channelId);
}

/**
 * Cria e salva um log no histórico do canal.
 */
function createLog(channelData, actionType, executorId, item = null, quantity = null, resultEstoque = null, consumedItems = null, targetUserId = null) {
    const logEntry = {
        timestamp: new Date(), type: actionType, executor_id: String(executorId),
        item: item, quantity: quantity, consumed: consumedItems, result: resultEstoque, target_user_id: targetUserId 
    };
    channelData.history.push(logEntry);
    // Mantém o histórico com no máximo 200 logs
    if (channelData.history.length > 200) { channelData.history.shift(); }
}

/**
 * Checa se o reset deve ocorrer e o executa.
 * @returns {Promise<{config: Document, nextResetIso: string}>} Configurações e o ISO string do próximo reset.
 */
async function checkAndResetRanking(client) {
    let config = await getConfig();
    const now = new Date();
    const lastReset = config.last_ranking_reset;
    let nextResetIso = getProximoReset(lastReset); 
    
    if (!lastReset || now.toISOString() >= nextResetIso) {
         console.log("Reiniciando Ranking Semanal...");
         
         // 1. Zera dados do ranking e atualiza o timestamp na configuração global
         config.global_ranking = new Map();
         config.last_ranking_reset = now;
         await config.save();
         
         // 2. Zera o farm semanal em TODOS os canais
         await Canal.updateMany({}, { $set: { total_farm_semana: 0 } });
         
         nextResetIso = getProximoReset(config.last_ranking_reset);

         // 3. Notifica o reset
         await sendRankingNotification(client, config, 'reset', nextResetIso);
         
         // Recarrega config após o save
         config = await getConfig();
    }
    return { config, nextResetIso };
}

/**
 * Envia notificação de Ranking.
 */
async function sendRankingNotification(client, config, action = 'update', nextResetIso = null) {
    const channel = await client.channels.fetch(RANKING_CHANNEL_ID).catch(() => null);
    if (!channel) return console.error(`Canal de Ranking ID ${RANKING_CHANNEL_ID} não encontrado.`);
    
    // Converte Map para Array e ordena
    const rankingData = Object.fromEntries(config.global_ranking);
    const sortedRanking = Object.entries(rankingData).sort(([, a], [, b]) => b - a);
    const top4 = sortedRanking.slice(0, 4); 
    
    if (top4.length === 0 && action === 'update') return; 

    const timeRemaining = formatTimeRemaining(nextResetIso);

    let rankingMsg = "";
    let title;
    let color;

    if (action === 'reset') {
        title = "👑 NOVO CICLO INICIADO! RANKING SEMANAL ZERADO!";
        color = 'DarkPurple';
        rankingMsg = "O placar foi zerado! Comece a registrar Dinheiro Sujo para disputar o topo novamente!"; 
    } else {
        title = "🔥 DISPUTA ACIRRADA! TOP 4 ATUALIZADO!";
        color = 'Red';
        rankingMsg = "Confira quem está na frente no registro de Dinheiro Sujo nesta semana:\n\n"; 
    }

    if (top4.length > 0) {
        for (let i = 0; i < top4.length; i++) {
            const [userId, score] = top4[i];
            rankingMsg += `**${i + 1}º** | <@${userId}> — **R$ ${score.toLocaleString('pt-BR')}** ${ITEM_SUJO} \n`; 
        }
    }
    
    const nextResetText = new Date(nextResetIso).toLocaleString('pt-BR', { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' UTC';

    const embed = new EmbedBuilder()
        .setTitle(title)
        .setDescription(rankingMsg)
        .setColor(color)
        .setFooter({ text: `${EMOJI_CRONOMETRO} Próximo Reset: ${nextResetText} (Faltam: ${timeRemaining})` });
        
    try {
        await channel.send({ content: "@here", embeds: [embed] }); 
    } catch (error) {
        console.error("ERRO ao enviar notificação de Ranking:", error);
    }
}


// --- CLIENTE, COMANDOS E READY ---

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent 
    ]
});

const commands = [{ name: 'painel', description: 'Cria ou recria o Dashboard do Dono neste canal.', }];
const rest = new REST({ version: '10' }).setToken(TOKEN);

async function registerCommands() {
    try {
        console.log('Iniciando atualização dos comandos de aplicativo (/) no GUILD ID.');
        await rest.put(Routes.applicationGuildCommands(client.user.id, GUILD_ID), { body: commands });
        console.log(`Comandos de barra sincronizados no Servidor ID: ${GUILD_ID}`);
    } catch (error) { console.error("ERRO durante o registro de comandos:", error); }
}

client.on('ready', async () => {
    console.log(`Logado como ${client.user.tag} (ID: ${client.user.id})`);
    
    // Tenta conectar ao MongoDB
    try {
        await mongoose.connect(MONGO_URI);
        console.log('✅ Conectado ao MongoDB com sucesso!');
    } catch (error) {
        console.error('❌ ERRO AO CONECTAR AO MONGODB:', error);
        process.exit(1); // Sai se a conexão falhar
    }

    await registerCommands(); 
    
    // Inicializa a configuração global e checa o reset de ranking
    const { nextResetIso } = await checkAndResetRanking(client); 
    console.log(`Próximo Reset Semanal: ${nextResetIso}`);
});


// --- EVENTO INTERACTION ---

client.on('interactionCreate', async interaction => {
    if (interaction.isCommand()) {
        if (interaction.commandName === 'painel') {
            await handlePainelCommand(interaction);
        }
    } 
    else if (interaction.isButton() || interaction.isStringSelectMenu()) {
        const channelId = interaction.channelId;
        const channelData = await getCanalData(channelId);

        if (!channelData) {
            await interaction.reply({ content: `${EMOJI_ERRO} Erro: Este canal não possui um painel. Use **/painel** para criá-lo.`, ephemeral: true });
            return;
        }

        const customId = interaction.isButton() ? interaction.customId : interaction.values[0];

        switch (customId) {
            case 'btn_farm':
                await openFarmModal(interaction); 
                break;
            case 'btn_lavar':
                await openAuthModal(interaction, 'lavar_action'); 
                break;
            case 'btn_ranking':
                await displayRanking(interaction); 
                break;
            case 'confirm_lavar':
                await openLavarModal(interaction);
                break;
            case 'confirm_ajuste':
                await openAjusteModal(interaction);
                break;
            case 'confirm_config':
                await openConfigTaxaModal(interaction);
                break;
            case 'confirm_logs':
                await interaction.deferReply({ ephemeral: true }); 
                await displayLogs(interaction, channelData); 
                break;
            case 'confirm_lucro':
                await interaction.deferReply({ ephemeral: true });
                await displayLucroGlobal(interaction);
                break;
            case 'confirm_ajuste_global':
                await openAjusteLucroGlobalModal(interaction);
                break;
            case 'confirm_transfer': 
                await openTransferModal(interaction);
                break;
            case 'confirm_reset_ranking': 
                await submitRankingReset(interaction);
                break;
            case 'ajuste_estoque':
            case 'ajuste_lucro_global':
            case 'config_taxa':
            case 'logs':
            case 'lucro_global':
            case 'transfer_saldo': 
            case 'reset_ranking':
                await openAuthModal(interaction, customId.replace('_saldo', '').replace('_action', ''));
                break;
        }
    }
    else if (interaction.isModalSubmit()) {
        const customId = interaction.customId;

        if (customId === 'farm_modal') {
            await submitFarm(interaction);
        } else if (customId === 'lavar_modal') {
            await submitLavar(interaction); 
        } else if (customId === 'ajuste_modal') {
            await submitAjuste(interaction); 
        } else if (customId === 'config_taxa_modal') {
            await submitConfigTaxa(interaction); 
        } else if (customId === 'ajuste_global_modal') {
            await submitAjusteLucroGlobal(interaction);
        } else if (customId === 'transfer_modal') { 
            await submitTransfer(interaction);
        } else if (customId.startsWith('auth_modal_')) {
            await submitAuth(interaction);
        }
    }
});


// --- FUNÇÕES DE CONTROLE E EXIBIÇÃO ---

/**
 * Deleta a mensagem antiga do painel e cria uma nova. (AGORA UM DASHBOARD)
 */
async function updatePainel(interaction, donoId) {
    const channel = interaction.channel || interaction; 
    const channelId = channel.id; 
    
    // 1. CARREGAR DADOS (AGORA COM MONGO)
    const channelData = await getCanalData(channelId);
    if (!channelData) return; 
    
    const config = await getConfig();

    const estoque = channelData.estoque;
    const sujo = (estoque[ITEM_SUJO] || 0).toLocaleString('pt-BR');
    const limpo = (estoque[ITEM_LIMPO] || 0).toLocaleString('pt-BR'); 
    const totalFarmSemana = (channelData.total_farm_semana || 0).toLocaleString('pt-BR');
    const taxaAtual = config.taxa_lavagem;

    // --- LÓGICA DO RANKING PARA O DASHBOARD ---
    const { nextResetIso } = await checkAndResetRanking(client); 
    const timeRemaining = formatTimeRemaining(nextResetIso); 

    const rankingData = Object.fromEntries(config.global_ranking);
    const sortedRanking = Object.entries(rankingData).sort(([, a], [, b]) => b - a);
    const top4 = sortedRanking.slice(0, 4); 

    let rankingDashboardMsg = "Nenhum Dinheiro Sujo registrado ainda esta semana. Seja o primeiro!";
    if (top4.length > 0) {
        rankingDashboardMsg = top4.map(([userId, score], i) => 
            `${i + 1}º | <@${userId}> — **R$ ${score.toLocaleString('pt-BR')}**`
        ).join('\n');
    }
    // --- FIM LÓGICA DO RANKING ---


    // 2. DELETAR MENSAGENS ANTIGAS (Lógica de limpeza)
    const messages = await channel.messages.fetch({ limit: 100 }).catch(() => null);
    if (messages) {
        for (const msg of messages.values()) {
            if (msg.author.id === client.user.id &&
                msg.embeds.length > 0 && 
                msg.embeds[0].title === `${EMOJI_TITULO} DASHBOARD DO PROPRIETÁRIO`) { 
                try { 
                    await msg.delete(); 
                } catch (error) {}
            }
        }
    }
    
    // 3. CONSTRUIR O DASHBOARD EMBED
    const embed = new EmbedBuilder()
        .setTitle(`${EMOJI_TITULO} DASHBOARD DO PROPRIETÁRIO`)
        .setDescription(`**Canal de Negócios:** <#${channelId}> \nBem-vindo, <@${donoId}>. Gerencie seus estoques e acompanhe o desempenho.`)
        .addFields(
            { name: `${EMOJI_ESTOQUE} ${ITEM_SUJO} (Para Processamento)`, value: `**R$ ${sujo}**`, inline: true },
            { name: `${EMOJI_LAVAR} ${ITEM_LIMPO} (Lucro Acumulado)`, value: `**R$ ${limpo}**`, inline: true },
            { name: "\u200B", value: "\u200B", inline: false }, 
            { name: `${EMOJI_FARM} Total Registrado Esta Semana`, value: `**R$ ${totalFarmSemana}**`, inline: true },
            { name: `${EMOJI_TAXA} Taxa de Lucro Global (Retenção)`, value: `**${taxaAtual}%**`, inline: true },
            { name: "\u200B", value: "\u200B", inline: false }, 
            { name: `${EMOJI_RANKING} Top 4 Semanal Global (Disputa)`, value: rankingDashboardMsg, inline: false }, 
            { name: `${EMOJI_CRONOMETRO} Próximo Reset em`, value: `**${timeRemaining}**`, inline: false } 
        )
        .setColor('#1E90FF') 
        .setFooter({ text: `Dono: @${client.users.cache.get(donoId)?.tag || 'Desconhecido'} | Use os botões para interagir.` });

    const components = getBotComponents(); 
    
    try {
        if (interaction && (interaction.replied || interaction.deferred)) {
             if (interaction.ephemeral && interaction.deferred) {
                 await interaction.editReply({ content: "🔄 Painel atualizado com sucesso.", components: [], embeds: [] }).catch(() => {});
             } else {
                 await interaction.followUp({ content: "🔄 Painel atualizado com sucesso.", ephemeral: true }).catch(() => {});
             }
        }
        await channel.send({ embeds: [embed], components: components });

    } catch (error) {
        console.error("ERRO ao enviar o novo Painel (Dashboard):", error);
    }
}

async function handlePainelCommand(interaction) {
    const channelId = interaction.channelId;
    const donoId = interaction.user.id;
    
    // Verifica se já existe um painel neste canal
    const existingCanal = await getCanalData(channelId);
    if (existingCanal) {
        return interaction.reply({ content: `${EMOJI_AVISO} Atenção: Este canal já está vinculado ao Dono <@${existingCanal.dono_id}>.`, ephemeral: true });
    }

    // Configuração inicial dos dados
    const newCanal = await Canal.create({
        _id: channelId,
        dono_id: donoId,
        data_criacao: new Date(),
        estoque: { [ITEM_SUJO]: 0, [ITEM_LIMPO]: 0 },
        total_farm_semana: 0,
        history: []
    });

    const config = await getConfig();
    const taxaAtual = config.taxa_lavagem;

    // --- LÓGICA DO RANKING PARA O DASHBOARD INICIAL ---
    const { nextResetIso } = await checkAndResetRanking(client); 
    const timeRemaining = formatTimeRemaining(nextResetIso); 
    
    const rankingData = Object.fromEntries(config.global_ranking);
    const sortedRanking = Object.entries(rankingData).sort(([, a], [, b]) => b - a);
    const top4 = sortedRanking.slice(0, 4); 
    
    let rankingDashboardMsg = "Nenhum Dinheiro Sujo registrado ainda esta semana. Seja o primeiro!";
    if (top4.length > 0) {
        rankingDashboardMsg = top4.map(([userId, score], i) => 
            `${i + 1}º | <@${userId}> — **R$ ${score.toLocaleString('pt-BR')}**`
        ).join('\n');
    }
    // --- FIM LÓGICA DO RANKING INICIAL ---

    // Constrói o Embed inicial do Dashboard
    const embed = new EmbedBuilder()
        .setTitle(`${EMOJI_TITULO} DASHBOARD DO PROPRIETÁRIO`)
        .setDescription(`**Canal de Negócios:** <#${channelId}> \nBem-vindo, <@${donoId}>. Gerencie seus estoques e acompanhe o desempenho.`)
        .addFields(
            { name: `${EMOJI_ESTOQUE} ${ITEM_SUJO} (Para Processamento)`, value: `**R$ 0**`, inline: true },
            { name: `${EMOJI_LAVAR} ${ITEM_LIMPO} (Lucro Acumulado)`, value: `**R$ 0**`, inline: true },
            { name: "\u200B", value: "\u200B", inline: false }, 
            { name: `${EMOJI_FARM} Total Registrado Esta Semana`, value: `**R$ 0**`, inline: true },
            { name: `${EMOJI_TAXA} Taxa de Lucro Global (Retenção)`, value: `**${taxaAtual}%**`, inline: true },
            { name: "\u200B", value: "\u200B", inline: false }, 
            { name: `${EMOJI_RANKING} Top 4 Semanal Global (Disputa)`, value: rankingDashboardMsg, inline: false },
            { name: `${EMOJI_CRONOMETRO} Próximo Reset em`, value: `**${timeRemaining}**`, inline: false } 
        )
        .setColor('#1E90FF') 
        .setFooter({ text: `Dono: @${interaction.user.tag} | Use os botões para interagir.` });


    const components = getBotComponents();

    await interaction.reply({ content: `${EMOJI_SUCESSO} **Painel Criado!** Você (<@${donoId}>) é o dono e o principal gestor deste canal.`, ephemeral: true });
    await interaction.channel.send({ embeds: [embed], components: components });
}


async function displayRanking(interaction) {
    const { config, nextResetIso } = await checkAndResetRanking(client); 
    
    const rankingData = Object.fromEntries(config.global_ranking);
    const sortedRanking = Object.entries(rankingData).sort(([, a], [, b]) => b - a);
    const top3 = sortedRanking.slice(0, 3);
    
    let rankingMsg = "";
    if (top3.length > 0) {
        for (let i = 0; i < top3.length; i++) {
            const [userId, score] = top3[i];
            rankingMsg += `**${i + 1}º** | <@${userId}> — **R$ ${score.toLocaleString('pt-BR')}** ${ITEM_SUJO} \n`; 
        }
    } else {
        rankingMsg = "Ainda não houve registro de Dinheiro Sujo nesta semana. O placar está vazio!"; 
    }
        
    const timeRemaining = formatTimeRemaining(nextResetIso); 
    const proximoResetText = new Date(nextResetIso).toLocaleString('pt-BR', { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' UTC';

    const embed = new EmbedBuilder()
        .setTitle(`${EMOJI_RANKING} Top 3 Semanal Global de Farm`) 
        .setDescription(`**O GIGANTE DA SEMANA:** A competição está valendo! Quem registrou mais **${ITEM_SUJO}**?\n\n${rankingMsg}`)
        .setColor('#FFD700') 
        .setFooter({ text: `${EMOJI_CRONOMETRO} Próximo Ciclo: ${proximoResetText} (Faltam: ${timeRemaining})` }); 
    
    await interaction.reply({ embeds: [embed], ephemeral: false }); 
    
    const channelData = await getCanalData(interaction.channelId);
    if (channelData) {
        await updatePainel(interaction, channelData.dono_id);
    }
}


/**
 * Exibe os logs do canal.
 */
async function displayLogs(interaction, channelData) {
    const donoId = channelData.dono_id;
    
    // Checa a autenticação (agora usando a senha gerencial)
    if (interaction.customId !== 'confirm_logs') {
        // Se a chamada não for do botão de confirmação, é um erro de lógica
        return interaction.editReply({ content: `${EMOJI_ERRO} Erro de acesso. Tente novamente através do menu gerencial.`, components: [] });
    }

    const logs = channelData.history;
    
    if (logs.length === 0) {
        await interaction.editReply({ content: `${EMOJI_AVISO} Não há logs recentes para exibir neste painel.`, components: [] });
        await updatePainel(interaction, donoId); 
        return;
    }
        
    const logMessages = [];
    for (const log of logs.slice(-10).reverse()) { 
        const timestampLocal = new Date(log.timestamp).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); 
        const executor = `<@${log.executor_id}>`;
        
        let desc;
        if (log.type === 'farm') {
            desc = `Registro de **R$ ${log.quantity.toLocaleString('pt-BR')} ${ITEM_SUJO}**.`;
        } else if (log.type === 'lavagem') {
            const sujoLavado = log.consumed[ITEM_SUJO].toLocaleString('pt-BR');
            const lucroRecebido = log.consumed['Lucro do Membro'].toLocaleString('pt-BR');
            const limpoGerado = log.consumed['Valor Limpo Gerado'].toLocaleString('pt-BR');

            desc = `Processou **R$ ${sujoLavado} ${ITEM_SUJO}**. Lucro para o Dono: **R$ ${lucroRecebido} ${ITEM_LIMPO}**. Valor de Saída: **R$ ${limpoGerado}**.`;
        } else if (log.type === 'ajuste') {
            const acao = log.quantity === 'ZERAR' ? "Zerou o" : (Number(log.quantity) >= 0 ? "Adicionou" : "Removeu");
            const valor = log.quantity === 'ZERAR' ? `Estoque de ${log.item}` : `R$ ${Math.abs(Number(log.quantity)).toLocaleString('pt-BR')} ${log.item}`;
            desc = `${acao} **${valor}**.`;
        } else if (log.type === 'config') {
            desc = `Ajustou a **Taxa Global de Lucro** para **${log.item}%**.`;
        } else if (log.type === 'ajuste_global') {
            const acao = log.quantity === 'ZERAR' ? "Zerou" : (Number(log.quantity) >= 0 ? "Adicionou" : "Removeu");
            const valor = log.quantity === 'ZERAR' ? `Lucro Global` : `R$ ${Math.abs(Number(log.quantity)).toLocaleString('pt-BR')} ao Lucro Global`;
            desc = `${acao} **${valor}**.`;
        } else if (log.type === 'transfer') {
            const valor = Math.abs(Number(log.quantity)).toLocaleString('pt-BR');
            
            if (Number(log.quantity) >= 0) { 
                 desc = `Transferiu **R$ ${valor} ${log.item}** para o Dono <@${log.target_user_id}>.`;
            } else { 
                 desc = `Recebeu **R$ ${valor} ${log.item}** do Dono <@${log.target_user_id}>.`;
            }
        } else if (log.type === 'reset_ranking') {
            desc = `Zerou o Ranking Semanal Global manualmente.`;
        } else {
            desc = "Ação desconhecida.";
        }
            
        logMessages.push(`[\`${timestampLocal}\`] ${executor}: ${desc}`);
    }
        
    const embed = new EmbedBuilder()
        .setTitle(`${EMOJI_LOGS} Histórico Recente de Transações`)
        .setDescription(`**As últimas 10 ações registradas neste canal.**\n\n${logMessages.join('\n')}`)
        .setColor('#800080') 
        .setFooter({ text: `Consultado por: ${interaction.user.tag}` });
        
    await interaction.editReply({ embeds: [embed], content: `${EMOJI_SUCESSO} Logs carregados.`, components: [] });
    
    await updatePainel(interaction, donoId);
}

/**
 * Exibe o lucro global.
 */
async function displayLucroGlobal(interaction) {
    const config = await getConfig();
    const lucro = config.lucro_acumulado; 
    const channelData = await getCanalData(interaction.channelId);
    const donoId = channelData.dono_id;

    const embed = new EmbedBuilder()
        .setTitle(`${EMOJI_LUCRO_GLOBAL} Fundo Global Acumulado do Sistema`)
        .setDescription(`Este valor é o total de **Lucro** retido em todas as transações de lavagem em todos os canais, representando o fundo operacional/administração.`)
        .addFields(
            { name: "Total Acumulado (Histórico)", value: `**R$ ${lucro.toLocaleString('pt-BR')} ${ITEM_LIMPO}**`, inline: true }
        )
        .setColor('#006400') 
        .setFooter({ text: `Verificado por: ${interaction.user.tag}` });
    
    await interaction.editReply({ embeds: [embed], content: `${EMOJI_SUCESSO} Lucro Global carregado.`, components: [] });
    
    await updatePainel(interaction, donoId);
}

// --- MODAIS E SUBMISSIONS (MUDANÇAS NO SUBMIT AUTH E AÇÕES) ---

/**
 * Abre o Modal de Autenticação de Senha Gerencial.
 */
async function openAuthModal(interaction, nextActionId) {
    const modal = new ModalBuilder().setCustomId(`auth_modal_${nextActionId}`).setTitle(`🔒 Autenticação de Ação Crítica`);
    
    const senhaInput = new TextInputBuilder()
        .setCustomId('password_field')
        .setLabel('Senha Gerencial (Obrigatório)')
        .setStyle(TextInputStyle.Short)
        .setRequired(true);
        
    modal.addComponents(new ActionRowBuilder().addComponents(senhaInput));
    
    await interaction.showModal(modal);
}

/**
 * Manipula o envio do Modal de Autenticação.
 */
async function submitAuth(interaction) {
    const nextActionId = interaction.customId.replace('auth_modal_', '');
    const senha = interaction.fields.getTextInputValue('password_field');
    const channelData = await getCanalData(interaction.channelId);

    if (senha !== SENHA_GERENCIAL) {
        await interaction.reply({ content: `${EMOJI_ERRO} Senha gerencial incorreta. Acesso negado.`, ephemeral: true });
        return;
    }
    
    // Ações que exigem que o Dono do Canal seja o executor (além da senha gerencial)
    const requiresOwner = ['ajuste_estoque', 'config_taxa', 'logs', 'lucro_global', 'ajuste_global'].includes(nextActionId);
    
    if (requiresOwner) {
        const donoId = channelData.dono_id;
        const isOwner = interaction.user.id === donoId;

        if (!isOwner) {
             await interaction.reply({ content: `${EMOJI_ERRO} Acesso negado. Ação exclusiva do Dono do Canal (<@${donoId}>), mesmo com a senha gerencial correta.`, ephemeral: true });
             return;
        }
    }
    
    let confirmLabel = "";
    let confirmId = "";
    let actionTitle = "";
    
    if (nextActionId === 'lavar') {
        confirmLabel = "Confirmar Lavagem (Abrir Formulário)";
        confirmId = "confirm_lavar";
        actionTitle = "PROCESSO DE LAVAGEM DE DINHEIRO";
    } else if (nextActionId === 'ajuste_estoque') {
        confirmLabel = "Confirmar Ajuste (Abrir Formulário)";
        confirmId = "confirm_ajuste";
        actionTitle = "AJUSTE MANUAL DE ESTOQUE";
    } else if (nextActionId === 'config_taxa') {
        confirmLabel = "Confirmar Configuração (Abrir Formulário)";
        confirmId = "confirm_config";
        actionTitle = "CONFIGURAÇÃO DE TAXA GLOBAL";
    } else if (nextActionId === 'logs') { 
        confirmLabel = "Visualizar Logs do Canal";
        confirmId = "confirm_logs";
        actionTitle = "VISUALIZAÇÃO DE LOGS";
    } else if (nextActionId === 'lucro_global') { 
        confirmLabel = "Visualizar Lucro Global";
        confirmId = "confirm_lucro";
        actionTitle = "VISUALIZAÇÃO DE FUNDO GLOBAL";
    } else if (nextActionId === 'ajuste_global') { 
        confirmLabel = "Confirmar Ajuste Global (Abrir Formulário)";
        confirmId = "confirm_ajuste_global";
        actionTitle = "AJUSTE MANUAL DE LUCRO GLOBAL";
    } else if (nextActionId === 'transfer') { 
        confirmLabel = "Confirmar Transferência (Abrir Formulário)";
        confirmId = "confirm_transfer";
        actionTitle = "TRANSFERÊNCIA DE SALDO ENTRE DONOS";
    } else if (nextActionId === 'reset_ranking') { 
        confirmLabel = "CONFIRMAR ZERAMENTO DO RANKING SEMANAL";
        confirmId = "confirm_reset_ranking";
        actionTitle = "RESET MANUAL DE RANKING";
    }

    const actionRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(confirmId).setLabel(confirmLabel).setStyle(ButtonStyle.Success)
    );
    
    // Resposta temporária com o botão de confirmação
    await interaction.deferReply({ ephemeral: true });
    
    await interaction.editReply({ 
        content: `${EMOJI_SUCESSO} Autenticação Gerencial concluída para **${actionTitle}**. Clique no botão abaixo para **prosseguir com a ação**.`, 
        components: [actionRow], 
        ephemeral: true 
    });
}

// Modais (Mantidos, apenas openLavarModal foi atualizado para ler o estoque com await)

async function openFarmModal(interaction) {
    const modal = new ModalBuilder().setCustomId('farm_modal').setTitle(`${EMOJI_FARM} Entrada de Dinheiro Sujo`);
    const input = new TextInputBuilder()
        .setCustomId('qtd_sujo')
        .setLabel(`Quantidade de ${ITEM_SUJO} a Registrar`)
        .setStyle(TextInputStyle.Short)
        .setPlaceholder('Ex: 100000. Digite APENAS números inteiros (sem pontuação).')
        .setRequired(true);
    modal.addComponents(new ActionRowBuilder().addComponents(input));
    await interaction.showModal(modal);
}

// Chamado pelo botão "confirm_lavar"
async function openLavarModal(interaction) {
    const channelData = await getCanalData(interaction.channelId);
    const estoqueSujo = (channelData.estoque[ITEM_SUJO] || 0).toLocaleString('pt-BR');

    const modal = new ModalBuilder().setCustomId('lavar_modal').setTitle(`${EMOJI_LAVAR} Processar Dinheiro (Lavagem)`);
    
    const qtdInput = new TextInputBuilder()
        .setCustomId('qtd_sujo_lavar')
        .setLabel(`Quantidade de ${ITEM_SUJO} a ser Processada`)
        .setStyle(TextInputStyle.Short)
        .setPlaceholder(`Estoque atual: R$ ${estoqueSujo}. Digite a quantia.`)
        .setRequired(true);
        
    modal.addComponents(new ActionRowBuilder().addComponents(qtdInput));
    await interaction.showModal(modal); 
}

// ... (Outros modais openAjusteModal, openAjusteLucroGlobalModal, openTransferModal, openConfigTaxaModal - mantidos)

async function openAjusteModal(interaction) {
    const modal = new ModalBuilder().setCustomId('ajuste_modal').setTitle(`${EMOJI_AJUSTE} Ajuste Manual de Estoque (Dono)`);
    const itemNome = new TextInputBuilder().setCustomId('item_nome').setLabel('Item do Estoque (Sujo ou Limpo)').setStyle(TextInputStyle.Short).setPlaceholder('Digite: Sujo ou Limpo (Apenas a palavra).').setRequired(true);
    const quantidade = new TextInputBuilder().setCustomId('qtd_ajuste').setLabel('Valor (Adicionar > 0 | Subtrair < 0 | ZERAR)').setStyle(TextInputStyle.Short).setPlaceholder('Ex: 500, -100, ou ZERAR (para zerar o estoque do item).').setRequired(true);
    modal.addComponents(new ActionRowBuilder().addComponents(itemNome), new ActionRowBuilder().addComponents(quantidade));
    await interaction.showModal(modal);
}

async function openAjusteLucroGlobalModal(interaction) {
    const config = await getConfig();
    const lucroAtual = config.lucro_acumulado.toLocaleString('pt-BR');

    const modal = new ModalBuilder().setCustomId('ajuste_global_modal').setTitle(`${EMOJI_GLOBAL_AJUSTE} Ajuste Crítico de Fundo Global`);
    const quantidade = new TextInputBuilder().setCustomId('qtd_ajuste_global').setLabel('Valor (Adicionar > 0 | Subtrair < 0) ou ZERAR').setStyle(TextInputStyle.Short).setPlaceholder(`Lucro Global Atual: R$ ${lucroAtual}. Ex: 100000, -50000, ou ZERAR.`).setRequired(true);
    modal.addComponents(new ActionRowBuilder().addComponents(quantidade));
    await interaction.showModal(modal);
}

async function openTransferModal(interaction) {
    const channelData = await getCanalData(interaction.channelId);
    const donoId = channelData.dono_id;
    
    const modal = new ModalBuilder().setCustomId('transfer_modal').setTitle(`${EMOJI_TRANSFER} Transferência de Saldo entre Donos`);
    const itemNome = new TextInputBuilder().setCustomId('transfer_item').setLabel('Item a Transferir (Sujo ou Limpo)').setStyle(TextInputStyle.Short).setPlaceholder('Digite: Sujo ou Limpo (Apenas a palavra).').setRequired(true);
    const quantidade = new TextInputBuilder().setCustomId('transfer_qtd').setLabel(`Valor a ser transferido do estoque de <@${donoId}>`).setStyle(TextInputStyle.Short).setPlaceholder('Ex: 50000 (Apenas números inteiros positivos).').setRequired(true);
    const targetUserId = new TextInputBuilder().setCustomId('target_user_id').setLabel('ID do Discord do Dono Recebedor').setStyle(TextInputStyle.Short).setPlaceholder('ID de um dono que possui um Painel ativo. Ex: 1234567890').setRequired(true);
    modal.addComponents(new ActionRowBuilder().addComponents(itemNome), new ActionRowBuilder().addComponents(quantidade), new ActionRowBuilder().addComponents(targetUserId));
    await interaction.showModal(modal);
}

async function openConfigTaxaModal(interaction) {
    const config = await getConfig();
    const taxaAtual = config.taxa_lavagem;

    const modal = new ModalBuilder().setCustomId('config_taxa_modal').setTitle(`${EMOJI_TAXA} Configurar Taxa de Retenção/Lucro`);
    const taxaInput = new TextInputBuilder().setCustomId('nova_taxa').setLabel(`Nova Taxa de Lucro (%) (Atual: ${taxaAtual}%)`).setStyle(TextInputStyle.Short).setPlaceholder('Ex: 40 (apenas o número inteiro da porcentagem, entre 0 e 100)').setRequired(true);
    modal.addComponents(new ActionRowBuilder().addComponents(taxaInput));
    await interaction.showModal(modal);
}


// --- SUBMISSIONS DE MODAL DE AÇÃO (MONGOOSE) ---

async function submitFarm(interaction) {
    const channelId = interaction.channelId;
    
    await interaction.deferReply({ ephemeral: true }); 

    const qtdSujo = cleanNumber(interaction.fields.getTextInputValue('qtd_sujo'));

    if (qtdSujo === 'ZERAR' || qtdSujo <= 0) { 
        return interaction.editReply({ content: `${EMOJI_ERRO} Erro: Quantidade de ${ITEM_SUJO} inválida. Digite um número inteiro positivo.` });
    }
    
    // Atualização atômica (tudo em uma operação segura)
    const updatedCanal = await Canal.findByIdAndUpdate(channelId, {
        $inc: { 
            [`estoque.${ITEM_SUJO}`]: qtdSujo, 
            total_farm_semana: qtdSujo 
        }
    }, { new: true });
    
    if (!updatedCanal) {
         return interaction.editReply({ content: `${EMOJI_ERRO} Erro: Canal não encontrado no banco de dados.` });
    }
    
    // Atualiza Ranking Global
    const config = await ConfigGlobal.findByIdAndUpdate('GLOBAL_SETTINGS', {
        $inc: { 
            [`global_ranking.${interaction.user.id}`]: qtdSujo 
        }
    }, { new: true });
    
    createLog(updatedCanal, 'farm', interaction.user.id, ITEM_SUJO, qtdSujo, 
                { [ITEM_SUJO]: updatedCanal.estoque[ITEM_SUJO] });
    await updatedCanal.save(); // Salva o log

    await sendRankingNotification(client, config, 'update', getProximoReset(config.last_ranking_reset)); 
    
    const estoqueAtualSujo = (updatedCanal.estoque[ITEM_SUJO]).toLocaleString('pt-BR');

    const embed = new EmbedBuilder()
        .setTitle(`${EMOJI_SUCESSO} **ENTRADA DE MERCADORIA REGISTRADA!**`)
        .setDescription(`Um novo lote de Dinheiro Sujo foi depositado no estoque do Dono <@${updatedCanal.dono_id}>.`)
        .addFields(
            { name: "Lote Registrado", value: `+**R$ ${qtdSujo.toLocaleString('pt-BR')} ${ITEM_SUJO}**`, inline: true },
            { name: "Farmado pelo Membro", value: `<@${interaction.user.id}>`, inline: true },
            { name: "\u200B", value: "\u200B", inline: false }, 
            { name: `${EMOJI_ESTOQUE} Estoque Total do Dono`, value: `**R$ ${estoqueAtualSujo} ${ITEM_SUJO}**`, inline: false }
        )
        .setColor('#2ECC71') 
        .setFooter({ text: `Ação executada: Registro de Dinheiro Sujo.` });
    
    await interaction.editReply({ embeds: [embed] });

    await updatePainel(interaction, updatedCanal.dono_id); 
}

async function submitLavar(interaction) {
    const channelId = interaction.channelId;
    const channelData = await getCanalData(channelId); // Obtém o canal antes
    const config = await getConfig(); // Obtém a config global antes

    await interaction.deferReply({ ephemeral: true }); 
    
    const qtdSujoLavar = cleanNumber(interaction.fields.getTextInputValue('qtd_sujo_lavar'));

    if (qtdSujoLavar === 'ZERAR' || qtdSujoLavar <= 0) { 
        return interaction.editReply({ content: `${EMOJI_ERRO} Erro: A quantidade a processar deve ser um número inteiro positivo.` });
    }

    const estoqueAtualSujo = channelData.estoque[ITEM_SUJO] || 0;
    
    if (estoqueAtualSujo < qtdSujoLavar) {
        return interaction.editReply({ content: `${EMOJI_AVISO} Estoque Insuficiente: O Dono (<@${channelData.dono_id}>) possui R$ ${estoqueAtualSujo.toLocaleString('pt-BR')} ${ITEM_SUJO}, mas tentou processar R$ ${qtdSujoLavar.toLocaleString('pt-BR')}.` });
    }

    // Lógica de Lavagem
    const taxaLavagem = config.taxa_lavagem / 100;
    
    const lucroDoDono = Math.floor(qtdSujoLavar * taxaLavagem); 
    const valorLimpoGerado = qtdSujoLavar - lucroDoDono;

    // 1. Atualiza Estoque do Canal
    channelData.estoque[ITEM_SUJO] -= qtdSujoLavar;
    channelData.estoque[ITEM_LIMPO] = (channelData.estoque[ITEM_LIMPO] || 0) + valorLimpoGerado;
    
    // 2. Atualiza Lucro Global
    config.lucro_acumulado += lucroDoDono;
    
    // 3. Registra Log
    createLog(channelData, 'lavagem', interaction.user.id, 
                valorLimpoGerado, valorLimpoGerado, 
                { [ITEM_LIMPO]: channelData.estoque[ITEM_LIMPO], [ITEM_SUJO]: channelData.estoque[ITEM_SUJO] },
                { [ITEM_SUJO]: qtdSujoLavar, 'Lucro do Membro': valorLimpoGerado, 'Valor Limpo Gerado': valorLimpoGerado }); // Ajuste para refletir o valor que o dono recebe
    
    // 4. Salva no banco de dados
    await channelData.save();
    await config.save();
    
    const sujoRestante = (channelData.estoque[ITEM_SUJO]).toLocaleString('pt-BR');
    const lucroAtual = (channelData.estoque[ITEM_LIMPO]).toLocaleString('pt-BR');
    
    const embed = new EmbedBuilder()
        .setTitle(`✅ **PROCESSAMENTO CONCLUÍDO! (LAVAGEM)**`)
        .setDescription(`O Dono (<@${channelData.dono_id}>) processou com sucesso **R$ ${qtdSujoLavar.toLocaleString('pt-BR')} ${ITEM_SUJO}**.`)
        .addFields(
            { name: "Valor Processado (Consumido)", value: `-**R$ ${qtdSujoLavar.toLocaleString('pt-BR')} ${ITEM_SUJO}**`, inline: true },
            { name: "Lucro Retido para Fundo Global", value: `+**R$ ${lucroDoDono.toLocaleString('pt-BR')}**`, inline: true },
            { name: "Valor Limpo Gerado (Saída)", value: `**R$ ${valorLimpoGerado.toLocaleString('pt-BR')}**`, inline: true },
            { name: "\u200B", value: "\u200B", inline: false }, 
            { name: `${EMOJI_ESTOQUE} Estoque Sujo Restante`, value: `R$ ${sujoRestante}`, inline: true },
            { name: `${EMOJI_LAVAR} Lucro Acumulado Dono`, value: `R$ ${lucroAtual}`, inline: true }
        )
        .setColor('#3498DB') 
        .setFooter({ text: `Executado por: ${interaction.user.tag} | Taxa de Lucro Global: ${config.taxa_lavagem}%` });
    
    await interaction.editReply({ embeds: [embed] });

    await updatePainel(interaction, channelData.dono_id); 
}

async function submitAjuste(interaction) {
    const channelId = interaction.channelId;
    const channelData = await getCanalData(channelId);
    
    await interaction.deferReply({ ephemeral: true }); 
        
    const itemInput = interaction.fields.getTextInputValue('item_nome').trim().toLowerCase();
    const qtdAjuste = cleanNumber(interaction.fields.getTextInputValue('qtd_ajuste')); 
    
    let item;
    if (itemInput === 'sujo') { item = ITEM_SUJO; } 
    else if (itemInput === 'limpo') { item = ITEM_LIMPO; } 
    else { return interaction.editReply({ content: `${EMOJI_ERRO} Erro: Item **'${itemInput}'** não reconhecido. Use 'Sujo' ou 'Limpo'.` }); }
            
    if (qtdAjuste === 0 && qtdAjuste !== 'ZERAR') {
        return interaction.editReply({ content: `${EMOJI_AVISO} Aviso: Quantidade zero informada. Nenhuma alteração foi feita.` });
    }

    const estoqueAtual = channelData.estoque[item] || 0;
    let novoEstoque;
    let acao;

    if (qtdAjuste === 'ZERAR') {
        novoEstoque = 0;
        acao = "Zeramento Completo";
    } else {
        novoEstoque = estoqueAtual + qtdAjuste;
        acao = qtdAjuste >= 0 ? "Adição" : "Remoção";

        if (novoEstoque < 0) {
            return interaction.editReply({
                content: `${EMOJI_ERRO} Erro: Ação resultaria em estoque negativo. Estoque atual de **${item}**: R$ ${estoqueAtual.toLocaleString('pt-BR')}.`
            });
        }
    }
        
    // Atualiza os dados no documento local antes de salvar
    channelData.estoque[item] = novoEstoque;
    
    let incFarmSemana = 0;
    // Se o item sujo foi ajustado, ajustamos o farm semanal do canal
    if (item === ITEM_SUJO && qtdAjuste !== 'ZERAR') {
         incFarmSemana = qtdAjuste;
    }
    
    // 1. Registra Log (usa o novo estoque)
    createLog(channelData, 'ajuste', interaction.user.id, 
                item, qtdAjuste, 
                { [item]: novoEstoque });

    // 2. Salva no banco (Atualiza estoque e log)
    if (item === ITEM_SUJO && qtdAjuste !== 'ZERAR') {
         // Se for ajuste de Sujo, precisa garantir que o total_farm_semana não fique negativo
         channelData.total_farm_semana = Math.max(0, channelData.total_farm_semana + incFarmSemana);
    }
    await channelData.save();

    const ajusteValor = qtdAjuste === 'ZERAR' ? `Estoque Zerado` : `${acao} de R$ ${Math.abs(Number(qtdAjuste)).toLocaleString('pt-BR')}`;
    
    const embed = new EmbedBuilder()
        .setTitle(`${EMOJI_AJUSTE} Ajuste Manual de Estoque (Dono)`)
        .setDescription(`**Atenção:** Uma alteração manual foi aplicada ao estoque do Dono (<@${channelData.dono_id}>).`)
        .addFields(
            { name: "Item Alvo", value: `**${item}**`, inline: true },
            { name: `Ação Realizada`, value: `**${ajusteValor}**`, inline: true },
            { name: "Estoque Final", value: `**R$ ${novoEstoque.toLocaleString('pt-BR')}**`, inline: false }
        )
        .setColor('#FFA500') 
        .setFooter({ text: `Ação Crítica executada por: ${interaction.user.tag}` });
        
    await interaction.editReply({ embeds: [embed] });

    await updatePainel(interaction, channelData.dono_id); 
}

async function submitAjusteLucroGlobal(interaction) {
    const channelData = await getCanalData(interaction.channelId);
    
    await interaction.deferReply({ ephemeral: true }); 

    const qtdAjuste = cleanNumber(interaction.fields.getTextInputValue('qtd_ajuste_global')); 
    
    const config = await getConfig();
    const lucroAtual = config.lucro_acumulado;
    let novoLucro;
    let acao;

    if (qtdAjuste === 0 && qtdAjuste !== 'ZERAR') {
        return interaction.editReply({ content: `${EMOJI_AVISO} Aviso: Quantidade zero informada. Lucro Global inalterado.` });
    }

    if (qtdAjuste === 'ZERAR') {
        novoLucro = 0;
        acao = "Zeramento Completo";
    } else {
        novoLucro = lucroAtual + qtdAjuste;
        acao = qtdAjuste >= 0 ? "Adição" : "Remoção";

        if (novoLucro < 0) {
            return interaction.editReply({
                content: `${EMOJI_ERRO} Erro: Ação resultaria em Lucro Global negativo. Valor atual: R$ ${lucroAtual.toLocaleString('pt-BR')}.`
            });
        }
    }
        
    // 1. Atualiza o Lucro Global
    config.lucro_acumulado = novoLucro;
    await config.save();
        
    // 2. Logamos o ajuste no canal do executor
    createLog(channelData, 'ajuste_global', interaction.user.id, 
                'Lucro Global', qtdAjuste, 
                { 'Lucro Global': novoLucro });
    await channelData.save();

    const ajusteValor = qtdAjuste === 'ZERAR' ? `Zerado` : `${acao} de R$ ${Math.abs(Number(qtdAjuste)).toLocaleString('pt-BR')}`;

    const embed = new EmbedBuilder()
        .setTitle(`${EMOJI_GLOBAL_AJUSTE} AJUSTE CRÍTICO: FUNDO GLOBAL ALTERADO!`)
        .setDescription(`O valor total de Fundo Global Acumulado foi manualmente alterado. Esta é uma ação de alta gerência.`)
        .addFields(
            { name: "Ação Realizada", value: `**${ajusteValor}**`, inline: true },
            { name: "Novo Fundo Global", value: `**R$ ${novoLucro.toLocaleString('pt-BR')} ${ITEM_LIMPO}**`, inline: true }
        )
        .setColor('#DC143C') 
        .setFooter({ text: `Ação Crítica executada por: ${interaction.user.tag}` });
        
    await interaction.editReply({ embeds: [embed] });

    await updatePainel(interaction, channelData.dono_id); 
}

async function submitConfigTaxa(interaction) {
    const channelData = await getCanalData(interaction.channelId);

    await interaction.deferReply({ ephemeral: true }); 
    
    const novaTaxa = cleanNumber(interaction.fields.getTextInputValue('nova_taxa'));
    
    if (novaTaxa === 'ZERAR' || novaTaxa < 0 || novaTaxa > 100) {
        return interaction.editReply({ content: `${EMOJI_ERRO} Erro: A nova taxa deve ser um número inteiro entre 0 e 100.` });
    }

    const config = await getConfig();
    const taxaAntiga = config.taxa_lavagem;
    config.taxa_lavagem = novaTaxa;
    await config.save();

    // Logamos no canal do executor
    createLog(channelData, 'config', interaction.user.id, novaTaxa, null, null, null);
    await channelData.save();

    const embed = new EmbedBuilder()
        .setTitle(`${EMOJI_TAXA} Configuração Global Atualizada!`)
        .setDescription(`A Taxa de Lucro/Retenção Global foi ajustada, afetando todas as futuras lavagens no sistema.`)
        .addFields(
            { name: "Taxa Anterior", value: `${taxaAntiga}%`, inline: true },
            { name: "Nova Taxa", value: `**${novaTaxa}%**`, inline: true }
        )
        .setColor('#8A2BE2') 
        .setFooter({ text: `Ajuste executado por: ${interaction.user.tag}` });

    await interaction.editReply({ embeds: [embed] });
    
    await updatePainel(interaction, channelData.dono_id);
}

// SUBMISSÃO DE TRANSFERÊNCIA
async function submitTransfer(interaction) {
    const sendingChannelId = interaction.channelId;
    
    await interaction.deferReply({ ephemeral: true }); 

    const itemInput = interaction.fields.getTextInputValue('transfer_item').trim().toLowerCase();
    const qtdTransferir = cleanNumber(interaction.fields.getTextInputValue('transfer_qtd'));
    const targetUserId = interaction.fields.getTextInputValue('target_user_id').trim();

    let item;
    if (itemInput === 'sujo') { item = ITEM_SUJO; } 
    else if (itemInput === 'limpo') { item = ITEM_LIMPO; } 
    else { return interaction.editReply({ content: `${EMOJI_ERRO} Erro: Item **'${itemInput}'** não reconhecido. Use 'Sujo' ou 'Limpo'.` }); }
            
    if (qtdTransferir <= 0 || qtdTransferir === 'ZERAR') {
        return interaction.editReply({ content: `${EMOJI_ERRO} Erro: A quantidade a transferir deve ser um número inteiro positivo.` });
    }

    // 1. Validar Recebedor (Target)
    const targetChannelData = await Canal.findOne({ dono_id: targetUserId });
    if (!targetChannelData) {
        return interaction.editReply({ content: `${EMOJI_ERRO} Erro: O ID do Discord **${targetUserId}** não é Dono de nenhum Painel ativo. A transferência falhou.` });
    }
    const targetChannelId = targetChannelData._id;
    
    const sendingChannelData = await getCanalData(sendingChannelId);
    const sendingDonoId = sendingChannelData.dono_id;
    
    if (sendingDonoId === targetUserId) {
         return interaction.editReply({ content: `${EMOJI_ERRO} Erro: Transferência não permitida. Você não pode transferir para si mesmo.` });
    }
    
    // 2. Validar Estoque do Remetente
    const estoqueRemetente = sendingChannelData.estoque[item] || 0;
    if (estoqueRemetente < qtdTransferir) {
        return interaction.editReply({ content: `${EMOJI_AVISO} Estoque Insuficiente: Seu estoque de **${item}** (R$ ${estoqueRemetente.toLocaleString('pt-BR')}) é menor que o valor a ser transferido.` });
    }
    
    // 3. Executar Transferência e Salvar Logs
    sendingChannelData.estoque[item] -= qtdTransferir;
    targetChannelData.estoque[item] = (targetChannelData.estoque[item] || 0) + qtdTransferir;
    
    // Log do Remetente (Saída: valor positivo)
    createLog(sendingChannelData, 'transfer', interaction.user.id, item, qtdTransferir, { [item]: sendingChannelData.estoque[item] }, null, targetUserId);
    
    // Log do Recebedor (Entrada: valor negativo) - usa -qtdTransferir para logar entrada
    createLog(targetChannelData, 'transfer', interaction.user.id, item, -qtdTransferir, { [item]: targetChannelData.estoque[item] }, null, sendingDonoId); 
    
    await sendingChannelData.save();
    await targetChannelData.save(); 
    
    const embed = new EmbedBuilder()
        .setTitle(`${EMOJI_TRANSFER} **TRANSFERÊNCIA CONCLUÍDA**`)
        .setDescription(`O valor de **R$ ${qtdTransferir.toLocaleString('pt-BR')} ${item}** foi movido entre Donos.`)
        .addFields(
            { name: "Remetente", value: `<@${sendingDonoId}>`, inline: true },
            { name: "Recebedor", value: `<@${targetUserId}>`, inline: true },
            { name: "\u200B", value: "\u200B", inline: false }, 
            { name: `Novo Estoque Remetente`, value: `R$ ${sendingChannelData.estoque[item].toLocaleString('pt-BR')} ${item}`, inline: true },
            { name: `Novo Estoque Recebedor`, value: `R$ ${targetChannelData.estoque[item].toLocaleString('pt-BR')} ${item}`, inline: true }
        )
        .setColor('#00FF7F') 
        .setFooter({ text: `Ação executada por: ${interaction.user.tag}` });
        
    await interaction.editReply({ embeds: [embed] });

    // 4. Atualizar Painéis
    await updatePainel(interaction, sendingDonoId); 
    try {
        const targetChannel = await client.channels.fetch(targetChannelId);
        await updatePainel(targetChannel, targetChannelData.dono_id);
    } catch (e) {
        console.error("Erro ao tentar atualizar painel do recebedor:", e);
    }
}

// SUBMISSÃO DE RESET MANUAL DE RANKING
async function submitRankingReset(interaction) {
    await interaction.deferReply({ ephemeral: true }); 
    
    const channelData = await getCanalData(interaction.channelId);
    
    // Executa o reset e obtém o próximo ISO
    const { nextResetIso } = await checkAndResetRanking(client); 
    
    const donoId = channelData.dono_id;
    
    // Registra o log no canal do executor
    createLog(channelData, 'reset_ranking', interaction.user.id, 'Global', 0, null, null);
    await channelData.save();
    
    const timeRemaining = formatTimeRemaining(nextResetIso);

    const embed = new EmbedBuilder()
        .setTitle(`🏆 **RANKING SEMANAL REINICIADO MANUALMENTE!**`)
        .setDescription(`O placar de registro de Dinheiro Sujo foi zerado por comando gerencial. A disputa recomeça agora!`)
        .addFields(
            { name: "Próximo Ciclo Começa", value: `**IMEDIATAMENTE**`, inline: true },
            { name: `${EMOJI_CRONOMETRO} Próximo Reset Programado em`, value: `**${timeRemaining}**`, inline: true } 
        )
        .setColor('#4169E1') 
        .setFooter({ text: `Ação executada por: ${interaction.user.tag}` });
        
    await interaction.editReply({ embeds: [embed], content: `${EMOJI_SUCESSO} Ranking Zerado e notificado globalmente.` });
    
    await updatePainel(interaction, donoId);
}


// --- COMPONENTES (BOTÕES E MENU) ---

function getGerencialSelectMenu() {
    return new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
            .setCustomId('select_gerencial')
            .setPlaceholder(`${EMOJI_GERENCIAL} 🔒 Funções Gerenciais (Requer Autenticação)`)
            .addOptions(
                new StringSelectMenuOptionBuilder().setLabel('Ajuste Manual de Estoque (Canal)').setValue('ajuste_estoque').setEmoji(EMOJI_AJUSTE).setDescription('Altera o estoque do Dono. Requer Senha + Dono.'),
                new StringSelectMenuOptionBuilder().setLabel('Transferência de Saldo (Dono p/ Dono)').setValue('transfer').setEmoji(EMOJI_TRANSFER).setDescription('Move itens entre estoques de Donos. Requer Senha.'),
                new StringSelectMenuOptionBuilder().setLabel('Ajuste Manual de Fundo Global').setValue('ajuste_global').setEmoji(EMOJI_GLOBAL_AJUSTE).setDescription('Altera/Zera o Fundo Global. Requer Senha + Dono.'),
                new StringSelectMenuOptionBuilder().setLabel('Configurar Taxa de Lucro Global').setValue('config_taxa').setEmoji(EMOJI_TAXA).setDescription('Altera a porcentagem de lucro retido global. Requer Senha + Dono.'),
                new StringSelectMenuOptionBuilder().setLabel('Reset Manual de Ranking Semanal').setValue('reset_ranking').setEmoji(EMOJI_RANKING).setDescription('Zera o ranking de Dinheiro Sujo imediatamente. Requer Senha.'),
                new StringSelectMenuOptionBuilder().setLabel('Visualizar Logs de Ação').setValue('logs').setEmoji(EMOJI_LOGS).setDescription('Verifica as últimas ações no painel. Requer Senha + Dono.'),
                new StringSelectMenuOptionBuilder().setLabel('Visualizar Fundo Global Acumulado').setValue('lucro_global').setEmoji(EMOJI_LUCRO_GLOBAL).setDescription('Exibe o total de lucro retido pelo sistema. Requer Senha + Dono.') 
            )
    );
}

function getBotComponents() {
    const mainButtons = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('btn_farm').setLabel(`REGISTRAR ${ITEM_SUJO}`).setStyle(ButtonStyle.Success).setEmoji(EMOJI_FARM),
        new ButtonBuilder().setCustomId('btn_lavar').setLabel('PROCESSAR (LAVAGEM)').setStyle(ButtonStyle.Primary).setEmoji(EMOJI_LAVAR),
        new ButtonBuilder().setCustomId('btn_ranking').setLabel('VER RANKING TOP 3').setStyle(ButtonStyle.Danger).setEmoji(EMOJI_RANKING),
    );
    
    return [
        mainButtons,
        getGerencialSelectMenu() 
    ];
}


// --- INICIALIZAÇÃO ---

client.login(TOKEN).catch(err => {
    console.error("ERRO DE LOGIN. Verifique se o TOKEN no arquivo .env está correto.", err);
});