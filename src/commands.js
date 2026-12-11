const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  ChannelType,
  InteractionContextType,
  ContainerBuilder,
  SectionBuilder,
  ThumbnailBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  REST,
  Routes,
} = require('discord.js');
const db = require('./db');
const tracker = require('./tracker');
const panel = require('./panel');
const {
  EMOJI,
  COLORS,
  INVITE_CHANNEL_ID,
  INVITE_CHANNEL_URL,
  VANITY,
  text,
  sep,
  card,
  v2,
  pager,
  isAdmin,
  parseId,
  clamp,
  safeName,
} = require('./ui');

const PREFIXES = ['.', ','];
const HELP_PER_PAGE = 5;
const INFO_PER_PAGE = 10;
const COOLDOWN_MS = 2500;
const cooldowns = new Map();

const PUBLIC_COMMANDS = [
  {
    title: '📖 Ayuda',
    usage: '`.help` · `,help` · `/help`',
    desc: 'Muestra esta lista de comandos públicos.',
  },
  {
    title: '📨 Info de invitaciones',
    usage: '`.info [@usuario]` · `/info [usuario]`',
    desc: 'Invitaciones totales, válidas activas, no válidas (fake, left, rejoin) y la lista de invitados con su estado.',
  },
  {
    title: '🔗 Crear tu enlace',
    usage: '`.link` · `/link`',
    desc: `Guía paso a paso (PC y móvil) para crear tu enlace en <#${INVITE_CHANNEL_ID}>.`,
  },
];

const ADMIN_COMMANDS = [
  {
    title: '📜 Reglas',
    usage: '`.reglas #canal` · `/reglas canal`',
    desc: 'Envía al canal indicado el mensaje con las reglas de invitaciones. Solo usuarios con permiso de Administrador.',
  },
  {
    title: '⚙️ Panel',
    usage: '`,panel` · `.panel` · `/panel`',
    desc: 'Panel interactivo: días anti-fake, roles de recompensa, ajustar y resetear invitaciones.',
  },
  {
    title: '🛠️ Admin',
    usage: '`.admin` · `/admin`',
    desc: 'Muestra esta lista de comandos de administración.',
  },
  {
    title: '➕ Agregar invitaciones',
    usage: '`.addinvites @usuario cantidad`',
    desc: 'Suma invitaciones extra (bonus) a un usuario y actualiza sus roles.',
  },
  {
    title: '➖ Quitar invitaciones',
    usage: '`.removeinvites @usuario cantidad`',
    desc: 'Resta invitaciones a un usuario y actualiza sus roles.',
  },
  {
    title: '♻️ Resetear invitaciones',
    usage: '`.resetinvites @usuario`',
    desc: 'Deja las invitaciones válidas del usuario en 0 (el historial se conserva).',
  },
  {
    title: '⏳ Antigüedad anti-fake',
    usage: '`.setfaketime días`',
    desc: 'Cambia los días mínimos de antigüedad de cuenta (por defecto 90).',
  },
  {
    title: '🎁 Agregar rol de recompensa',
    usage: '`.addrolereward @rol cantidad`',
    desc: 'Entrega el rol al llegar a esa cantidad de invitaciones válidas (también edita uno existente).',
  },
  {
    title: '🗑️ Quitar rol de recompensa',
    usage: '`.removerolereward @rol`',
    desc: 'Elimina el rol de la lista de recompensas.',
  },
];

/* ---------- Constructores de mensajes ---------- */

function commandListPayload(kind, page, userId) {
  const list = kind === 'admin' ? ADMIN_COMMANDS : PUBLIC_COMMANDS;
  const totalPages = Math.max(1, Math.ceil(list.length / HELP_PER_PAGE));
  const p = clamp(page, 0, totalPages - 1);
  const body = list
    .slice(p * HELP_PER_PAGE, p * HELP_PER_PAGE + HELP_PER_PAGE)
    .map((c) => `**${c.title}**\n> ${c.desc}\n> **Uso:** ${c.usage}`)
    .join('\n\n');

  const container = new ContainerBuilder()
    .setAccentColor(kind === 'admin' ? COLORS.warn : COLORS.main)
    .addTextDisplayComponents(
      text(kind === 'admin' ? '## 🛠️ Comandos de administración' : '## 📖 Comandos disponibles'),
      text(
        kind === 'admin'
          ? '-# Solo administradores y el owner del bot.'
          : '-# Prefijos `.` y `,` — también disponibles como comandos `/`.',
      ),
    )
    .addSeparatorComponents(sep())
    .addTextDisplayComponents(text(body));

  if (totalPages > 1) {
    container.addSeparatorComponents(sep()).addActionRowComponents(pager(`${kind}:${userId}`, p, totalPages));
  }
  return v2([container]);
}

