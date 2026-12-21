const {
  ContainerBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  ChannelSelectMenuBuilder,
  ChannelType,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  AttachmentBuilder,
  MessageFlags,
  PermissionFlagsBits,
} = require('discord.js');
const { COLORS, text, sep, v2 } = require('./ui');
const { parseDuration, parseDelay, formatSeconds } = require('./time');
const roulette = require('./roulette');
const typing = require('./typing');
const words = require('./words');
const cards = require('./canvas');

const SESSION_TTL_MS = 20 * 60 * 1000;
const DEFAULT_DELAY = 6;
const sessions = new Map(); // id del mensaje del panel -> configuración en curso

const ephemeral = (content) => ({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });

/* ---------- Sesiones ---------- */

function newSession(game) {
  const base = { game, sendId: null, claimId: null, prize: '', seconds: 0, touched: Date.now() };
  if (game === 'typing') return { ...base, difficulty: 'facil', word: '', limit: 0 };
  return { ...base, delay: DEFAULT_DELAY };
}

function sweepSessions() {
  const now = Date.now();
  for (const [id, s] of sessions) if (now - s.touched > SESSION_TTL_MS) sessions.delete(id);
}

function getSession(interaction, game) {
  sweepSessions();
  const id = interaction.message?.id;
  let session = sessions.get(id);
  if (!session || session.game !== game) {
    session = newSession(game);
    sessions.set(id, session);
  }
  session.touched = Date.now();
  return session;
}

/* ---------- Vista principal ---------- */

function activeLines(guild) {
  const lines = [];
  for (const g of roulette.activeInGuild(guild.id)) {
    const state = g.state === 'lobby' ? `inicia <t:${Math.floor(g.endsAt / 1000)}:R>` : 'en juego';
    lines.push(`🔫 Ruleta Rusa en <#${g.channel.id}> — ${g.players.size} jugadores — ${state}`);
  }
  for (const g of typing.activeInGuild(guild.id)) {
    const state = g.state === 'countdown' ? `la palabra sale <t:${Math.floor(g.startsAt / 1000)}:R>` : 'en juego';
    lines.push(`⌨️ Escribe rápido en <#${g.channel.id}> — ${state}`);
  }
  return lines;
}

function mainView(guild) {
  const active = activeLines(guild);
  const container = new ContainerBuilder()
    .setAccentColor(COLORS.main)
    .addTextDisplayComponents(
      text('# 🎮 Panel de Minijuegos'),
      text('-# Elige un minijuego para configurarlo y enviarlo a un canal. · Comandos: `,panel` · `,ping` · `,permiso` (solo owner)'),
    )
    .addSeparatorComponents(sep(true))
    .addTextDisplayComponents(
      text(
        '### 🕹️ Minijuegos disponibles\n' +
          '🔫 **Ruleta Rusa** — los jugadores se unen con un botón y el bot los va eliminando uno por uno, con frases graciosas, hasta que queda un ganador.\n' +
          '⌨️ **Escribe rápido** — el bot publica una imagen con una palabra y gana el primero en copiarla exactamente igual (mayúsculas, tildes y signos incluidos).',
      ),
    )
    .addSeparatorComponents(sep())
    .addTextDisplayComponents(text(`### 📡 Partidas activas\n${active.length ? active.join('\n') : '_No hay partidas activas._'}`))
    .addSeparatorComponents(sep())
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('gp:pick')
          .setPlaceholder('🎯 Elige un minijuego')
          .addOptions([
            { label: 'Ruleta Rusa', description: 'Eliminaciones con frases hasta que queda un ganador', value: 'roulette', emoji: '🔫' },
            { label: 'Escribe rápido', description: 'El primero en copiar la palabra de la imagen gana', value: 'typing', emoji: '⌨️' },
          ]),
      ),
    )
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('gp:cancel_all').setLabel('Cancelar partidas activas').setEmoji('⛔').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId('gp:refresh').setLabel('Actualizar').setEmoji('🔄').setStyle(ButtonStyle.Secondary),
      ),
    );
  return v2([container]);
}

/* ---------- Piezas reutilizables ---------- */

function channelSelect(id, placeholder, selectedId, { optional = false } = {}) {
  const select = new ChannelSelectMenuBuilder()
    .setCustomId(id)
    .setPlaceholder(placeholder)
    .setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
    .setMinValues(optional ? 0 : 1)
    .setMaxValues(1);
  if (selectedId) select.setDefaultChannels(selectedId);
  return new ActionRowBuilder().addComponents(select);
}

