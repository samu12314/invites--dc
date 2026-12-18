const {
  ContainerBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  MessageFlags,
  PermissionFlagsBits,
} = require('discord.js');

const OWNER_ID = process.env.OWNER_ID || '1379246266868826196';

const COLORS = {
  main: 0x5865f2,
  red: 0xed4245,
  green: 0x57f287,
  gold: 0xf1c40f,
  grey: 0x747f8d,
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

/** Mensaje Components V2 sin menciones automáticas. */
function v2(components, extra = {}) {
  return {
    components,
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [] },
    ...extra,
  };
}

/** Solo el owner del bot o quien tenga el permiso Administrador. */
function isAdmin(perms, userId) {
  if (userId === OWNER_ID) return true;
  try {
    return Boolean(perms && perms.has(PermissionFlagsBits.Administrator));
  } catch {
    return false;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

module.exports = { OWNER_ID, COLORS, text, sep, card, v2, isAdmin, sleep };