function statusLine(r) {
  const who = `<@${r.userId}> \`${safeName(r.userTag || r.userId)}\``;
  const left = r.left ? ' · salió' : '';
  switch (r.status) {
    case 'valid':
      return r.counted ? `${EMOJI.verify} ${who} — Válida` : `${EMOJI.cross} ${who} — Reseteada por un admin`;
    case 'left':
      return `${EMOJI.cross} ${who} — Left server`;
    case 'rejoin':
      return `${EMOJI.cross} ${who} — Rejoin — No es válido${left}`;
    case 'fake':
      return `${EMOJI.cross} ${who} — Fake — ${r.reason}${left}`;
    default:
      return `${EMOJI.cross} ${who} — ${r.reason || 'No válida'}${left}`;
  }
}

async function infoPayload(guild, target, page, requesterId) {
  const [stats, cfg] = await Promise.all([db.getStats(guild.id, target.id), db.getConfig(guild.id)]);
  const totalPages = Math.max(1, Math.ceil(stats.total / INFO_PER_PAGE));
  const p = clamp(page, 0, totalPages - 1);
  const rows = stats.total ? await db.getInvitedPage(guild.id, target.id, p * INFO_PER_PAGE, INFO_PER_PAGE) : [];

  const bonusText = stats.bonus ? ` _(incluye ${stats.bonus > 0 ? '+' : ''}${stats.bonus} ajustadas por staff)_` : '';
  const header =
    `## 📨 Invitaciones de ${safeName(target.username)}\n` +
    `${EMOJI.verify} **Válidas activas:** ${stats.validTotal}${bonusText}\n` +
    `📊 **Totales (histórico):** ${stats.total}\n` +
    `${EMOJI.cross} **No válidas:** ${stats.fake + stats.left + stats.rejoin} — ` +
    `Fake: ${stats.fake} · Left: ${stats.left} · Rejoin: ${stats.rejoin}`;

  const section = new SectionBuilder()
    .addTextDisplayComponents(text(header))
    .setThumbnailAccessory(new ThumbnailBuilder().setURL(target.displayAvatarURL({ extension: 'png', size: 128 })));

  const list = rows.length ? rows.map(statusLine).join('\n') : '_Todavía no hay invitados registrados._';
  const pageLabel = totalPages > 1 ? ` (página ${p + 1}/${totalPages})` : '';

  const container = new ContainerBuilder()
    .setAccentColor(COLORS.main)
    .addSectionComponents(section)
    .addSeparatorComponents(sep())
    .addTextDisplayComponents(
      text(`### 👥 Invitados${pageLabel}\n${list}`),
      text(`-# Anti-fake: cuentas con menos de ${cfg.fakeDays} días no cuentan · Crea tu enlace con \`.link\``),
    );

  if (totalPages > 1) {
    container.addSeparatorComponents(sep()).addActionRowComponents(pager(`info:${requesterId}:${target.id}`, p, totalPages));
  }
  return v2([container]);
}

function linkPayload() {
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
          `${EMOJI.verify} Revisa tu progreso con \`.info\` o \`/info\`.`,
      ),
    )
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(INVITE_CHANNEL_URL).setLabel('Ir al canal de invites').setEmoji('📨'),
      ),
    );
  return v2([container]);
}

async function rulesPayload(guild) {
  const cfg = await db.getConfig(guild.id);
  const rewards = await db.getRewards(guild.id);
  const months = Math.round(cfg.fakeDays / 30);
  const rewardsText = rewards.length
    ? rewards.map((r) => `🏅 **${r.invites}** invitaciones válidas → <@&${r.roleId}>`).join('\n')
    : '_Las recompensas se anunciarán pronto._';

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
          `${EMOJI.cross} **Rejoin:** si alguien que ya estuvo en el servidor vuelve a entrar, no cuenta.`,
      ),
    )
    .addSeparatorComponents(sep())
    .addTextDisplayComponents(
      text(
        '## 🎁 Recompensas\n' +
          `${rewardsText}\n` +
          '-# Los roles se entregan y se retiran automáticamente según tus invitaciones válidas activas.',
      ),
    )
    .addSeparatorComponents(sep())
    .addTextDisplayComponents(
      text(
        '## 📊 Comandos útiles\n' +
          '`.info` · `/info` — ver tu progreso\n' +
          '`.link` · `/link` — cómo crear tu enlace\n' +
          '-# Cualquier intento de abuso (cuentas alternativas, salir y entrar) se detecta y no cuenta. Las decisiones del staff son finales.',
      ),
    )
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('rules:info').setLabel('Ver mis invitaciones').setEmoji('📊').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('rules:link').setLabel('Cómo crear mi enlace').setEmoji('📘').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(INVITE_CHANNEL_URL).setLabel('Canal de invites').setEmoji('📨'),
      ),
    );
  return v2([container]);
}

