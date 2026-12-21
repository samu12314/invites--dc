const { createClient } = require('@libsql/client');

/**
 * Lista de usuarios y roles con permiso para usar el bot (`,permiso`).
 * Se guarda en Turso para que sobreviva a los reinicios de Render.
 * Si no hay variables de Turso, funciona en memoria (se pierde al reiniciar).
 */

let client = null;
let persistent = false;
const cache = new Map(); // guildId -> { role: Set, user: Set }

async function init() {
  const url = process.env.TURSO_DATABASE_URL;
  if (!url) {
    console.warn('[store] Sin TURSO_DATABASE_URL: los permisos solo duran hasta el próximo reinicio.');
    return;
  }
  try {
    client = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });
    await client.execute(`CREATE TABLE IF NOT EXISTS allowed (
      guild_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      target_id TEXT NOT NULL,
      PRIMARY KEY (guild_id, kind, target_id)
    )`);
    persistent = true;
    console.log('[store] Permisos guardados en Turso.');
  } catch (err) {
    console.error('[store] No pude conectar con Turso, uso memoria:', err.message);
    client = null;
  }
}

const ready = init();

async function load(guildId) {
  await ready;
  if (cache.has(guildId)) return cache.get(guildId);
  const data = { role: new Set(), user: new Set() };
  if (client) {
    try {
      const rs = await client.execute({ sql: 'SELECT kind, target_id FROM allowed WHERE guild_id = ?', args: [guildId] });
      for (const row of rs.rows) data[String(row.kind)]?.add(String(row.target_id));
    } catch (err) {
      console.error('[store] No pude leer los permisos:', err.message);
    }
  }
  cache.set(guildId, data);
  return data;
}

/** kind: 'role' | 'user'. Devuelve false si ya estaba. */
async function add(guildId, kind, targetId) {
  const data = await load(guildId);
  if (data[kind].has(targetId)) return false;
  data[kind].add(targetId);
  if (client) {
    await client
      .execute({ sql: 'INSERT OR IGNORE INTO allowed (guild_id, kind, target_id) VALUES (?, ?, ?)', args: [guildId, kind, targetId] })
      .catch((err) => console.error('[store] No pude guardar el permiso:', err.message));
  }
  return true;
}

/** Devuelve false si no estaba. */
async function remove(guildId, kind, targetId) {
  const data = await load(guildId);
  if (!data[kind].delete(targetId)) return false;
  if (client) {
    await client
      .execute({ sql: 'DELETE FROM allowed WHERE guild_id = ? AND kind = ? AND target_id = ?', args: [guildId, kind, targetId] })
      .catch((err) => console.error('[store] No pude quitar el permiso:', err.message));
  }
  return true;
}

async function list(guildId) {
  const data = await load(guildId);
  return { roles: [...data.role], users: [...data.user] };
}

async function isAllowed(guildId, userId, roleIds = []) {
  const data = await load(guildId);
  return data.user.has(userId) || roleIds.some((id) => data.role.has(id));
}

const isPersistent = () => persistent;

module.exports = { add, remove, list, isAllowed, isPersistent };
