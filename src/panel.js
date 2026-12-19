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
  MessageFlags,
  PermissionFlagsBits,
} = require('discord.js');
const { COLORS, text, sep, v2 } = require('./ui');
const roulette = require('./roulette');

const SESSION_TTL_MS = 20 * 60 * 1000;
const MIN_SECONDS = 15;
const MAX_SECONDS = 3600;
const MIN_DELAY = 1;
const MAX_DELAY = 120;
const DEFAULT_DELAY = 6;
const sessions = new Map(); // id del mensaje del panel -> configuración en curso

const ephemeral = (content) => ({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });

/* ---------- Utilidades ---------- */

function parseDuration(raw) {
  const m = String(raw || '').trim().toLowerCase().match(/^(\d+)\s*(s|seg|segundos?|m|min|minutos?|h|horas?)$/);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2][0];
  const seconds = unit === 's' ? n : unit === 'm' ? n * 60 : n * 3600;
  return seconds >= MIN_SECONDS && seconds <= MAX_SECONDS ? seconds : null;
}

/** Pausa entre eliminaciones: "6", "6s" o "1m". Entre 1 y 120 segundos. */
function parseDelay(raw) {
  const m = String(raw || '').trim().toLowerCase().match(/^(\d+)\s*(s|seg|segundos?|m|min|minutos?)?$/);
  if (!m) return null;
  const n = Number(m[1]);
  const seconds = m[2] && m[2][0] === 'm' ? n * 60 : n;
  return seconds >= MIN_DELAY && seconds <= MAX_DELAY ? seconds : null;
}

function formatSeconds(s) {
  if (s % 3600 === 0) return `${s / 3600} h`;
  if (s % 60 === 0) return `${s / 60} min`;
  if (s > 60) return `${Math.floor(s / 60)} min ${s % 60} s`;
  return `${s} s`;
}

function sweepSessions() {
  const now = Date.now();
  for (const [id, s] of sessions) if (now - s.touched > SESSION_TTL_MS) sessions.delete(id);
}

function getSession(interaction) {
  sweepSessions();
  const id = interaction.message?.id;
  let session = sessions.get(id);
  if (!session) {
    session = { game: 'roulette', sendId: null, claimId: null, prize: '', seconds: 0, delay: DEFAULT_DELAY, touched: Date.now() };
    sessions.set(id, session);
  }
  session.touched = Date.now();
  return session;
}

/* ---------- Vistas ---------- */

function mainView(guild) {
  const active = roulette.activeInGuild(guild.id);
  const activeText = active.length
    ? active
        .map((g) => {
          const ts = Math.floor(g.endsAt / 1000);
          const state = g.state === 'lobby' ? `inicia <t:${ts}:R>` : 'en juego';
          return `🔫 Ruleta Rusa en <#${g.channel.id}> — ${g.players.size} jugadores — ${state}`;
        })
        .join('\n')
    : '_No hay partidas activas._';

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
          '🔫 **Ruleta Rusa** — los jugadores se unen con un botón y el bot los va eliminando uno por uno, con frases graciosas, hasta que queda un ganador.',
      ),
    )
    .addSeparatorComponents(sep())
    .addTextDisplayComponents(text(`### 📡 Partidas activas\n${activeText}`))
    .addSeparatorComponents(sep())
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('gp:pick')
          .setPlaceholder('🎯 Elige un minijuego')
          .addOptions([
            {
              label: 'Ruleta Rusa',
              description: 'Configurar y enviar al canal',
              value: 'roulette',
              emoji: '🔫',
            },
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

function setupView(session) {
  const line = (label, value) => `${label} ${value}`;
  const summary = [
    line('📍 **Canal donde se envía:**', session.sendId ? `<#${session.sendId}>` : '⚠️ sin elegir'),
    line('🏆 **Canal para reclamar el premio:**', session.claimId ? `<#${session.claimId}>` : '⚠️ sin elegir'),
    line('🎁 **Premio:**', session.prize || '⚠️ sin definir'),
    line('⏰ **Tiempo para unirse:**', session.seconds ? formatSeconds(session.seconds) : '⚠️ sin definir'),
    line('⏱️ **Pausa entre eliminaciones:**', `${session.delay} s`),
  ].join('\n');

  const sendSelect = new ChannelSelectMenuBuilder()
    .setCustomId('gp:ch_send')
    .setPlaceholder('📍 Canal donde se enviará la ruleta')
    .setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
    .setMinValues(1)
    .setMaxValues(1);
  if (session.sendId) sendSelect.setDefaultChannels(session.sendId);

  const claimSelect = new ChannelSelectMenuBuilder()
    .setCustomId('gp:ch_claim')
    .setPlaceholder('🏆 Canal donde se reclama el premio')
    .setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
    .setMinValues(1)
    .setMaxValues(1);
  if (session.claimId) claimSelect.setDefaultChannels(session.claimId);

  const ready = session.sendId && session.claimId && session.prize && session.seconds;

  const container = new ContainerBuilder()
    .setAccentColor(COLORS.red)
    .addTextDisplayComponents(
      text('## 🔫 Ruleta Rusa — Configuración'),
      text(summary),
      text(ready ? '-# Todo listo. Pulsa **Enviar ruleta** para publicarla.' : '-# Completa lo que falta para poder enviarla.'),
    )
    .addSeparatorComponents(sep())
    .addActionRowComponents(new ActionRowBuilder().addComponents(sendSelect))
    .addActionRowComponents(new ActionRowBuilder().addComponents(claimSelect))
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('gp:edit').setLabel('Premio y tiempo').setEmoji('✏️').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('gp:launch').setLabel('Enviar ruleta').setEmoji('🚀').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('gp:back').setLabel('Volver').setEmoji('⬅️').setStyle(ButtonStyle.Secondary),
      ),
    );
  return v2([container]);
}

