require('dotenv').config();

const http = require('node:http');
const { Client, GatewayIntentBits, Options, Events, ActivityType, Status, MessageFlags } = require('discord.js');
const { OWNER_ID, COLORS, card, v2, isAdmin, memberRoleIds, formatUptime } = require('./ui');
const panel = require('./panel');
const roulette = require('./roulette');
const typing = require('./typing');
const store = require('./store');

const PORT = Number(process.env.PORT) || 3000;
const SELF_URL = (process.env.RENDER_EXTERNAL_URL || process.env.SELF_URL || '').replace(/\/$/, '');
const PREFIXES = ['.', ','];

/* ---------------------------------------------------------------
 * Cliente con caché mínima (bajo consumo de RAM en Render)
 * ------------------------------------------------------------- */
const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
  makeCache: Options.cacheWithLimits({
    ...Options.DefaultMakeCacheSettings,
    MessageManager: 0,
    PresenceManager: 0,
    ReactionManager: 0,
    ReactionUserManager: 0,
    GuildEmojiManager: 0,
    GuildStickerManager: 0,
    GuildScheduledEventManager: 0,
    StageInstanceManager: 0,
    VoiceStateManager: 0,
    GuildInviteManager: 0,
    GuildMemberManager: { maxSize: 100, keepOverLimit: (m) => m.id === m.client.user.id },
    UserManager: { maxSize: 100, keepOverLimit: (u) => u.id === u.client.user.id },
  }),
});

/* ---------------------------------------------------------------
 * Servidor HTTP: lo visita UptimeRobot para que Render no lo duerma
 * ------------------------------------------------------------- */
const server = http.createServer((req, res) => {
  const online = client.ws.status === Status.Ready;
  const body = JSON.stringify({
    status: online ? 'online' : 'connecting',
    bot: client.user ? client.user.tag : null,
    uptimeSeconds: Math.floor(process.uptime()),
    wsPing: client.ws.ping,
    memoryMB: Math.round(process.memoryUsage().rss / 1024 / 1024),
  });
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(req.method === 'HEAD' ? undefined : body);
});
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;
server.listen(PORT, '0.0.0.0', () => console.log(`[http] Escuchando en el puerto ${PORT}`));

if (SELF_URL) {
  setInterval(() => {
    fetch(`${SELF_URL}/health`, { signal: AbortSignal.timeout(15_000) })
      .then((r) => console.log(`[keep-alive] auto-ping ${r.status}`))
      .catch((err) => console.warn('[keep-alive] auto-ping falló:', err.message));
  }, 10 * 60 * 1000);
  console.log(`[keep-alive] Auto-ping activo hacia ${SELF_URL}/health`);
}

/* ---------------------------------------------------------------
 * Eventos
 * ------------------------------------------------------------- */
client.once(Events.ClientReady, (c) => {
  console.log(`[bot] Conectado como ${c.user.tag} en ${c.guilds.cache.size} servidor(es).`);
  c.user.setActivity('minijuegos 🎮', { type: ActivityType.Playing });
});

/* ---------------------------------------------------------------
 * Permisos: owner, administradores de Discord y quienes tengan `,permiso`.
 * Cualquier otra persona es ignorada en silencio.
 * ------------------------------------------------------------- */
async function canUse(guildId, userId, perms, roleIds) {
  if (isAdmin(perms, userId)) return true;
  return store.isAllowed(guildId, userId, roleIds);
}