function textInput({ id, label, placeholder, value, required = true, max = 100 }) {
  const input = new TextInputBuilder()
    .setCustomId(id)
    .setLabel(label)
    .setStyle(TextInputStyle.Short)
    .setRequired(required)
    .setMaxLength(max);
  if (placeholder) input.setPlaceholder(placeholder);
  if (value) input.setValue(value);
  return new ActionRowBuilder().addComponents(input);
}

const secondsToInput = (s) => (s % 3600 === 0 ? `${s / 3600}h` : s % 60 === 0 ? `${s / 60}m` : `${s}s`);

function backButtons(extra = []) {
  return new ActionRowBuilder().addComponents(...extra);
}

/* ---------- Ruleta Rusa ---------- */

function rouletteView(session) {
  const summary = [
    `📍 **Canal donde se envía:** ${session.sendId ? `<#${session.sendId}>` : '⚠️ sin elegir'}`,
    `🏆 **Canal para reclamar el premio:** ${session.claimId ? `<#${session.claimId}>` : '⚠️ sin elegir'}`,
    `🎁 **Premio:** ${session.prize || '⚠️ sin definir'}`,
    `⏰ **Tiempo para unirse:** ${session.seconds ? formatSeconds(session.seconds) : '⚠️ sin definir'}`,
    `⏱️ **Pausa entre eliminaciones:** ${session.delay} s`,
  ].join('\n');
  const ready = session.sendId && session.claimId && session.prize && session.seconds;

  const container = new ContainerBuilder()
    .setAccentColor(COLORS.red)
    .addTextDisplayComponents(
      text('## 🔫 Ruleta Rusa — Configuración'),
      text(summary),
      text(ready ? '-# Todo listo. Pulsa **Enviar ruleta** para publicarla.' : '-# Completa lo que falta para poder enviarla.'),
    )
    .addSeparatorComponents(sep())
    .addActionRowComponents(channelSelect('gp:ch_send:roulette', '📍 Canal donde se enviará la ruleta', session.sendId))
    .addActionRowComponents(channelSelect('gp:ch_claim:roulette', '🏆 Canal donde se reclama el premio', session.claimId))
    .addActionRowComponents(
      backButtons([
        new ButtonBuilder().setCustomId('gp:edit:roulette').setLabel('Premio y tiempo').setEmoji('✏️').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('gp:launch:roulette').setLabel('Enviar ruleta').setEmoji('🚀').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('gp:back').setLabel('Volver').setEmoji('⬅️').setStyle(ButtonStyle.Secondary),
      ]),
    );
  return v2([container]);
}

function rouletteModal(session) {
  return new ModalBuilder()
    .setCustomId('gp:m_edit:roulette')
    .setTitle('Premio, tiempo y pausa')
    .addComponents(
      textInput({ id: 'prize', label: 'Premio', placeholder: 'Ej: Soul King x2', value: session.prize }),
      textInput({
        id: 'time',
        label: 'Tiempo para unirse (ej: 90s, 2m, 1h)',
        placeholder: '2m',
        value: session.seconds ? secondsToInput(session.seconds) : '',
        max: 10,
      }),
      textInput({
        id: 'delay',
        label: 'Pausa entre eliminaciones (1 a 120 s)',
        placeholder: '6',
        value: String(session.delay || DEFAULT_DELAY),
        max: 6,
      }),
    );
}

/* ---------- Escribe rápido ---------- */

