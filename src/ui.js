const {
  ContainerBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  PermissionFlagsBits,
} = require('discord.js');

const OWNER_ID = process.env.OWNER_ID || '1379246266868826196';
const INVITE_CHANNEL_ID = '1489672846501347605';
const INVITE_CHANNEL_URL = 'https://discord.com/channels/1489514610020188301/1489672846501347605';
const VANITY = 'aura-family-x';

const EMOJI = {
  verify: '<:Verify:1495500023046340856>',
  cross: '<:pixelCross:1500375630779252837>',
};

const COLORS = {
  main: 0x5865f2,
  ok: 0x57f287,
  err: 0xed4245,
  warn: 0xfee75c,
};

const text = (content) => new TextDisplayBuilder().setContent(content);

const sep = (large = false) =>
  new SeparatorBuilder()
    .setDivider(true)
    .setSpacing(large ? SeparatorSpacingSize.Large : SeparatorSpacingSize.Small);

function card(title, body, color = COLORS.main) {
  return new ContainerBuilder()
    .setAccentColor(color)
    .addTextDisplayComponents(text(`### ${title}`))
    .addSeparatorComponents(sep())
    .addTextDisplayComponents(text(body));
}

function v2(components) {
  return {
    components,
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [], repliedUser: false },
  };
}

function pager(prefix, page, totalPages) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`${prefix}:${page - 1}`)
      .setLabel('◀ Anterior')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(page <= 0),
    new ButtonBuilder()
      .setCustomId(`pgind:${prefix}`)
      .setLabel(`${page + 1}/${totalPages}`)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(true),
    new ButtonBuilder()
      .setCustomId(`${prefix}:${page + 1}`)
      .setLabel('Siguiente ▶')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(page >= totalPages - 1),
  );
}

function parseId(raw) {
  if (!raw) return null;
  const match = String(raw).match(/(\d{17,20})/);
  return match ? match[1] : null;
}

function memberRoleIds(member) {
  if (!member || !member.roles) return [];
  if (member.roles.cache) return [...member.roles.cache.keys()];
  if (Array.isArray(member.roles)) return member.roles;
  return [];
}

const channelUrl = (guildId, channelId) => `https://discord.com/channels/${guildId}/${channelId}`;

const errorCard = (msg) => v2([card(`${EMOJI.cross} Error`, msg, COLORS.err)]);
const okCard = (title, msg) => v2([card(`${EMOJI.verify} ${title}`, msg, COLORS.ok)]);

const clamp = (n, min, max) => Math.min(Math.max(n, min), max);

const safeName = (name) => String(name ?? '').replace(/[`*_~|>]/g, '').slice(0, 32) || 'usuario';

module.exports = {
  OWNER_ID,
  INVITE_CHANNEL_ID,
  INVITE_CHANNEL_URL,
  VANITY,
  EMOJI,
  COLORS,
  text,
  sep,
  card,
  v2,
  pager,
  parseId,
  clamp,
  safeName,
  memberRoleIds,
  channelUrl,
  errorCard,
  okCard,
};
