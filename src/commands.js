const {
  PermissionFlagsBits,
  MessageFlags,
  REST,
  Routes,
  ContainerBuilder,
  SectionBuilder,
  ThumbnailBuilder,
} = require('discord.js');
const db = require('./db');
const config = require('./config');
const staff = require('./staff');
const panel = require('./panel');
const posts = require('./posts');
const stock = require('./stock');
const proofs = require('./proofs');
const {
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
  errorCard,
  okCard,
} = require('./ui');

const { LEVEL, LEVEL_NAMES } = staff;
const PREFIXES = ['.', ','];
const HELP_PER_PAGE = 5;
const INFO_PER_PAGE = 10;
const COOLDOWN_MS = 1500;
const cooldowns = new Map();

/* ---------------------------------------------------------------
 * Documentación de comandos (.help)
 * ------------------------------------------------------------- */
const DOCS = [
  { level: LEVEL.ENCARGADO, title: '📖 Help', usage: '`.help`', desc: 'Muestra los comandos que puedes usar.' },
  {
    level: LEVEL.ENCARGADO,
    title: '🏆 Proff de entrega',
    usage: '`,p nombre del premio cantidad` _(respondiendo a la imagen)_',
    desc: 'Publica la Proff en el canal de entregas con la imagen guardada. Ej: `,p soul king 2`.',
  },
  {
    level: LEVEL.ADMIN,
    title: '🔗 Guía del enlace',
    usage: '`.link` · `.link #canal`',
    desc: 'Elige el canal y publica la guía para crear el enlace de invitación.',
  },
  {
    level: LEVEL.ADMIN,
    title: '📜 Reglas',
    usage: '`.reglas` · `.reglas #canal`',
    desc: 'Elige el canal y publica las reglas de invitaciones.',
  },
  {
    level: LEVEL.ADMIN,
    title: '🛒 Stock',
    usage: '`,stock create`',
    desc: 'Abre el panel para crear y editar el mensaje INVITE REWARDS (añadir, quitar y publicar items).',
  },
  {
    level: LEVEL.ADMIN,
    title: '📦 Canal de entregas',
    usage: '`,entregas #canal`',
    desc: 'Define dónde se envían las Proff de `,p`. Sin esto `,p` no funciona.',
  },
  {
    level: LEVEL.ADMIN,
    title: '🧑‍💼 Encargados',
    usage: '`,encargado @rol` · `,encargado @usuario`',
    desc: 'Agrega o quita (si ya estaba) un rol o usuario que solo podrá usar `,p`. Sin argumentos muestra la lista.',
  },
  {
    level: LEVEL.OWNER,
    title: '🛡️ Administradores',
    usage: '`.ap @rol` · `.ap @usuario`',
    desc: 'Agrega o quita (si ya estaba) un administrador del bot. Solo el owner. Sin argumentos muestra la lista.',
  },
  {
    level: LEVEL.ADMIN,
    title: '⚙️ Config',
    usage: '`.config` · `.config clave #canal` · `.config reset clave`',
    desc: 'Muestra los canales configurados y permite cambiar los que no encontró. Claves: comandos, link, reglas, rewards, reclamar, stock, entregas, pingcanal, invitebot.',
  },
  {
    level: LEVEL.ADMIN,
    title: '🪵 Log',
    usage: '`.log` · `.log clear`',
    desc: 'Muestra los errores que encontró el bot (canales que no existen, botones que fallan) y cómo arreglarlos.',
  },
  {
    level: LEVEL.ADMIN,
    title: '🏓 Ping',
    usage: '`.ping`',
    desc: 'Muestra la velocidad del bot y la configuración del ping de bienvenida.',
  },
  {
    level: LEVEL.ADMIN,
    title: '📣 Ping de bienvenida',
    usage: '`,pingcreate @user mensaje` · `,pingedit mensaje`',
    desc: 'Crea o edita el mensaje que se envía al entrar un miembro. `@user` se cambia por la mención del nuevo miembro.',
  },
  {
    level: LEVEL.ADMIN,
    title: '📍 Canal y tiempo del ping',
    usage: '`,pingcanal #canal` · `,pingtime segundos` · `,pingoff`',
    desc: 'Canal donde se envía, segundos antes de borrarlo (0 = no borrar) y desactivarlo.',
  },
  {
    level: LEVEL.ADMIN,
    title: '📨 Info de invitaciones',
    usage: '`.info [@usuario]`',
    desc: 'Invitaciones totales, válidas, no válidas y lista de invitados con su estado.',
  },
  {
    level: LEVEL.ADMIN,
    title: '🎛️ Panel de invitaciones',
    usage: '`,panel`',
    desc: 'Panel con días anti-fake, ajustar o resetear invitaciones y roles por invitaciones.',
  },
  { level: LEVEL.ADMIN, title: '➕ Agregar invitaciones', usage: '`.addinvites @usuario cantidad`', desc: 'Suma invitaciones extra a un usuario.' },
  { level: LEVEL.ADMIN, title: '➖ Quitar invitaciones', usage: '`.removeinvites @usuario cantidad`', desc: 'Resta invitaciones a un usuario.' },
  { level: LEVEL.ADMIN, title: '♻️ Resetear invitaciones', usage: '`.resetinvites @usuario`', desc: 'Deja en 0 las invitaciones válidas de un usuario.' },
  { level: LEVEL.ADMIN, title: '⏳ Antigüedad anti-fake', usage: '`.setfaketime días`', desc: 'Cambia los días mínimos de antigüedad de cuenta (por defecto 90).' },
  { level: LEVEL.ADMIN, title: '🎁 Rol por invitaciones', usage: '`.addrolereward @rol cantidad`', desc: 'Entrega un rol al llegar a esa cantidad de invitaciones válidas.' },
  { level: LEVEL.ADMIN, title: '🗑️ Quitar rol por invitaciones', usage: '`.removerolereward @rol`', desc: 'Elimina un rol de esa lista.' },
];