function typingView(session) {
  const level = words.DIFFICULTIES[session.difficulty];
  const autoLimit = session.word ? 180 : level.limitSeconds;
  const summary = [
    `📍 **Canal donde se envía:** ${session.sendId ? `<#${session.sendId}>` : '⚠️ sin elegir'}`,
    `🏆 **Canal para reclamar (opcional):** ${session.claimId ? `<#${session.claimId}>` : '— ninguno'}`,
    `🎁 **Premio:** ${session.prize || '⚠️ sin definir'}`,
    `⏰ **La palabra aparece en:** ${session.seconds ? formatSeconds(session.seconds) : '⚠️ sin definir'}`,
    `✍️ **Palabra personalizada:** ${session.word ? `sí (${[...session.word].length} caracteres)` : 'no — se usa la dificultad'}`,
    `🎯 **Dificultad:** ${level.emoji} ${level.label}${session.word ? ' _(no se usa: hay palabra personalizada)_' : ''}`,
    `⏳ **Tiempo para copiarla:** ${session.limit ? formatSeconds(session.limit) : `${formatSeconds(autoLimit)} (automático)`}`,
  ].join('\n');
  const ready = session.sendId && session.prize && session.seconds;

  const container = new ContainerBuilder()
    .setAccentColor(COLORS.gold)
    .addTextDisplayComponents(
      text('## ⌨️ Escribe rápido — Configuración'),
      text(summary),
      text(ready ? '-# Todo listo. Pulsa **Enviar** para publicar el anuncio.' : '-# Completa lo que falta para poder enviarlo.'),
    )
    .addSeparatorComponents(sep())
    .addActionRowComponents(channelSelect('gp:ch_send:typing', '📍 Canal donde se enviará', session.sendId))
    .addActionRowComponents(channelSelect('gp:ch_claim:typing', '🏆 Canal para reclamar el premio (opcional)', session.claimId, { optional: true }))
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('gp:diff:typing')
          .setPlaceholder('🎯 Dificultad de la palabra')
          .addOptions(
            Object.entries(words.DIFFICULTIES).map(([value, d]) => ({
              label: d.label,
              value,
              emoji: d.emoji,
              default: value === session.difficulty,
              description:
                value === 'troll'
                  ? 'Códigos al azar como A8m1n2JcnD9'
                  : value === 'facil'
                    ? 'Palabras cortas'
                    : value === 'medio'
                      ? 'Palabras largas con tildes'
                      : value === 'dificil'
                        ? 'Palabras muy largas'
                        : 'Palabras larguísimas con signos, números y mayúsculas',
            })),
          ),
      ),
    )
    .addActionRowComponents(
      backButtons([
        new ButtonBuilder().setCustomId('gp:edit:typing').setLabel('Premio y tiempo').setEmoji('✏️').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('gp:word:typing').setLabel('Palabra').setEmoji('🔤').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('gp:preview:typing').setLabel('Vista previa').setEmoji('👁️').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('gp:launch:typing').setLabel('Enviar').setEmoji('🚀').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('gp:back').setLabel('Volver').setEmoji('⬅️').setStyle(ButtonStyle.Secondary),
      ]),
    );
  return v2([container]);
}

function typingModal(session) {
  return new ModalBuilder()
    .setCustomId('gp:m_edit:typing')
    .setTitle('Premio y tiempos')
    .addComponents(
      textInput({ id: 'prize', label: 'Premio', placeholder: 'Ej: Soul King', value: session.prize }),
      textInput({
        id: 'time',
        label: 'La palabra aparece en... (ej: 30s, 2m)',
        placeholder: '1m',
        value: session.seconds ? secondsToInput(session.seconds) : '',
        max: 10,
      }),
      textInput({
        id: 'limit',
        label: 'Tiempo para copiarla (opcional, ej: 90s)',
        placeholder: 'Vacío = automático según la dificultad',
        value: session.limit ? secondsToInput(session.limit) : '',
        required: false,
        max: 10,
      }),
    );
}

function wordModal(session) {
  return new ModalBuilder()
    .setCustomId('gp:m_word:typing')
    .setTitle('Palabra personalizada')
    .addComponents(
      textInput({
        id: 'word',
        label: 'Palabra, una sola (vacío = usar dificultad)',
        placeholder: 'Sin espacios. Se copia IGUAL: mayúsculas, tildes y signos',
        value: session.word,
        required: false,
        max: cards.WORD_MAX_CHARS,
      }),
    );
}

/* ---------- Validación y envío ---------- */

function validateChannels(guild, session, { needClaim }) {
  const channel = guild.channels.cache.get(session.sendId);
  if (!channel || !channel.isTextBased()) return 'No encuentro el canal donde se enviará.';
  if (needClaim && !guild.channels.cache.get(session.claimId)) return 'No encuentro el canal para reclamar el premio.';
  if (session.claimId && !guild.channels.cache.get(session.claimId)) return 'No encuentro el canal para reclamar el premio.';
  const perms = channel.permissionsFor(guild.members.me);
  const needed = [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.AttachFiles,
    PermissionFlagsBits.ReadMessageHistory,
  ];
  if (!perms || !perms.has(needed)) {
    return `Me faltan permisos en <#${channel.id}>: necesito ver el canal, enviar mensajes, adjuntar archivos y leer el historial.`;
  }
  if (roulette.getByChannel(channel.id) || typing.getByChannel(channel.id)) {
    return `Ya hay un minijuego activo en <#${channel.id}>.`;
  }
  return null;
}