function parseTarget(guild, token) {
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

/** ,permiso — solo el owner. */
async function permissionCommand(message, args) {
  const guild = message.guild;
  const first = (args[0] || '').toLowerCase();

  if (!first) {
    const { roles, users } = await store.list(guild.id);
    const all = [...roles.map((id) => `<@&${id}>`), ...users.map((id) => `<@${id}>`)];
    const warning = store.isPersistent() ? '' : '\n⚠️ Sin Turso configurado: esta lista se borra al reiniciar el bot.';
    return message.reply(
      v2([
        card(
          '🔑 Permisos del bot',
          `${all.length ? all.join('\n') : '_Nadie tiene permiso extra todavía._'}\n\n` +
            '**Dar permiso:** `,permiso @usuario` o `,permiso @rol`\n' +
            '**Quitar permiso:** `,permiso quitar @usuario` o `,permiso quitar @rol`\n' +
            `-# Los administradores del servidor y el owner siempre pueden usar el bot.${warning}`,
        ),
      ]),
    );
  }

  const removing = ['quitar', 'remove', 'eliminar', 'del'].includes(first);
  const target = parseTarget(guild, removing ? args[1] : args[0]);
  if (!target) {
    return message.reply(v2([card('⚠️ Uso', '`,permiso @usuario` · `,permiso @rol` · `,permiso quitar @usuario`', COLORS.red)]));
  }

  if (removing) {
    const removed = await store.remove(guild.id, target.kind, target.id);
    return message.reply(
      v2([
        removed
          ? card('✅ Permiso quitado', `${mentionOf(target)} ya no puede usar el bot.`, COLORS.green)
          : card('⚠️ Sin cambios', `${mentionOf(target)} no tenía permiso.`, COLORS.red),
      ]),
    );
  }

  const added = await store.add(guild.id, target.kind, target.id);
  const warning = store.isPersistent() ? '' : '\n⚠️ Sin Turso configurado: se perderá al reiniciar el bot.';
  return message.reply(
    v2([
      added
        ? card('✅ Permiso dado', `${mentionOf(target)} ahora puede usar \`,panel\` y \`,ping\`.${warning}`, COLORS.green)
        : card('⚠️ Sin cambios', `${mentionOf(target)} ya tenía permiso.`, COLORS.red),
    ]),
  );
}

/** ,ping — velocidad y estado del bot. */
async function pingCommand(message) {
  const sent = await message.reply(v2([card('🏓 Midiendo...', 'Un momento...', COLORS.grey)]));
  const roundTrip = Math.max(0, sent.createdTimestamp - message.createdTimestamp);
  const ws = Math.round(client.ws.ping);
  const quality = (ms) => (ms < 150 ? '🟢 Excelente' : ms < 400 ? '🟡 Normal' : '🔴 Lento');
  const online = client.ws.status === Status.Ready;
  const mem = Math.round(process.memoryUsage().rss / 1024 / 1024);
  const active = roulette.activeInGuild(message.guild.id).length + typing.activeInGuild(message.guild.id).length;

  const body =
    `**Estado:** ${online ? '🟢 En línea' : '🟡 Conectando...'}\n` +
    `**WebSocket:** ${ws} ms · ${quality(ws)}\n` +
    `**Respuesta del mensaje:** ${roundTrip} ms · ${quality(roundTrip)}\n` +
    `**Tiempo encendido:** ${formatUptime(process.uptime())}\n` +
    `**Memoria RAM:** ${mem} MB\n` +
    `**Servidores:** ${client.guilds.cache.size}\n` +
    `**Partidas activas aquí:** ${active}\n` +
    `**Keep-alive:** ${SELF_URL ? '🟢 auto-ping activo' : '⚪ solo UptimeRobot'}\n` +
    `-# Node ${process.version}`;

  await sent.edit({ components: v2([card('🏓 Pong!', body, online ? COLORS.green : COLORS.gold)]).components, flags: MessageFlags.IsComponentsV2 });
}

const COMMANDS = new Set(['panel', 'ping', 'permiso', 'permisos']);

client.on(Events.MessageCreate, async (message) => {
  try {
    if (!message.guild || message.author.bot) return;

    // Escribe rápido: revisa cada mensaje del canal donde hay una partida (comparación exacta).
    typing.handleMessage(message);

    const prefix = PREFIXES.find((p) => message.content.startsWith(p));
    if (!prefix) return;
    const words = message.content.slice(prefix.length).trim().split(/\s+/);
    const command = (words.shift() || '').toLowerCase();
    if (!COMMANDS.has(command)) return;

    // Dar permisos: solo el owner
    if (command === 'permiso' || command === 'permisos') {
      if (message.author.id !== OWNER_ID) return;
      await permissionCommand(message, words);
      return;
    }

    const allowed = await canUse(message.guild.id, message.author.id, message.member?.permissions, memberRoleIds(message.member));
    if (!allowed) return;

    if (command === 'panel') await message.reply(panel.mainView(message.guild));
    if (command === 'ping') await pingCommand(message);
  } catch (err) {
    console.error('[message]', err);
  }
});

async function silent(interaction) {
  try {
    await interaction.deferUpdate();
  } catch {
    /* sin respuesta visible */
  }
}

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    if (!interaction.inGuild() || !interaction.guild) return;
    const id = interaction.customId || '';

    // Botones públicos de la ruleta (unirse / salir)
    if (id.startsWith('rr:') && interaction.isButton()) {
      await roulette.handleButton(interaction);
      return;
    }

    // Panel: solo administradores
    if (id.startsWith('gp:')) {
      const allowed = await canUse(interaction.guildId, interaction.user.id, interaction.memberPermissions, memberRoleIds(interaction.member));
      if (!allowed) {
        await silent(interaction);
        return;
      }
      await panel.handle(interaction);
    }
  } catch (err) {
    console.error('[interaction]', err);
    try {
      const payload = { content: 'Ocurrió un error. Inténtalo de nuevo.', flags: MessageFlags.Ephemeral };
      if (interaction.deferred || interaction.replied) await interaction.followUp(payload);
      else if (interaction.isRepliable()) await interaction.reply(payload);
    } catch {
      /* la interacción ya expiró */
    }
  }
});