/* ---------- Utilidades de contexto ---------- */

const errorCard = (msg) => v2([card(`${EMOJI.cross} Error`, msg, COLORS.err)]);
const okCard = (title, msg) => v2([card(`${EMOJI.verify} ${title}`, msg, COLORS.ok)]);

async function resolveUser(ctx, raw) {
  if (ctx.isSlash) return ctx.interaction.options.getUser('usuario');
  const id = parseId(raw);
  if (!id) return null;
  return ctx.client.users.fetch(id).catch(() => null);
}

function resolveRole(ctx, raw) {
  const id = parseId(raw);
  return id ? ctx.guild.roles.cache.get(id) || null : null;
}

function onCooldown(userId) {
  const now = Date.now();
  const last = cooldowns.get(userId) || 0;
  if (now - last < COOLDOWN_MS) return true;
  cooldowns.set(userId, now);
  if (cooldowns.size > 5000) {
    for (const [id, t] of cooldowns) if (now - t > COOLDOWN_MS) cooldowns.delete(id);
  }
  return false;
}

/* ---------- Comandos ---------- */

const HANDLERS = {
  help: {
    ephemeral: true,
    run: (ctx) => ctx.send(commandListPayload('public', 0, ctx.user.id)),
  },

  info: {
    ephemeral: false,
    run: async (ctx) => {
      const target = (await resolveUser(ctx, ctx.args[0])) || ctx.user;
      await ctx.send(await infoPayload(ctx.guild, target, 0, ctx.user.id));
    },
  },

  link: {
    ephemeral: false,
    run: (ctx) => ctx.send(linkPayload()),
  },

  admin: {
    admin: true,
    ephemeral: true,
    run: (ctx) => ctx.send(commandListPayload('admin', 0, ctx.user.id)),
  },

  panel: {
    admin: true,
    ephemeral: true,
    run: async (ctx) => ctx.send(await panel.buildPanel(ctx.guild)),
  },

  reglas: {
    admin: true,
    strictAdmin: true, // solo miembros con el permiso Administrador
    ephemeral: true,
    run: async (ctx) => {
      let channel = null;
      if (ctx.isSlash) {
        channel = ctx.interaction.options.getChannel('canal');
        if (channel) channel = ctx.guild.channels.cache.get(channel.id) || channel;
      } else {
        const id = parseId(ctx.args[0]);
        if (id) channel = ctx.guild.channels.cache.get(id) || (await ctx.guild.channels.fetch(id).catch(() => null));
      }
      if (!channel || !channel.isTextBased || !channel.isTextBased()) {
        return ctx.send(errorCard('Indica un canal de texto válido.\n**Uso:** `.reglas #canal` o `.reglas ID`'));
      }
      const perms = channel.permissionsFor(ctx.guild.members.me);
      if (!perms || !perms.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages])) {
        return ctx.send(errorCard(`No tengo permiso para ver o escribir en <#${channel.id}>.`));
      }
      await channel.send(await rulesPayload(ctx.guild));
      return ctx.send(okCard('Reglas enviadas', `El mensaje de reglas se publicó en <#${channel.id}>.`));
    },
  },

  addinvites: {
    admin: true,
    run: async (ctx) => {
      const user = await resolveUser(ctx, ctx.args[0]);
      const amount = Number.parseInt(ctx.args[1], 10);
      if (!user || !Number.isInteger(amount) || amount < 1 || amount > 100000) {
        return ctx.send(errorCard('**Uso:** `.addinvites @usuario cantidad`'));
      }
      await db.addBonus(ctx.guild.id, user.id, amount);
      tracker.queueSync(ctx.guild, user.id);
      const stats = await db.getStats(ctx.guild.id, user.id);
      return ctx.send(okCard('Invitaciones agregadas', `<@${user.id}> recibió **+${amount}**. Válidas ahora: **${stats.validTotal}**.`));
    },
  },

  removeinvites: {
    admin: true,
    run: async (ctx) => {
      const user = await resolveUser(ctx, ctx.args[0]);
      const amount = Number.parseInt(ctx.args[1], 10);
      if (!user || !Number.isInteger(amount) || amount < 1 || amount > 100000) {
        return ctx.send(errorCard('**Uso:** `.removeinvites @usuario cantidad`'));
      }
      await db.addBonus(ctx.guild.id, user.id, -amount);
      tracker.queueSync(ctx.guild, user.id);
      const stats = await db.getStats(ctx.guild.id, user.id);
      return ctx.send(okCard('Invitaciones quitadas', `<@${user.id}> perdió **${amount}**. Válidas ahora: **${stats.validTotal}**.`));
    },
  },

  resetinvites: {
    admin: true,
    run: async (ctx) => {
      const user = await resolveUser(ctx, ctx.args[0]);
      if (!user) return ctx.send(errorCard('**Uso:** `.resetinvites @usuario`'));
      await db.resetUser(ctx.guild.id, user.id);
      tracker.queueSync(ctx.guild, user.id);
      return ctx.send(okCard('Invitaciones reseteadas', `Las invitaciones válidas de <@${user.id}> quedaron en **0**.`));
    },
  },

  setfaketime: {
    admin: true,
    run: async (ctx) => {
      const days = Number.parseInt(ctx.args[0], 10);
      if (!Number.isInteger(days) || days < 0 || days > 3650) {
        return ctx.send(errorCard('**Uso:** `.setfaketime días` (entre 0 y 3650, ej. `90`)'));
      }
      await db.setFakeDays(ctx.guild.id, days);
      return ctx.send(okCard('Anti-fake actualizado', `Las cuentas con menos de **${days} días** serán marcadas como Fake.`));
    },
  },

  addrolereward: {
    admin: true,
    run: async (ctx) => {
      const role = resolveRole(ctx, ctx.args[0]);
      const count = Number.parseInt(ctx.args[1], 10);
      if (!role || !Number.isInteger(count) || count < 1 || count > 100000) {
        return ctx.send(errorCard('**Uso:** `.addrolereward @rol cantidad`'));
      }
      const problem = tracker.roleProblem(ctx.guild, role);
      if (problem) return ctx.send(errorCard(problem));
      await db.setReward(ctx.guild.id, role.id, count);
      tracker.resyncAll(ctx.guild);
      return ctx.send(okCard('Recompensa guardada', `<@&${role.id}> se entregará con **${count}** invitaciones válidas.`));
    },
  },

  removerolereward: {
    admin: true,
    run: async (ctx) => {
      const id = parseId(ctx.args[0]);
      if (!id) return ctx.send(errorCard('**Uso:** `.removerolereward @rol`'));
      const removed = await db.removeReward(ctx.guild.id, id);
      return ctx.send(
        removed
          ? okCard('Recompensa eliminada', `<@&${id}> ya no es un rol de recompensa.`)
          : errorCard('Ese rol no estaba configurado como recompensa.'),
      );
    },
  },
};