function validateRoulette(guild, session) {
  if (!session.sendId || !session.claimId || !session.prize || !session.seconds) {
    return 'Faltan datos: elige los dos canales y define el premio y el tiempo.';
  }
  return validateChannels(guild, session, { needClaim: true });
}

function validateTyping(guild, session) {
  if (!session.sendId || !session.prize || !session.seconds) {
    return 'Faltan datos: elige el canal y define el premio y cuándo aparece la palabra.';
  }
  if (session.word) {
    const wordProblem = cards.checkWord(session.word);
    if (wordProblem) return `La palabra personalizada no es válida: ${wordProblem}`;
  }
  return validateChannels(guild, session, { needClaim: false });
}

async function launchRoulette(interaction, session) {
  const guild = interaction.guild;
  const problem = validateRoulette(guild, session);
  if (problem) return interaction.reply(ephemeral(`⚠️ ${problem}`));

  await interaction.deferUpdate();
  try {
    const channel = guild.channels.cache.get(session.sendId);
    const game = await roulette.create({
      client: interaction.client,
      guild,
      channel,
      claimChannelId: session.claimId,
      prize: session.prize,
      joinMs: session.seconds * 1000,
      delayMs: (session.delay || DEFAULT_DELAY) * 1000,
      hostId: interaction.user.id,
    });
    sessions.delete(interaction.message.id);
    await interaction.editReply(mainView(guild));
    return interaction.followUp(
      ephemeral(`✅ Ruleta enviada en <#${channel.id}>. Inicia <t:${Math.floor(game.endsAt / 1000)}:R>.\n${game.message.url}`),
    );
  } catch (err) {
    console.error('[panel] No pude crear la ruleta:', err);
    return interaction.followUp(ephemeral(`⚠️ No pude enviar la ruleta: ${err.message}`));
  }
}

async function launchTyping(interaction, session) {
  const guild = interaction.guild;
  const problem = validateTyping(guild, session);
  if (problem) return interaction.reply(ephemeral(`⚠️ ${problem}`));

  await interaction.deferUpdate();
  try {
    const channel = guild.channels.cache.get(session.sendId);
    const game = await typing.create({
      client: interaction.client,
      guild,
      channel,
      claimChannelId: session.claimId,
      prize: session.prize,
      startMs: session.seconds * 1000,
      difficulty: session.difficulty,
      customWord: session.word || null,
      limitMs: session.limit ? session.limit * 1000 : 0,
      hostId: interaction.user.id,
    });
    sessions.delete(interaction.message.id);
    await interaction.editReply(mainView(guild));
    return interaction.followUp(
      ephemeral(`✅ Escribe rápido enviado en <#${channel.id}>. La palabra aparece <t:${Math.floor(game.startsAt / 1000)}:R>.\n${game.announcement.url}`),
    );
  } catch (err) {
    console.error('[panel] No pude crear Escribe rápido:', err);
    return interaction.followUp(ephemeral(`⚠️ No pude enviarlo: ${err.message}`));
  }
}

async function preview(interaction, session) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const level = words.DIFFICULTIES[session.difficulty];
  const custom = Boolean(session.word);
  const word = custom ? session.word : words.pickWord(session.difficulty);
  const buffer = await cards.wordCard({
    word,
    badge: custom ? 'PERSONALIZADA' : level.label.toUpperCase(),
    color: custom ? '#5865f2' : level.color,
  });
  return interaction.editReply({
    content: custom
      ? '👁️ Así se verá tu palabra (solo lo ves tú):'
      : `👁️ Ejemplo del modo **${level.label}**. La palabra real será otra distinta (solo lo ves tú):`,
    files: [new AttachmentBuilder(buffer, { name: 'vista-previa.png' })],
  });
}

/* ---------- Interacciones (solo quienes tienen permiso) ---------- */

const setupView = (session) => (session.game === 'typing' ? typingView(session) : rouletteView(session));

