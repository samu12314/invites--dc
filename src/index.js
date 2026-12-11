require('dotenv').config();

const http = require('node:http');
const { Client, GatewayIntentBits, Partials, Options, Events, ActivityType, Status } = require('discord.js');
const db = require('./db');
const tracker = require('./tracker');
const commands = require('./commands');
const config = require('./config');
const welcome = require('./welcome');

const PORT = Number(process.env.PORT) || 3000;
const SELF_URL = (process.env.RENDER_EXTERNAL_URL || process.env.SELF_URL || '').replace(/\/$/, '');

/* ---------------------------------------------------------------
 * Cliente con caché limitada (bajo consumo de RAM en Render)
 * ------------------------------------------------------------- */
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildInvites,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
  partials: [Partials.GuildMember, Partials.User],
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
    GuildMemberManager: { maxSize: 300, keepOverLimit: (m) => m.id === m.client.user.id },
    UserManager: { maxSize: 300, keepOverLimit: (u) => u.id === u.client.user.id },
  }),
});

/* ---------------------------------------------------------------
 * Servidor HTTP: lo visita UptimeRobot para que Render no lo duerma
 * Responde 200 a GET y HEAD en cualquier ruta.
 * ------------------------------------------------------------- */
let lastPing = null;

const server = http.createServer((req, res) => {
  lastPing = new Date().toISOString();
  const online = client.ws.status === Status.Ready;
  const body = JSON.stringify({
    status: online ? 'online' : 'connecting',
    bot: client.user ? client.user.tag : null,
    uptimeSeconds: Math.floor(process.uptime()),
    wsPing: client.ws.ping,
    memoryMB: Math.round(process.memoryUsage().rss / 1024 / 1024),
  });
  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(req.method === 'HEAD' ? undefined : body);
});

server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;
server.listen(PORT, '0.0.0.0', () => console.log(`[http] Escuchando en el puerto ${PORT}`));

/* Auto-ping de respaldo cada 10 min (por si UptimeRobot falla). */
if (SELF_URL) {
  setInterval(() => {
    fetch(`${SELF_URL}/health`, { signal: AbortSignal.timeout(15_000) })
      .then((r) => console.log(`[keep-alive] auto-ping ${r.status}`))
      .catch((err) => console.warn('[keep-alive] auto-ping falló:', err.message));
  }, 10 * 60 * 1000);
  console.log(`[keep-alive] Auto-ping activo hacia ${SELF_URL}/health`);
}

/* ---------------------------------------------------------------
 * Eventos (todos protegidos para que un error nunca tumbe el bot)
 * ------------------------------------------------------------- */
const safe = (name, fn) => async (...args) => {
  try {
    await fn(...args);
  } catch (err) {
    console.error(`[${name}]`, err);
  }
};

client.once(
  Events.ClientReady,
  safe('ready', async (c) => {
    console.log(`[bot] Conectado como ${c.user.tag} en ${c.guilds.cache.size} servidor(es).`);
    c.user.setActivity('las invitaciones', { type: ActivityType.Watching });
    await commands.clearSlash(c).catch((err) => console.error('[slash]', err.message));
    for (const guild of c.guilds.cache.values()) await tracker.initGuild(guild);
    console.log('[bot] Listo.');
  }),
);

client.on(Events.GuildCreate, safe('guildCreate', (guild) => tracker.initGuild(guild)));
client.on(Events.GuildMemberAdd, safe('memberAdd', (member) => tracker.handleJoin(member)));
client.on(Events.GuildMemberAdd, safe('welcomePing', (member) => welcome.onJoin(member)));
client.on(Events.GuildMemberRemove, safe('memberRemove', (member) => tracker.handleLeave(member)));
client.on(Events.InviteCreate, safe('inviteCreate', (invite) => tracker.onInviteCreate(invite)));
client.on(Events.InviteDelete, safe('inviteDelete', (invite) => tracker.onInviteDelete(invite)));
client.on(Events.MessageCreate, safe('message', (message) => commands.handleMessage(message)));

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    await commands.handleInteraction(interaction);
  } catch (err) {
    console.error('[interaction]', err);
    if (interaction.guildId) {
      const area = String(interaction.customId || 'interaction').split(':')[0];
      config.logError(interaction.guildId, `boton:${area}`, String(err.message || err).slice(0, 300));
    }
    try {
      const payload = { content: 'Ocurrió un error. Inténtalo de nuevo.', flags: 64 };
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
 * Watchdog: si el bot queda desconectado 15 min seguidos,
 * cerramos el proceso y Render lo reinicia automáticamente.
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

async function start(attempt = 1) {
  if (!process.env.TOKEN) {
    console.error('[start] Falta la variable TOKEN.');
    return;
  }
  try {
    await db.init();
  } catch (err) {
    const wait = Math.min(120_000, 10_000 * attempt);
    console.error(`[db] No se pudo conectar a Turso: ${err.message}. Reintento en ${wait / 1000}s.`);
    setTimeout(() => start(attempt + 1), wait);
    return;
  }
  await login();
}

/* ---------------------------------------------------------------
 * Errores globales y apagado limpio
 * ------------------------------------------------------------- */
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

start();