for (const [name, cmd] of Object.entries(HANDLERS)) cmd.name = name;

function hasAdministrator(perms) {
  try {
    return Boolean(perms && perms.has(PermissionFlagsBits.Administrator));
  } catch {
    return false;
  }
}

async function execute(cmd, ctx) {
  if (cmd.strictAdmin && !hasAdministrator(ctx.perms)) {
    return ctx.send(
      v2([card(`${EMOJI.cross} Sin permisos`, 'Solo los **administradores** del servidor pueden usar este comando.', COLORS.err)]),
    );
  }
  if (cmd.admin && !isAdmin(ctx.perms, ctx.user.id)) {
    return ctx.send(v2([card(`${EMOJI.cross} Sin permisos`, 'Este comando es solo para administradores.', COLORS.err)]));
  }
  try {
    await cmd.run(ctx);
  } catch (err) {
    console.error(`[cmd ${cmd.name}]`, err);
    await ctx.send(errorCard('Ocurrió un error al ejecutar el comando. Inténtalo de nuevo.')).catch(() => {});
  }
  return null;
}

/* ---------- Entradas ---------- */

async function handleMessage(message) {
  if (!message.guild || message.author.bot) return;
  const prefix = PREFIXES.find((p) => message.content.startsWith(p));
  if (!prefix) return;
  const args = message.content.slice(prefix.length).trim().split(/\s+/);
  const name = (args.shift() || '').toLowerCase();
  const cmd = HANDLERS[name];
  if (!cmd || onCooldown(message.author.id)) return;

  const ctx = {
    isSlash: false,
    client: message.client,
    guild: message.guild,
    user: message.author,
    perms: message.member?.permissions,
    args,
    send: (payload) => message.reply(payload),
  };
  await execute(cmd, ctx);
}