function commandListPayload(level, page, userId) {
  const list = DOCS.filter((d) => d.level <= level);
  const totalPages = Math.max(1, Math.ceil(list.length / HELP_PER_PAGE));
  const p = clamp(page, 0, totalPages - 1);
  const body = list
    .slice(p * HELP_PER_PAGE, p * HELP_PER_PAGE + HELP_PER_PAGE)
    .map((c) => `**${c.title}** · _${LEVEL_NAMES[c.level]}_\n> ${c.desc}\n> **Uso:** ${c.usage}`)
    .join('\n\n');

  const container = new ContainerBuilder()
    .setAccentColor(COLORS.main)
    .addTextDisplayComponents(
      text('## 📖 Comandos del bot'),
      text(`-# Prefijos \`.\` y \`,\` · Tu nivel: **${LEVEL_NAMES[level]}**`),
    )
    .addSeparatorComponents(sep())
    .addTextDisplayComponents(text(body));

  if (totalPages > 1) {
    container.addSeparatorComponents(sep()).addActionRowComponents(pager(`help:${userId}`, p, totalPages));
  }
  return v2([container]);
}

/* ---------------------------------------------------------------
 * .info
 * ------------------------------------------------------------- */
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
      text(`-# Anti-fake: cuentas con menos de ${cfg.fakeDays} días no cuentan.`),
    );

  if (totalPages > 1) {
    container.addSeparatorComponents(sep()).addActionRowComponents(pager(`info:${requesterId}:${target.id}`, p, totalPages));
  }
  return v2([container]);
}

/* ---------------------------------------------------------------
 * Utilidades
 * ------------------------------------------------------------- */
function resolveTarget(guild, token) {
  if (!token) return null;
  let m = token.match(/^<@&(\d{17,20})>$/);
  if (m) return { kind: 'role', id: m[1] };
  m = token.match(/^<@!?(\d{17,20})>$/);
  if (m) return { kind: 'user', id: m[1] };
  m = token.match(/^(\d{17,20})$/);
  if (m) return guild.roles.cache.has(m[1]) ? { kind: 'role', id: m[1] } : { kind: 'user', id: m[1] };
  return null;
}
const mentionOf = (t) => (t.kind === 'role' ? `<@&${t.id}>` : `<@${t.id}>`);

