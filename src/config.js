const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const db = require('./db');
const { channelUrl } = require('./ui');

/**
 * Claves configurables con `.config`. Los valores por defecto son los IDs
 * que se pasaron al crear el bot; se pueden cambiar sin tocar el código.
 */
const KEYS = {
  comandos: { label: 'Canal de comandos', type: 'channel', def: '489672947994984489', aliases: ['commands', 'comando'] },
  link: { label: 'Canal: cómo sacar tu link', type: 'channel', def: '580499655645950', aliases: ['tutorial', 'enlace'] },
  reglas: { label: 'Canal: reglas de invitaciones', type: 'channel', def: '', aliases: ['rules', 'regla'] },
  rewards: { label: 'Canal: Invite Rewards', type: 'channel', def: '158104754294447925', aliases: ['recompensas'] },
  reclamar: { label: 'Canal: Reclamar premio', type: 'channel', def: '1489672922691010723', aliases: ['claim'] },
  stock: { label: 'Canal: stock de invitaciones', type: 'channel', def: '', aliases: [] },
  entregas: { label: 'Canal: entregas (Proff)', type: 'channel', def: '', aliases: [] },
  pingcanal: { label: 'Canal: ping de bienvenida', type: 'channel', def: '', aliases: ['ping'] },
  invitebot: { label: 'Bot que muestra invitaciones', type: 'user', def: '8998998589837935', aliases: ['bot'] },
};

const ALIASES = {};
for (const [key, def] of Object.entries(KEYS)) {
  ALIASES[key] = key;
  for (const alias of def.aliases) ALIASES[alias] = key;
}
const resolveKey = (name) => ALIASES[String(name || '').toLowerCase()] || null;

async function get(guildId, key) {
  const all = await db.loadSettings(guildId);
  if (all.has(key)) return all.get(key);
  return KEYS[key]?.def ?? '';
}

async function set(guildId, key, value) {
  await db.setSetting(guildId, key, value);
  await db.clearErrors(guildId, key).catch(() => {});
}

async function reset(guildId, key) {
  await db.deleteSetting(guildId, key);
  await db.clearErrors(guildId, key).catch(() => {});
}

async function logError(guildId, key, message) {
  try {
    await db.logError(guildId, key, message);
  } catch (err) {
    console.error('[errlog]', err.message);
  }
}

/** ID configurado para un canal (el stock usa el de rewards si no tiene uno propio). */
async function channelId(guildId, key) {
  let id = await get(guildId, key);
  if (!id && key === 'stock') id = await get(guildId, 'rewards');
  return id;
}

/** Devuelve el canal si existe. Si no, lo anota en `.log` y devuelve null. */
async function channelFor(guild, key, { report = true } = {}) {
  const id = await channelId(guild.id, key);
  const label = KEYS[key]?.label || key;
  if (!id) {
    if (report) await logError(guild.id, key, `"${label}" no está configurado.`);
    return null;
  }
  const channel = guild.channels.cache.get(id);
  if (!channel) {
    if (report) await logError(guild.id, key, `El canal "${label}" no existe (ID ${id}).`);
    return null;
  }
  return channel;
}

/** Texto del botón "Cómo ver tus invitaciones". */
async function howtoText(guild) {
  const botId = await get(guild.id, 'invitebot');
  await channelFor(guild, 'comandos');
  const cmdId = await channelId(guild.id, 'comandos');
  const where = cmdId ? ` en <#${cmdId}>` : ' en el canal de comandos';
  return `Para ver tus invitaciones usa <@${botId}> i${where}`;
}

const FOOTER_LINKS = [
  { key: 'reglas', label: 'Reglas de invitaciones', emoji: '📜' },
  { key: 'link', label: 'Cómo sacar tu link', emoji: '🔗' },
  { key: 'rewards', label: 'Invite Rewards', emoji: '🎁' },
  { key: 'reclamar', label: 'Reclamar premio', emoji: '🏆' },
];

/**
 * Fila de botones al final de los mensajes. No incluye el botón que
 * llevaría al mismo canal donde se publica el mensaje (excludeChannelId),
 * y omite (anotando el error en `.log`) los canales que no existen.
 */
async function footerRow(guild, excludeChannelId) {
  const buttons = [];
  for (const item of FOOTER_LINKS) {
    const channel = await channelFor(guild, item.key);
    if (!channel || channel.id === excludeChannelId) continue;
    buttons.push(
      new ButtonBuilder()
        .setStyle(ButtonStyle.Link)
        .setURL(channelUrl(guild.id, channel.id))
        .setLabel(item.label)
        .setEmoji(item.emoji),
    );
  }
  buttons.push(
    new ButtonBuilder()
      .setCustomId('howto:invites')
      .setStyle(ButtonStyle.Secondary)
      .setLabel('Cómo ver tus invitaciones')
      .setEmoji('📊'),
  );
  return new ActionRowBuilder().addComponents(buttons);
}

module.exports = {
  KEYS,
  resolveKey,
  get,
  set,
  reset,
  logError,
  channelId,
  channelFor,
  howtoText,
  footerRow,
};