function editModal(session) {
  const prize = new TextInputBuilder()
    .setCustomId('prize')
    .setLabel('Premio')
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(100)
    .setPlaceholder('Ej: Soul King x2');
  if (session.prize) prize.setValue(session.prize);

  const time = new TextInputBuilder()
    .setCustomId('time')
    .setLabel('Tiempo para unirse (ej: 90s, 2m, 1h)')
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(10)
    .setPlaceholder('2m');
  if (session.seconds) time.setValue(session.seconds % 60 === 0 ? `${session.seconds / 60}m` : `${session.seconds}s`);

  const delay = new TextInputBuilder()
    .setCustomId('delay')
    .setLabel('Pausa entre eliminaciones (1 a 120 s)')
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(6)
    .setPlaceholder('6')
    .setValue(String(session.delay || DEFAULT_DELAY));

  return new ModalBuilder()
    .setCustomId('gp:m_edit')
    .setTitle('Premio, tiempo y pausa')
    .addComponents(
      new ActionRowBuilder().addComponents(prize),
      new ActionRowBuilder().addComponents(time),
      new ActionRowBuilder().addComponents(delay),
    );
}

/* ---------- Validación y envío ---------- */

function validate(guild, session) {
  if (!session.sendId || !session.claimId || !session.prize || !session.seconds) {
    return 'Faltan datos: elige los dos canales y define el premio y el tiempo.';
  }
  const channel = guild.channels.cache.get(session.sendId);
  if (!channel || !channel.isTextBased()) return 'No encuentro el canal donde se enviará la ruleta.';
  if (!guild.channels.cache.get(session.claimId)) return 'No encuentro el canal para reclamar el premio.';
  const perms = channel.permissionsFor(guild.members.me);
  const needed = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.AttachFiles];
  if (!perms || !perms.has(needed)) {
    return `Me faltan permisos en <#${channel.id}>: necesito ver el canal, enviar mensajes y adjuntar archivos.`;
  }
  if (roulette.getByChannel(channel.id)) return `Ya hay una ruleta activa en <#${channel.id}>.`;
  return null;
}

/* ---------- Interacciones (solo administradores) ---------- */

async function handle(interaction) {
  const guild = interaction.guild;
  const id = interaction.customId;

  if (interaction.isStringSelectMenu() && id === 'gp:pick') {
    sessions.set(interaction.message.id, {
      game: interaction.values[0],
      sendId: null,
      claimId: null,
      prize: '',
      seconds: 0,
      delay: DEFAULT_DELAY,
      touched: Date.now(),
    });
    return interaction.update(setupView(sessions.get(interaction.message.id)));
  }

  if (interaction.isChannelSelectMenu() && (id === 'gp:ch_send' || id === 'gp:ch_claim')) {
    const session = getSession(interaction);
    const picked = interaction.values[0];
    if (id === 'gp:ch_send') session.sendId = picked;
    else session.claimId = picked;
    return interaction.update(setupView(session));
  }

  if (interaction.isButton()) {
    if (id === 'gp:edit') return interaction.showModal(editModal(getSession(interaction)));

    if (id === 'gp:back' || id === 'gp:refresh') return interaction.update(mainView(guild));

    if (id === 'gp:cancel_all') {
      const count = roulette.cancelAll(guild.id);
      await interaction.update(mainView(guild));
      return interaction.followUp(ephemeral(count ? `⛔ Cancelé ${count} partida(s) activa(s).` : 'No había partidas activas.'));
    }

    if (id === 'gp:launch') {
      const session = getSession(interaction);
      const problem = validate(guild, session);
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
  }

  if (interaction.isModalSubmit() && id === 'gp:m_edit') {
    const session = getSession(interaction);
    const prize = interaction.fields.getTextInputValue('prize').replace(/\s+/g, ' ').trim();
    const seconds = parseDuration(interaction.fields.getTextInputValue('time'));
    const delay = parseDelay(interaction.fields.getTextInputValue('delay'));
    if (!prize) return interaction.reply(ephemeral('⚠️ Escribe el premio.'));
    if (!delay) {
      return interaction.reply(
        ephemeral(`⚠️ Pausa no válida. Escribe los segundos entre ${MIN_DELAY} y ${MAX_DELAY}. Ej: \`6\`, \`10s\` o \`1m\`.`),
      );
    }
    if (!seconds) {
      return interaction.reply(
        ephemeral(`⚠️ Tiempo no válido. Usa segundos, minutos u horas entre ${MIN_SECONDS} s y 1 h. Ej: \`90s\`, \`2m\`, \`1h\`.`),
      );
    }
    session.prize = prize;
    session.seconds = seconds;
    session.delay = delay;
    if (interaction.isFromMessage()) return interaction.update(setupView(session));
    return interaction.reply(ephemeral('✅ Guardado. Vuelve a abrir el panel.'));
  }

  return null;
}

module.exports = { mainView, handle, parseDuration, parseDelay, formatSeconds };