async function handleInteraction(interaction) {
  if (!interaction.inGuild() || !interaction.guild) return;

  if (interaction.isChatInputCommand()) {
    const cmd = HANDLERS[interaction.commandName];
    if (!cmd) return;
    await interaction.deferReply(cmd.ephemeral ? { flags: MessageFlags.Ephemeral } : {});
    const ctx = {
      isSlash: true,
      interaction,
      client: interaction.client,
      guild: interaction.guild,
      user: interaction.user,
      perms: interaction.memberPermissions,
      args: [],
      send: (payload) => interaction.editReply(payload),
    };
    await execute(cmd, ctx);
    return;
  }

  const id = interaction.customId || '';
  if (id.startsWith('panel:')) {
    await panel.handle(interaction);
    return;
  }
  if (!interaction.isButton()) return;

  const parts = id.split(':');
  const kind = parts[0];

  if (kind === 'help' || kind === 'admin') {
    if (interaction.user.id !== parts[1]) {
      await interaction.reply({ content: 'Solo quien usó el comando puede cambiar de página.', flags: MessageFlags.Ephemeral });
      return;
    }
    await interaction.update(commandListPayload(kind === 'admin' ? 'admin' : 'public', Number(parts[2]), parts[1]));
    return;
  }

  if (kind === 'info') {
    const [, requesterId, targetId, page] = parts;
    if (interaction.user.id !== requesterId) {
      await interaction.reply({ content: 'Solo quien usó el comando puede cambiar de página.', flags: MessageFlags.Ephemeral });
      return;
    }
    await interaction.deferUpdate();
    const target = await interaction.client.users.fetch(targetId).catch(() => null);
    if (!target) return;
    await interaction.editReply(await infoPayload(interaction.guild, target, Number(page), requesterId));
    return;
  }

  if (id === 'rules:link') {
    await interaction.reply({ ...linkPayload(), flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
    return;
  }

  if (id === 'rules:info') {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await interaction.editReply(await infoPayload(interaction.guild, interaction.user, 0, interaction.user.id));
  }
}

async function registerSlash(client) {
  const guildOnly = (b) => b.setContexts(InteractionContextType.Guild);
  const defs = [
    guildOnly(new SlashCommandBuilder().setName('help').setDescription('Muestra los comandos disponibles')),
    guildOnly(
      new SlashCommandBuilder()
        .setName('info')
        .setDescription('Muestra las invitaciones de un usuario')
        .addUserOption((o) => o.setName('usuario').setDescription('Usuario a consultar').setRequired(false)),
    ),
    guildOnly(new SlashCommandBuilder().setName('link').setDescription('Guía para crear tu enlace de invitación')),
    guildOnly(
      new SlashCommandBuilder()
        .setName('admin')
        .setDescription('Comandos de administración')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    ),
    guildOnly(
      new SlashCommandBuilder()
        .setName('panel')
        .setDescription('Panel de configuración de invitaciones')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    ),
    guildOnly(
      new SlashCommandBuilder()
        .setName('reglas')
        .setDescription('Envía las reglas de invitaciones a un canal')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .addChannelOption((o) =>
          o
            .setName('canal')
            .setDescription('Canal donde se publicarán las reglas')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
            .setRequired(true),
        ),
    ),
  ].map((b) => b.toJSON());

  const rest = new REST({ version: '10' }).setToken(process.env.TOKEN);
  const appId = process.env.CLIENT_ID || client.user.id;
  const route = process.env.GUILD_ID
    ? Routes.applicationGuildCommands(appId, process.env.GUILD_ID)
    : Routes.applicationCommands(appId);
  await rest.put(route, { body: defs });
  console.log(`[slash] ${defs.length} comandos registrados ${process.env.GUILD_ID ? 'en el servidor' : 'globalmente'}.`);
}

module.exports = { handleMessage, handleInteraction, registerSlash };
