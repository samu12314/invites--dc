const {
  ContainerBuilder,
  ActionRowBuilder,
  ChannelSelectMenuBuilder,
  ChannelType,
  PermissionFlagsBits,
} = require('discord.js');
const db = require('./db');
const config = require('./config');
const { EMOJI, COLORS, INVITE_CHANNEL_ID, VANITY, text, sep, v2, errorCard, okCard } = require('./ui');

/* ---------- Guía para crear el enlace (.link) ---------- */

async function linkPayload(guild, targetChannelId) {
  const botId = await config.get(guild.id, 'invitebot');
  await config.channelFor(guild, 'comandos');
  const cmdId = await config.channelId(guild.id, 'comandos');
  const where = cmdId ? ` en <#${cmdId}>` : '';

  const container = new ContainerBuilder()
    .setAccentColor(COLORS.main)
    .addTextDisplayComponents(
      text(
        '## 🔗 Cómo crear tu enlace de invitación\n' +
          `Para que tus invitaciones **cuenten**, usa **tu propio enlace** creado en <#${INVITE_CHANNEL_ID}>.`,
      ),
    )
    .addSeparatorComponents(sep())
    .addTextDisplayComponents(
      text(
        '### 💻 Desde PC\n' +
          `1. Entra al canal <#${INVITE_CHANNEL_ID}>.\n` +
          '2. Pasa el cursor sobre el nombre del canal y pulsa el ícono **Crear invitación** (👤+), o haz clic derecho → **Invitar personas**.\n' +
          '3. Pulsa **Editar enlace de invitación**.\n' +
          '4. En **Caducar después de** elige **Nunca** y en **Número máximo de usos** elige **Sin límite**.\n' +
          '5. Pulsa **Generar un nuevo enlace**, cópialo y compártelo.',
      ),
      text(
        '### 📱 Desde el móvil\n' +
          `1. Abre la lista de canales y mantén presionado <#${INVITE_CHANNEL_ID}>.\n` +
          '2. Toca **Invitar**.\n' +
          '3. Toca **Editar enlace de invitación** (o el ícono ⚙️).\n' +
          '4. Ajusta **Caducar después de: Nunca** y **Usos: Sin límite**, y guarda.\n' +
          '5. Toca **Copiar** y compártelo.',
      ),
    )
    .addSeparatorComponents(sep())
    .addTextDisplayComponents(
      text(
        '### ⚠️ Importante\n' +
          `${EMOJI.cross} El enlace \`discord.gg/${VANITY}\` es el enlace del servidor: **no suma invitaciones** a nadie.\n` +
          `${EMOJI.verify} Revisa tus invitaciones con <@${botId}> i${where}.`,
      ),
    )
    .addSeparatorComponents(sep())
    .addActionRowComponents(await config.footerRow(guild, targetChannelId));

  return v2([container]);
}

/* ---------- Reglas de invitaciones (.reglas) ---------- */

async function rulesPayload(guild, targetChannelId) {
  const cfg = await db.getConfig(guild.id);
  const months = Math.round(cfg.fakeDays / 30);

  const container = new ContainerBuilder()
    .setAccentColor(COLORS.main)
    .addTextDisplayComponents(
      text(
        '# 📜 Reglas del Sistema de Invitaciones\n' +
          'Solo las invitaciones **válidas** cuentan para las recompensas. Léelas con atención.',
      ),
    )
    .addSeparatorComponents(sep(true))
    .addTextDisplayComponents(
      text(
        `## ${EMOJI.verify} Una invitación es válida si…\n` +
          `• El invitado entra con **tu enlace personal**, creado en <#${INVITE_CHANNEL_ID}>.\n` +
          `• La cuenta del invitado tiene **al menos ${cfg.fakeDays} días** de antigüedad (≈ ${months} meses).\n` +
          '• Es la **primera vez** que esa persona entra al servidor.\n' +
          '• El invitado **permanece** en el servidor.',
      ),
    )
    .addSeparatorComponents(sep())
    .addTextDisplayComponents(
      text(
        `## ${EMOJI.cross} Una invitación NO es válida si…\n` +
          `${EMOJI.cross} **Enlace del servidor:** quien entra por \`discord.gg/${VANITY}\` no suma a nadie.\n` +
          `${EMOJI.cross} **Fake:** la cuenta tiene menos de ${cfg.fakeDays} días.\n` +
          `${EMOJI.cross} **Left server:** si tu invitado se va, se resta de tus válidas y tus roles se actualizan solos.\n` +
          `${EMOJI.cross} **Rejoin:** si alguien que ya estuvo en el servidor vuelve a entrar, no cuenta.\n` +
          '-# Cualquier intento de abuso (cuentas alternativas, salir y entrar) se detecta y no cuenta. Las decisiones del staff son finales.',
      ),
    )
    .addSeparatorComponents(sep())
    .addActionRowComponents(await config.footerRow(guild, targetChannelId));

  return v2([container]);
}

/* ---------- Selector de canal ---------- */

const KIND_LABELS = { link: 'la guía para crear el enlace', reglas: 'las reglas de invitaciones' };

function channelPicker(kind, userId) {
  const container = new ContainerBuilder()
    .setAccentColor(COLORS.main)
    .addTextDisplayComponents(
      text(`### 📍 Selecciona el canal\nElige abajo el canal donde se enviará ${KIND_LABELS[kind]}.`),
    )
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ChannelSelectMenuBuilder()
          .setCustomId(`post:${kind}:${userId}`)
          .setPlaceholder('Selecciona un canal...')
          .setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
          .setMinValues(1)
          .setMaxValues(1),
      ),
    );
  return v2([container]);
}

/** Publica el mensaje en un canal concreto. Devuelve un texto extra si guardó algo. */
async function postTo(guild, kind, channel) {
  const me = guild.members.me;
  const perms = channel.permissionsFor(me);
  if (!perms || !perms.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages])) {
    throw new Error(`No tengo permiso para ver o escribir en <#${channel.id}>.`);
  }
  const payload = kind === 'link' ? await linkPayload(guild, channel.id) : await rulesPayload(guild, channel.id);
  await channel.send(payload);

  // Si todavía no hay canal de reglas guardado, usamos este (así no se repite su botón).
  if (kind === 'reglas' && !(await config.get(guild.id, 'reglas'))) {
    await config.set(guild.id, 'reglas', channel.id);
    return `\nGuardé <#${channel.id}> como canal de reglas (cámbialo con \`.config reglas #canal\`).`;
  }
  return '';
}

async function handleSelect(interaction) {
  const [, kind] = interaction.customId.split(':');
  await interaction.deferUpdate();
  const picked = interaction.channels.first();
  const channel = picked ? interaction.guild.channels.cache.get(picked.id) : null;
  if (!channel || !channel.isTextBased()) {
    return interaction.editReply(errorCard('No pude usar ese canal. Vuelve a ejecutar el comando.'));
  }
  try {
    const extra = await postTo(interaction.guild, kind, channel);
    return interaction.editReply(okCard('Enviado', `Publiqué ${KIND_LABELS[kind]} en <#${channel.id}>.${extra}`));
  } catch (err) {
    await config.logError(interaction.guild.id, `post:${kind}`, err.message);
    return interaction.editReply(errorCard(err.message));
  }
}

module.exports = { linkPayload, rulesPayload, channelPicker, postTo, handleSelect };