client.on(Events.Error, (err) => console.error('[discord error]', err.message));
client.on(Events.Warn, (msg) => console.warn('[discord warn]', msg));
client.on(Events.ShardDisconnect, (e, id) => console.warn(`[shard ${id}] Desconectado (${e.code}). Reconectando...`));
client.on(Events.ShardReconnecting, (id) => console.log(`[shard ${id}] Reconectando...`));
client.on(Events.ShardResume, (id) => console.log(`[shard ${id}] Sesión reanudada.`));

/* ---------------------------------------------------------------
 * Watchdog: sin conexión 15 min seguidos -> Render reinicia el proceso
 * ------------------------------------------------------------- */
let notReadyChecks = 0;
let loginStarted = false;
setInterval(() => {
  if (!loginStarted) return;
  if (client.ws.status === Status.Ready) {
    notReadyChecks = 0;
    return;
  }
  notReadyChecks += 1;
  console.warn(`[watchdog] Bot sin conexión (${notReadyChecks}/3).`);
  if (notReadyChecks >= 3) {
    console.error('[watchdog] Sin conexión 15 min. Reiniciando proceso...');
    process.exit(1);
  }
}, 5 * 60 * 1000);

/* ---------------------------------------------------------------
 * Arranque con reintentos
 * ------------------------------------------------------------- */
async function login(attempt = 1) {
  try {
    loginStarted = true;
    await client.login(process.env.TOKEN);
  } catch (err) {
    const wait = Math.min(300_000, 15_000 * attempt);
    console.error(`[login] Falló (intento ${attempt}): ${err.message}. Reintento en ${wait / 1000}s.`);
    setTimeout(() => login(attempt + 1), wait);
  }
}

if (!process.env.TOKEN) console.error('[start] Falta la variable TOKEN.');
else login();

process.on('unhandledRejection', (reason) => console.error('[unhandledRejection]', reason));
process.on('uncaughtException', (err) => console.error('[uncaughtException]', err));

function shutdown(signal) {
  console.log(`[bot] ${signal} recibido. Cerrando...`);
  server.close();
  client.destroy().finally(() => process.exit(0));
  setTimeout(() => process.exit(0), 5_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