async function resolveUser(ctx, raw) {
  const id = parseId(raw);
  return id ? ctx.client.users.fetch(id).catch(() => null) : null;
}

function resolveRole(ctx, raw) {
  const id = parseId(raw);
  return id ? ctx.guild.roles.cache.get(id) || null : null;
}

function onCooldown(userId) {
  const now = Date.now();
  if (now - (cooldowns.get(userId) || 0) < COOLDOWN_MS) return true;
  cooldowns.set(userId, now);
  if (cooldowns.size > 5000) {
    for (const [id, t] of cooldowns) if (now - t > COOLDOWN_MS) cooldowns.delete(id);
  }
  return false;
}

async function staffCommand(ctx, level, title, usage) {
  const target = resolveTarget(ctx.guild, ctx.args[0]);
  if (!ctx.args[0]) {
    const { roles, users } = await staff.list(ctx.guild.id, level);
    const all = [...roles.map((id) => `<@&${id}>`), ...users.map((id) => `<@${id}>`)];
    return ctx.send(
      v2([card(title, `${all.length ? all.join('\n') : '_Nadie todavía._'}\n\n-# Para agregar o quitar: ${usage}`)]),
    );
  }
  if (!target) return ctx.send(errorCard(`**Uso:** ${usage}`));
  const result = await staff.toggle(ctx.guild.id, level, target.kind, target.id);
  return ctx.send(
    okCard(
      result === 'added' ? 'Agregado' : 'Quitado',
      `${mentionOf(target)} ${result === 'added' ? 'ahora está en' : 'ya no está en'} **${title}**.`,
    ),
  );
}