async function handle(interaction) {
  const guild = interaction.guild;
  const [, action, gameArg] = interaction.customId.split(':');
  const game = gameArg === 'typing' ? 'typing' : 'roulette'; // sin sufijo = ruleta (paneles antiguos)

  if (interaction.isStringSelectMenu() && action === 'pick') {
    const chosen = interaction.values[0] === 'typing' ? 'typing' : 'roulette';
    const session = newSession(chosen);
    sessions.set(interaction.message.id, session);
    return interaction.update(setupView(session));
  }

  if (interaction.isStringSelectMenu() && action === 'diff') {
    const session = getSession(interaction, 'typing');
    if (words.DIFFICULTIES[interaction.values[0]]) session.difficulty = interaction.values[0];
    return interaction.update(typingView(session));
  }

  if (interaction.isChannelSelectMenu() && (action === 'ch_send' || action === 'ch_claim')) {
    const session = getSession(interaction, game);
    const picked = interaction.values[0] || null;
    if (action === 'ch_send') session.sendId = picked;
    else session.claimId = picked;
    return interaction.update(setupView(session));
  }

  if (interaction.isButton()) {
    if (action === 'edit') {
      const session = getSession(interaction, game);
      return interaction.showModal(game === 'typing' ? typingModal(session) : rouletteModal(session));
    }
    if (action === 'word') return interaction.showModal(wordModal(getSession(interaction, 'typing')));
    if (action === 'preview') return preview(interaction, getSession(interaction, 'typing'));
    if (action === 'back' || action === 'refresh') return interaction.update(mainView(guild));

    if (action === 'cancel_all') {
      const count = roulette.cancelAll(guild.id) + typing.cancelAll(guild.id);
      await interaction.update(mainView(guild));
      return interaction.followUp(ephemeral(count ? `⛔ Cancelé ${count} partida(s) activa(s).` : 'No había partidas activas.'));
    }

    if (action === 'launch') {
      const session = getSession(interaction, game);
      return game === 'typing' ? launchTyping(interaction, session) : launchRoulette(interaction, session);
    }
  }

  if (interaction.isModalSubmit() && action === 'm_edit') {
    const session = getSession(interaction, game);
    const prize = interaction.fields.getTextInputValue('prize').replace(/\s+/g, ' ').trim();
    if (!prize) return interaction.reply(ephemeral('⚠️ Escribe el premio.'));

    if (game === 'typing') {
      const startIn = parseDuration(interaction.fields.getTextInputValue('time'), 15, 3600);
      if (!startIn) {
        return interaction.reply(ephemeral('⚠️ Tiempo no válido. Usa entre 15 s y 1 h con unidad. Ej: `30s`, `2m`, `1h`.'));
      }
      const limitRaw = interaction.fields.getTextInputValue('limit').trim();
      let limit = 0;
      if (limitRaw) {
        limit = parseDuration(limitRaw, 10, 1800);
        if (!limit) return interaction.reply(ephemeral('⚠️ Tiempo para copiarla no válido. Usa entre 10 s y 30 min. Ej: `90s`, `3m`. O déjalo vacío.'));
      }
      session.prize = prize;
      session.seconds = startIn;
      session.limit = limit;
    } else {
      const seconds = parseDuration(interaction.fields.getTextInputValue('time'), 15, 3600);
      const delay = parseDelay(interaction.fields.getTextInputValue('delay'));
      if (!seconds) {
        return interaction.reply(ephemeral('⚠️ Tiempo no válido. Usa segundos, minutos u horas entre 15 s y 1 h. Ej: `90s`, `2m`, `1h`.'));
      }
      if (!delay) {
        return interaction.reply(ephemeral('⚠️ Pausa no válida. Escribe los segundos entre 1 y 120. Ej: `6`, `10s` o `1m`.'));
      }
      session.prize = prize;
      session.seconds = seconds;
      session.delay = delay;
    }
    if (interaction.isFromMessage()) return interaction.update(setupView(session));
    return interaction.reply(ephemeral('✅ Guardado. Vuelve a abrir el panel.'));
  }

  if (interaction.isModalSubmit() && action === 'm_word') {
    const session = getSession(interaction, 'typing');
    const raw = interaction.fields.getTextInputValue('word').normalize('NFC').trim();
    if (raw) {
      const problem = cards.checkWord(raw);
      if (problem) return interaction.reply(ephemeral(`⚠️ ${problem}`));
    }
    session.word = raw;
    if (interaction.isFromMessage()) return interaction.update(typingView(session));
    return interaction.reply(ephemeral('✅ Guardado. Vuelve a abrir el panel.'));
  }

  return null;
}

module.exports = { mainView, handle, parseDuration, parseDelay, formatSeconds };