async function setChannelCommand(ctx, key, label, usage, successText) {
  const id = parseId(ctx.args[0]);
  if (!id) {
    const current = await config.channelId(ctx.guild.id, key);
    return ctx.send(v2([card(label, `${current ? `Actual: <#${current}>` : '_Sin configurar._'}\n\n**Uso:** ${usage}`)]));
  }
  const channel = ctx.guild.channels.cache.get(id);
  if (!channel || !channel.isTextBased()) return ctx.send(errorCard('No encuentro ese canal de texto en el servidor.'));
  const perms = channel.permissionsFor(ctx.guild.members.me);
  if (!perms || !perms.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages])) {
    return ctx.send(errorCard(`No tengo permiso para ver o escribir en <#${channel.id}>.`));
  }
  await config.set(ctx.guild.id, key, channel.id);
  return ctx.send(okCard('Configurado', `${successText} <#${channel.id}>.`));
}

/* ---------------------------------------------------------------
 * Comandos
 * ------------------------------------------------------------- */
const HANDLERS = {
  help: {
    level: LEVEL.ENCARGADO,
    run: (ctx) => ctx.send(commandListPayload(ctx.level, 0, ctx.user.id)),
  },

  p: {
    level: LEVEL.ENCARGADO,
    run: (ctx) => proofs.run(ctx),
  },

  link: {
    level: LEVEL.ADMIN,
    run: async (ctx) => {
      const id = parseId(ctx.args[0]);
      const channel = id ? ctx.guild.channels.cache.get(id) : null;
      if (channel && channel.isTextBased()) {
        await posts.postTo(ctx.guild, 'link', channel);
        return ctx.send(okCard('Enviado', `Publiqué la guía del enlace en <#${channel.id}>.`));
      }
      return ctx.send(posts.channelPicker('link', ctx.user.id));
    },
  },

  reglas: {
    level: LEVEL.ADMIN,
    run: async (ctx) => {
      const id = parseId(ctx.args[0]);
      const channel = id ? ctx.guild.channels.cache.get(id) : null;
      if (channel && channel.isTextBased()) {
        const extra = await posts.postTo(ctx.guild, 'reglas', channel);
        return ctx.send(okCard('Enviado', `Publiqué las reglas en <#${channel.id}>.${extra}`));
      }
      return ctx.send(posts.channelPicker('reglas', ctx.user.id));
    },
  },

  stock: {
    level: LEVEL.ADMIN,
    run: async (ctx) => {
      const sub = (ctx.args[0] || 'create').toLowerCase();
      if (sub !== 'create') return ctx.send(errorCard('**Uso:** `,stock create`'));
      return ctx.send(await stock.buildPanel(ctx.guild));
    },
  },

  entregas: {
    level: LEVEL.ADMIN,
    run: (ctx) =>
      setChannelCommand(ctx, 'entregas', '📦 Canal de entregas', '`,entregas #canal`', 'Las proofs de `,p` se enviarán en'),
  },

  encargado: {
    level: LEVEL.ADMIN,
    run: (ctx) => staffCommand(ctx, 'encargado', 'Encargados (solo ,p)', '`,encargado @rol` o `,encargado @usuario`'),
  },

  ap: {
    level: LEVEL.OWNER,
    run: (ctx) => staffCommand(ctx, 'admin', 'Administradores del bot', '`.ap @rol` o `.ap @usuario`'),
  },

  config: {
    level: LEVEL.ADMIN,
    run: async (ctx) => {
      const first = (ctx.args[0] || '').toLowerCase();

      if (!first) {
        const lines = [];
        for (const [key, def] of Object.entries(config.KEYS)) {
          const id = await config.channelId(ctx.guild.id, key);
          if (def.type === 'user') {
            lines.push(`👤 **${key}** — ${id ? `<@${id}>` : '_sin configurar_'}`);
          } else if (!id) {
            lines.push(`➖ **${key}** — _sin configurar_ · ${def.label}`);
          } else if (ctx.guild.channels.cache.has(id)) {
            const own = (await db.loadSettings(ctx.guild.id)).has(key);
            lines.push(`${EMOJI.verify} **${key}** — <#${id}>${key === 'stock' && !own ? ' _(usa el de rewards)_' : ''}`);
          } else {
            lines.push(`${EMOJI.cross} **${key}** — no existe \`${id}\` · ${def.label}`);
          }
        }
        return ctx.send(
          v2([
            card(
              '⚙️ Configuración de canales',
              `${lines.join('\n')}\n\n**Cambiar:** \`.config clave #canal\` (ej. \`.config rewards #invite-rewards\`)\n` +
                '**Volver al valor original:** `.config reset clave`\n' +
                '**Bot de invitaciones:** `.config invitebot ID`',
            ),
          ]),
        );
      }

      if (first === 'reset') {
        const key = config.resolveKey(ctx.args[1]);
        if (!key) return ctx.send(errorCard('Clave no válida. Usa `.config` para ver la lista.'));
        await config.reset(ctx.guild.id, key);
        return ctx.send(okCard('Restablecido', `**${key}** volvió a su valor original.`));
      }

      const key = config.resolveKey(first);
      if (!key) return ctx.send(errorCard('Clave no válida. Usa `.config` para ver la lista.'));
      const id = parseId(ctx.args[1]);
      if (!id) return ctx.send(errorCard(`**Uso:** \`.config ${key} ${config.KEYS[key].type === 'user' ? 'ID' : '#canal'}\``));

      if (config.KEYS[key].type === 'channel') {
        const channel = ctx.guild.channels.cache.get(id);
        if (!channel) return ctx.send(errorCard(`No encuentro un canal con ID \`${id}\` en este servidor.`));
        await config.set(ctx.guild.id, key, channel.id);
        return ctx.send(okCard('Configurado', `**${key}** ahora es <#${channel.id}>.`));
      }
      await config.set(ctx.guild.id, key, id);
      return ctx.send(okCard('Configurado', `**${key}** ahora es <@${id}>.`));
    },
  },

  log: {
    level: LEVEL.ADMIN,
    run: async (ctx) => {
      if ((ctx.args[0] || '').toLowerCase() === 'clear') {
        await db.clearErrors(ctx.guild.id);
        return ctx.send(okCard('Log limpio', 'Borré todos los errores registrados.'));
      }
      const errors = await db.getErrors(ctx.guild.id, 8);
      if (!errors.length) return ctx.send(okCard('Sin errores', 'No hay errores registrados. Todo en orden.'));
      const body = errors
        .map((e) => {
          const def = config.KEYS[e.key];
          const fix = def ? `\n> 🔧 Arréglalo con \`.config ${e.key} ${def.type === 'user' ? 'ID' : '#canal'}\`` : '';
          return `${EMOJI.cross} **${e.key}** — ${e.message}\n> Veces: ${e.count} · <t:${Math.floor(e.lastAt / 1000)}:R>${fix}`;
        })
        .join('\n\n');
      return ctx.send(v2([card('🪵 Errores registrados', `${body}\n\n-# \`.log clear\` para limpiar.`, COLORS.warn)]));
    },
  },

  ping: {
    level: LEVEL.ADMIN,
    run: async (ctx) => {
      const g = ctx.guild.id;
      const on = (await config.get(g, 'ping_on')) === '1';
      const tpl = await config.get(g, 'ping_text');
      const chId = await config.channelId(g, 'pingcanal');
      const secs = Number.parseInt(await config.get(g, 'ping_time'), 10) || 0;
      const latency = Math.max(0, Date.now() - ctx.message.createdTimestamp);
      const body =
        `**Latencia del mensaje:** ${latency} ms\n**WebSocket:** ${Math.round(ctx.client.ws.ping)} ms\n\n` +
        '### 📣 Ping de bienvenida\n' +
        `**Estado:** ${on ? `${EMOJI.verify} activo` : `${EMOJI.cross} desactivado`}\n` +
        `**Canal:** ${chId ? `<#${chId}>` : '_sin configurar_'}\n` +
        `**Se borra a los:** ${secs > 0 ? `${secs} s` : 'no se borra'}\n` +
        `**Mensaje:** ${tpl ? tpl.slice(0, 300) : '_sin crear_'}\n\n` +
        '### 🛠️ Comandos\n' +
        '`,pingcreate @user mensaje` — crea o actualiza el mensaje (`@user` = mención del nuevo miembro)\n' +
        '`,pingedit mensaje` — edita el mensaje\n' +
        '`,pingcanal #canal` — canal donde se envía\n' +
        '`,pingtime segundos` — segundos antes de borrarlo (0 = no borrar)\n' +
        '`,pingoff` — desactivar';
      return ctx.send(v2([card('🏓 Pong!', body)]));
    },
  },

  pingcreate: {
    level: LEVEL.ADMIN,
    run: async (ctx) => {
      if (!ctx.raw) return ctx.send(errorCard('**Uso:** `,pingcreate @user Recompensas por invitación de anime pixel !!!`'));
      if (ctx.raw.length > 1800) return ctx.send(errorCard('El mensaje es demasiado largo (máx. 1800 caracteres).'));
      await config.set(ctx.guild.id, 'ping_text', ctx.raw);
      await config.set(ctx.guild.id, 'ping_on', '1');
      const chId = await config.channelId(ctx.guild.id, 'pingcanal');
      return ctx.send(
        okCard(
          'Ping creado con éxito',
          `${ctx.raw}\n\n${chId ? '' : '⚠️ Falta el canal: usa `,pingcanal #canal`.'}`.trim(),
        ),
      );
    },
  },

  pingedit: {
    level: LEVEL.ADMIN,
    run: async (ctx) => {
      if (!(await config.get(ctx.guild.id, 'ping_text'))) {
        return ctx.send(errorCard('Todavía no hay ping. Créalo con `,pingcreate @user mensaje`.'));
      }
      if (!ctx.raw) return ctx.send(errorCard('**Uso:** `,pingedit nuevo mensaje`'));
      if (ctx.raw.length > 1800) return ctx.send(errorCard('El mensaje es demasiado largo (máx. 1800 caracteres).'));
      await config.set(ctx.guild.id, 'ping_text', ctx.raw);
      return ctx.send(okCard('Ping actualizado con éxito', ctx.raw));
    },
  },

  pingcanal: {
    level: LEVEL.ADMIN,
    run: (ctx) =>
      setChannelCommand(ctx, 'pingcanal', '📣 Canal del ping', '`,pingcanal #canal`', 'Ping configurado en el canal'),
  },

  pingtime: {
    level: LEVEL.ADMIN,
    run: async (ctx) => {
      const secs = Number.parseInt(ctx.args[0], 10);
      if (!Number.isInteger(secs) || secs < 0 || secs > 3600) {
        return ctx.send(errorCard('**Uso:** `,pingtime segundos` (0 a 3600; 0 = no borrar). Ej: `,pingtime 7`'));
      }
      await config.set(ctx.guild.id, 'ping_time', String(secs));
      return ctx.send(okCard('Tiempo configurado', secs ? `El ping se borrará a los **${secs} segundos**.` : 'El ping **no se borrará**.'));
    },
  },

  pingoff: {
    level: LEVEL.ADMIN,
    run: async (ctx) => {
      await config.set(ctx.guild.id, 'ping_on', '0');
      return ctx.send(okCard('Ping desactivado', 'Ya no se enviará ping a los nuevos miembros. Actívalo de nuevo con `,pingcreate`.'));
    },
  },

  info: {
    level: LEVEL.ADMIN,
    run: async (ctx) => {
      const target = (await resolveUser(ctx, ctx.args[0])) || ctx.user;
      await ctx.send(await infoPayload(ctx.guild, target, 0, ctx.user.id));
    },
  },

  panel: {
    level: LEVEL.ADMIN,
    run: async (ctx) => ctx.send(await panel.buildPanel(ctx.guild)),
  },

  addinvites: {
    level: LEVEL.ADMIN,
    run: async (ctx) => {
      const user = await resolveUser(ctx, ctx.args[0]);
      const amount = Number.parseInt(ctx.args[1], 10);
      if (!user || !Number.isInteger(amount) || amount < 1 || amount > 100000) {
        return ctx.send(errorCard('**Uso:** `.addinvites @usuario cantidad`'));
      }
      await db.addBonus(ctx.guild.id, user.id, amount);
      require('./tracker').queueSync(ctx.guild, user.id);
      const stats = await db.getStats(ctx.guild.id, user.id);
      return ctx.send(okCard('Invitaciones agregadas', `<@${user.id}> recibió **+${amount}**. Válidas ahora: **${stats.validTotal}**.`));
    },
  },

  removeinvites: {
    level: LEVEL.ADMIN,
    run: async (ctx) => {
      const user = await resolveUser(ctx, ctx.args[0]);
      const amount = Number.parseInt(ctx.args[1], 10);
      if (!user || !Number.isInteger(amount) || amount < 1 || amount > 100000) {
        return ctx.send(errorCard('**Uso:** `.removeinvites @usuario cantidad`'));
      }
      await db.addBonus(ctx.guild.id, user.id, -amount);
      require('./tracker').queueSync(ctx.guild, user.id);
      const stats = await db.getStats(ctx.guild.id, user.id);
      return ctx.send(okCard('Invitaciones quitadas', `<@${user.id}> perdió **${amount}**. Válidas ahora: **${stats.validTotal}**.`));
    },
  },

  resetinvites: {
    level: LEVEL.ADMIN,
    run: async (ctx) => {
      const user = await resolveUser(ctx, ctx.args[0]);
      if (!user) return ctx.send(errorCard('**Uso:** `.resetinvites @usuario`'));
      await db.resetUser(ctx.guild.id, user.id);
      require('./tracker').queueSync(ctx.guild, user.id);
      return ctx.send(okCard('Invitaciones reseteadas', `Las invitaciones válidas de <@${user.id}> quedaron en **0**.`));
    },
  },

  setfaketime: {
    level: LEVEL.ADMIN,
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
    level: LEVEL.ADMIN,
    run: async (ctx) => {
      const tracker = require('./tracker');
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
    level: LEVEL.ADMIN,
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
const ALIASES = { admin: 'help', ayuda: 'help' };

async function execute(cmd, ctx) {
  try {
    await cmd.run(ctx);
  } catch (err) {
    console.error(`[cmd ${cmd.name}]`, err);
    await config.logError(ctx.guild.id, `cmd:${cmd.name}`, String(err.message || err).slice(0, 300));
    await ctx.send(errorCard('Ocurrió un error ejecutando el comando. Revisa `.log`.')).catch(() => {});
  }
}

/* ---------------------------------------------------------------
 * Mensajes con prefijo. Quien no tiene permiso es ignorado en silencio.
 * ------------------------------------------------------------- */
async function handleMessage(message) {
  if (!message.guild || message.author.bot) return;
  const prefix = PREFIXES.find((p) => message.content.startsWith(p));
  if (!prefix) return;

  const body = message.content.slice(prefix.length).trim();
  if (!body) return;
  const first = body.split(/\s+/)[0].toLowerCase();
  const cmd = HANDLERS[ALIASES[first] || first];
  if (!cmd) return;

  const level = await staff.levelOf(message.guild.id, message.author.id, memberRoleIds(message.member));
  if (level < cmd.level) return; // sin permiso: no responde nada
  if (onCooldown(message.author.id)) return;

  const raw = body.slice(first.length).trim();
  await execute(cmd, {
    client: message.client,
    guild: message.guild,
    user: message.author,
    message,
    level,
    raw,
    args: raw ? raw.split(/\s+/) : [],
    send: (payload) => message.reply(payload),
  });
}

/* ---------------------------------------------------------------
 * Botones, menús y modales
 * ------------------------------------------------------------- */
async function silent(interaction) {
  try {
    await interaction.deferUpdate();
  } catch {
    /* sin respuesta visible */
  }
}

const REQUIRED = {
  help: LEVEL.ENCARGADO,
  info: LEVEL.ADMIN,
  panel: LEVEL.ADMIN,
  stock: LEVEL.ADMIN,
  post: LEVEL.ADMIN,
};

async function handleInteraction(interaction) {
  if (!interaction.inGuild() || !interaction.guild) return;
  const id = interaction.customId || '';

  // Botón público: "Cómo ver tus invitaciones" (también los botones viejos de las reglas)
  if (interaction.isButton() && (id === 'howto:invites' || id === 'rules:info' || id === 'rules:link')) {
    await interaction.reply({
      content: await config.howtoText(interaction.guild),
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
    return;
  }

  const prefix = id.split(':')[0];
  const needed = REQUIRED[prefix];
  if (!needed) return;

  const level = await staff.levelForInteraction(interaction);
  if (level < needed) return silent(interaction);

  if (prefix === 'panel') return panel.handle(interaction);
  if (prefix === 'stock') return stock.handle(interaction);

  const parts = id.split(':');

  if (prefix === 'post') {
    if (interaction.user.id !== parts[2]) return silent(interaction);
    return posts.handleSelect(interaction);
  }

  if (prefix === 'help') {
    if (interaction.user.id !== parts[1]) return silent(interaction);
    return interaction.update(commandListPayload(level, Number(parts[2]), parts[1]));
  }

  if (prefix === 'info') {
    const [, requesterId, targetId, page] = parts;
    if (interaction.user.id !== requesterId) return silent(interaction);
    await interaction.deferUpdate();
    const target = await interaction.client.users.fetch(targetId).catch(() => null);
    if (!target) return null;
    return interaction.editReply(await infoPayload(interaction.guild, target, Number(page), requesterId));
  }
  return null;
}

/** Elimina los comandos "/" viejos: ahora todo funciona con prefijo y solo para el staff. */
async function clearSlash(client) {
  const rest = new REST({ version: '10' }).setToken(process.env.TOKEN);
  const appId = process.env.CLIENT_ID || client.user.id;
  const route = process.env.GUILD_ID
    ? Routes.applicationGuildCommands(appId, process.env.GUILD_ID)
    : Routes.applicationCommands(appId);
  await rest.put(route, { body: [] });
  console.log('[slash] Comandos / eliminados (el bot usa solo prefijo).');
}

module.exports = { handleMessage, handleInteraction, clearSlash, commandListPayload, infoPayload };
