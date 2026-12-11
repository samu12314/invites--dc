const { createClient } = require('@libsql/client');

const DEFAULT_FAKE_DAYS = 90;

if (!process.env.TURSO_DATABASE_URL) {
  console.warn('[db] TURSO_DATABASE_URL no definida: usando archivo local (se borra en cada reinicio de Render).');
}

const client = createClient({
  url: process.env.TURSO_DATABASE_URL || 'file:local.db',
  authToken: process.env.TURSO_AUTH_TOKEN,
});

const configCache = new Map();
const rewardsCache = new Map();

async function init() {
  await client.batch(
    [
      `CREATE TABLE IF NOT EXISTS guild_config (
        guild_id TEXT PRIMARY KEY,
        fake_days INTEGER NOT NULL DEFAULT ${DEFAULT_FAKE_DAYS},
        seeded INTEGER NOT NULL DEFAULT 0
      )`,
      `CREATE TABLE IF NOT EXISTS invites_cache (
        guild_id TEXT NOT NULL,
        code TEXT NOT NULL,
        inviter_id TEXT,
        uses INTEGER NOT NULL DEFAULT 0,
        max_uses INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (guild_id, code)
      )`,
      `CREATE TABLE IF NOT EXISTS invited_users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        user_tag TEXT,
        inviter_id TEXT,
        code TEXT,
        status TEXT NOT NULL,
        reason TEXT,
        counted INTEGER NOT NULL DEFAULT 1,
        joined_at INTEGER NOT NULL,
        left_at INTEGER
      )`,
      'CREATE INDEX IF NOT EXISTS idx_invited_inviter ON invited_users (guild_id, inviter_id)',
      'CREATE INDEX IF NOT EXISTS idx_invited_user ON invited_users (guild_id, user_id)',
      `CREATE TABLE IF NOT EXISTS user_stats (
        guild_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        bonus INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (guild_id, user_id)
      )`,
      `CREATE TABLE IF NOT EXISTS role_rewards (
        guild_id TEXT NOT NULL,
        role_id TEXT NOT NULL,
        invites INTEGER NOT NULL,
        PRIMARY KEY (guild_id, role_id)
      )`,
      'CREATE INDEX IF NOT EXISTS idx_rewards ON role_rewards (guild_id, invites)',
      `CREATE TABLE IF NOT EXISTS settings (
        guild_id TEXT NOT NULL,
        setting_key TEXT NOT NULL,
        setting_value TEXT NOT NULL,
        PRIMARY KEY (guild_id, setting_key)
      )`,
      `CREATE TABLE IF NOT EXISTS staff (
        guild_id TEXT NOT NULL,
        level TEXT NOT NULL,
        kind TEXT NOT NULL,
        target_id TEXT NOT NULL,
        PRIMARY KEY (guild_id, level, kind, target_id)
      )`,
      `CREATE TABLE IF NOT EXISTS error_log (
        guild_id TEXT NOT NULL,
        err_key TEXT NOT NULL,
        message TEXT NOT NULL,
        count INTEGER NOT NULL DEFAULT 1,
        last_at INTEGER NOT NULL,
        PRIMARY KEY (guild_id, err_key)
      )`,
      `CREATE TABLE IF NOT EXISTS proofs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id TEXT NOT NULL,
        number INTEGER NOT NULL,
        recipient_id TEXT NOT NULL,
        prize TEXT NOT NULL,
        quantity INTEGER NOT NULL,
        staff_id TEXT NOT NULL,
        channel_id TEXT,
        message_id TEXT,
        created_at INTEGER NOT NULL
      )`,
      'CREATE INDEX IF NOT EXISTS idx_proofs_guild ON proofs (guild_id, number)',
      `CREATE TABLE IF NOT EXISTS stock_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id TEXT NOT NULL,
        emoji TEXT,
        name TEXT NOT NULL,
        invites INTEGER NOT NULL
      )`,
      'CREATE INDEX IF NOT EXISTS idx_stock_guild ON stock_items (guild_id, id)',
    ],
    'write',
  );
  console.log('[db] Tablas listas.');
}

/* ---------- Configuración ---------- */

async function getConfig(guildId) {
  if (configCache.has(guildId)) return configCache.get(guildId);
  const rs = await client.execute({
    sql: 'SELECT fake_days, seeded FROM guild_config WHERE guild_id = ?',
    args: [guildId],
  });
  let cfg;
  if (rs.rows.length) {
    cfg = { fakeDays: Number(rs.rows[0].fake_days), seeded: Number(rs.rows[0].seeded) === 1 };
  } else {
    await client.execute({ sql: 'INSERT OR IGNORE INTO guild_config (guild_id) VALUES (?)', args: [guildId] });
    cfg = { fakeDays: DEFAULT_FAKE_DAYS, seeded: false };
  }
  configCache.set(guildId, cfg);
  return cfg;
}

async function setFakeDays(guildId, days) {
  await client.execute({
    sql: `INSERT INTO guild_config (guild_id, fake_days) VALUES (?, ?)
          ON CONFLICT(guild_id) DO UPDATE SET fake_days = excluded.fake_days`,
    args: [guildId, days],
  });
  configCache.delete(guildId);
}

async function markSeeded(guildId) {
  await client.execute({
    sql: `INSERT INTO guild_config (guild_id, seeded) VALUES (?, 1)
          ON CONFLICT(guild_id) DO UPDATE SET seeded = 1`,
    args: [guildId],
  });
  configCache.delete(guildId);
}

/* ---------- Caché de invitaciones ---------- */

async function saveInvites(guildId, map) {
  const stmts = [{ sql: 'DELETE FROM invites_cache WHERE guild_id = ?', args: [guildId] }];
  for (const [code, inv] of map) {
    stmts.push({
      sql: 'INSERT INTO invites_cache (guild_id, code, inviter_id, uses, max_uses) VALUES (?, ?, ?, ?, ?)',
      args: [guildId, code, inv.inviterId, inv.uses, inv.maxUses],
    });
  }
  await client.batch(stmts, 'write');
}

async function loadInvites(guildId) {
  const rs = await client.execute({
    sql: 'SELECT code, inviter_id, uses, max_uses FROM invites_cache WHERE guild_id = ?',
    args: [guildId],
  });
  const map = new Map();
  for (const r of rs.rows) {
    map.set(String(r.code), {
      inviterId: r.inviter_id ? String(r.inviter_id) : null,
      uses: Number(r.uses),
      maxUses: Number(r.max_uses),
    });
  }
  return map;
}

async function upsertInvite(guildId, code, inv) {
  await client.execute({
    sql: `INSERT INTO invites_cache (guild_id, code, inviter_id, uses, max_uses) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(guild_id, code) DO UPDATE SET
            inviter_id = excluded.inviter_id, uses = excluded.uses, max_uses = excluded.max_uses`,
    args: [guildId, code, inv.inviterId, inv.uses, inv.maxUses],
  });
}

async function deleteInvite(guildId, code) {
  await client.execute({ sql: 'DELETE FROM invites_cache WHERE guild_id = ? AND code = ?', args: [guildId, code] });
}

/* ---------- Entradas / salidas ---------- */

async function hasJoinedBefore(guildId, userId) {
  const rs = await client.execute({
    sql: 'SELECT 1 FROM invited_users WHERE guild_id = ? AND user_id = ? LIMIT 1',
    args: [guildId, userId],
  });
  return rs.rows.length > 0;
}

async function insertJoin(j) {
  await client.execute({
    sql: `INSERT INTO invited_users (guild_id, user_id, user_tag, inviter_id, code, status, reason, counted, joined_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    args: [j.guildId, j.userId, j.userTag, j.inviterId, j.code, j.status, j.reason, Date.now()],
  });
}

async function seedMembers(guildId, members) {
  const now = Date.now();
  for (let i = 0; i < members.length; i += 200) {
    const chunk = members.slice(i, i + 200).map((m) => ({
      sql: `INSERT INTO invited_users (guild_id, user_id, user_tag, inviter_id, code, status, reason, counted, joined_at)
            SELECT ?, ?, ?, NULL, NULL, 'existing', 'Miembro previo al bot', 0, ?
            WHERE NOT EXISTS (SELECT 1 FROM invited_users WHERE guild_id = ? AND user_id = ?)`,
      args: [guildId, m.id, m.tag, now, guildId, m.id],
    }));
    await client.batch(chunk, 'write');
  }
}

async function markLeft(guildId, userId) {
  const rs = await client.execute({
    sql: `SELECT id, inviter_id, status FROM invited_users
          WHERE guild_id = ? AND user_id = ? AND left_at IS NULL
          ORDER BY id DESC LIMIT 1`,
    args: [guildId, userId],
  });
  if (!rs.rows.length) return null;
  const row = rs.rows[0];
  await client.execute({
    sql: `UPDATE invited_users
          SET left_at = ?, status = CASE WHEN status = 'valid' THEN 'left' ELSE status END
          WHERE id = ?`,
    args: [Date.now(), row.id],
  });
  return {
    inviterId: row.inviter_id ? String(row.inviter_id) : null,
    wasValid: row.status === 'valid',
    status: String(row.status),
  };
}

/* ---------- Estadísticas ---------- */

async function getStats(guildId, userId) {
  const [counts, bonusRs] = await client.batch(
    [
      {
        sql: `SELECT COUNT(*) AS total,
                SUM(CASE WHEN status = 'valid' AND counted = 1 THEN 1 ELSE 0 END) AS valid,
                SUM(CASE WHEN status = 'fake' THEN 1 ELSE 0 END) AS fake,
                SUM(CASE WHEN status = 'left' THEN 1 ELSE 0 END) AS left_count,
                SUM(CASE WHEN status = 'rejoin' THEN 1 ELSE 0 END) AS rejoin
              FROM invited_users WHERE guild_id = ? AND inviter_id = ?`,
        args: [guildId, userId],
      },
      { sql: 'SELECT bonus FROM user_stats WHERE guild_id = ? AND user_id = ?', args: [guildId, userId] },
    ],
    'read',
  );
  const r = counts.rows[0] || {};
  const valid = Number(r.valid ?? 0);
  const bonus = bonusRs.rows.length ? Number(bonusRs.rows[0].bonus) : 0;
  return {
    total: Number(r.total ?? 0),
    valid,
    fake: Number(r.fake ?? 0),
    left: Number(r.left_count ?? 0),
    rejoin: Number(r.rejoin ?? 0),
    bonus,
    validTotal: Math.max(0, valid + bonus),
  };
}

async function getInvitedPage(guildId, inviterId, offset, limit) {
  const rs = await client.execute({
    sql: `SELECT user_id, user_tag, status, reason, counted, left_at FROM invited_users
          WHERE guild_id = ? AND inviter_id = ?
          ORDER BY id DESC LIMIT ? OFFSET ?`,
    args: [guildId, inviterId, limit, offset],
  });
  return rs.rows.map((r) => ({
    userId: String(r.user_id),
    userTag: r.user_tag ? String(r.user_tag) : null,
    status: String(r.status),
    reason: r.reason ? String(r.reason) : '',
    counted: Number(r.counted) === 1,
    left: r.left_at !== null && r.left_at !== undefined,
  }));
}

async function addBonus(guildId, userId, delta) {
  await client.execute({
    sql: `INSERT INTO user_stats (guild_id, user_id, bonus) VALUES (?, ?, ?)
          ON CONFLICT(guild_id, user_id) DO UPDATE SET bonus = bonus + excluded.bonus`,
    args: [guildId, userId, delta],
  });
}

async function resetUser(guildId, userId) {
  await client.batch(
    [
      { sql: 'UPDATE invited_users SET counted = 0 WHERE guild_id = ? AND inviter_id = ?', args: [guildId, userId] },
      {
        sql: `INSERT INTO user_stats (guild_id, user_id, bonus) VALUES (?, ?, 0)
              ON CONFLICT(guild_id, user_id) DO UPDATE SET bonus = 0`,
        args: [guildId, userId],
      },
    ],
    'write',
  );
}

async function getActiveInviters(guildId) {
  const rs = await client.execute({
    sql: `SELECT inviter_id AS uid FROM invited_users WHERE guild_id = ? AND inviter_id IS NOT NULL GROUP BY inviter_id
          UNION
          SELECT user_id AS uid FROM user_stats WHERE guild_id = ? AND bonus <> 0`,
    args: [guildId, guildId],
  });
  return rs.rows.map((r) => String(r.uid));
}

/* ---------- Roles de recompensa ---------- */

async function getRewards(guildId) {
  if (rewardsCache.has(guildId)) return rewardsCache.get(guildId);
  const rs = await client.execute({
    sql: 'SELECT role_id, invites FROM role_rewards WHERE guild_id = ? ORDER BY invites ASC',
    args: [guildId],
  });
  const list = rs.rows.map((r) => ({ roleId: String(r.role_id), invites: Number(r.invites) }));
  rewardsCache.set(guildId, list);
  return list;
}

async function setReward(guildId, roleId, invites) {
  await client.execute({
    sql: `INSERT INTO role_rewards (guild_id, role_id, invites) VALUES (?, ?, ?)
          ON CONFLICT(guild_id, role_id) DO UPDATE SET invites = excluded.invites`,
    args: [guildId, roleId, invites],
  });
  rewardsCache.delete(guildId);
}

async function removeReward(guildId, roleId) {
  const rs = await client.execute({
    sql: 'DELETE FROM role_rewards WHERE guild_id = ? AND role_id = ?',
    args: [guildId, roleId],
  });
  rewardsCache.delete(guildId);
  return rs.rowsAffected > 0;
}

/* ---------- Ajustes (canales, ping, etc.) ---------- */

const settingsCache = new Map();

async function loadSettings(guildId) {
  if (settingsCache.has(guildId)) return settingsCache.get(guildId);
  const rs = await client.execute({
    sql: 'SELECT setting_key, setting_value FROM settings WHERE guild_id = ?',
    args: [guildId],
  });
  const map = new Map(rs.rows.map((r) => [String(r.setting_key), String(r.setting_value)]));
  settingsCache.set(guildId, map);
  return map;
}

async function setSetting(guildId, key, value) {
  await client.execute({
    sql: `INSERT INTO settings (guild_id, setting_key, setting_value) VALUES (?, ?, ?)
          ON CONFLICT(guild_id, setting_key) DO UPDATE SET setting_value = excluded.setting_value`,
    args: [guildId, key, String(value)],
  });
  settingsCache.delete(guildId);
}

async function deleteSetting(guildId, key) {
  await client.execute({
    sql: 'DELETE FROM settings WHERE guild_id = ? AND setting_key = ?',
    args: [guildId, key],
  });
  settingsCache.delete(guildId);
}

/* ---------- Staff (admins y encargados) ---------- */

async function getStaff(guildId) {
  const rs = await client.execute({
    sql: 'SELECT level, kind, target_id FROM staff WHERE guild_id = ?',
    args: [guildId],
  });
  return rs.rows.map((r) => ({ level: String(r.level), kind: String(r.kind), targetId: String(r.target_id) }));
}

async function addStaff(guildId, level, kind, targetId) {
  await client.execute({
    sql: 'INSERT OR IGNORE INTO staff (guild_id, level, kind, target_id) VALUES (?, ?, ?, ?)',
    args: [guildId, level, kind, targetId],
  });
}

async function removeStaff(guildId, level, kind, targetId) {
  await client.execute({
    sql: 'DELETE FROM staff WHERE guild_id = ? AND level = ? AND kind = ? AND target_id = ?',
    args: [guildId, level, kind, targetId],
  });
}

/* ---------- Registro de errores (.log) ---------- */

async function logError(guildId, key, message) {
  await client.execute({
    sql: `INSERT INTO error_log (guild_id, err_key, message, count, last_at) VALUES (?, ?, ?, 1, ?)
          ON CONFLICT(guild_id, err_key) DO UPDATE SET
            message = excluded.message, count = count + 1, last_at = excluded.last_at`,
    args: [guildId, key, String(message).slice(0, 400), Date.now()],
  });
}

async function getErrors(guildId, limit = 10) {
  const rs = await client.execute({
    sql: 'SELECT err_key, message, count, last_at FROM error_log WHERE guild_id = ? ORDER BY last_at DESC LIMIT ?',
    args: [guildId, limit],
  });
  return rs.rows.map((r) => ({
    key: String(r.err_key),
    message: String(r.message),
    count: Number(r.count),
    lastAt: Number(r.last_at),
  }));
}

async function clearErrors(guildId, key = null) {
  if (key) {
    await client.execute({ sql: 'DELETE FROM error_log WHERE guild_id = ? AND err_key = ?', args: [guildId, key] });
  } else {
    await client.execute({ sql: 'DELETE FROM error_log WHERE guild_id = ?', args: [guildId] });
  }
}

/* ---------- Proofs de entrega ---------- */

async function reserveProof({ guildId, recipientId, prize, quantity, staffId }) {
  const rs = await client.execute({
    sql: `INSERT INTO proofs (guild_id, number, recipient_id, prize, quantity, staff_id, created_at)
          SELECT ?, COALESCE(MAX(number), 0) + 1, ?, ?, ?, ?, ? FROM proofs WHERE guild_id = ?`,
    args: [guildId, recipientId, prize, quantity, staffId, Date.now(), guildId],
  });
  const id = Number(rs.lastInsertRowid);
  const row = await client.execute({ sql: 'SELECT number FROM proofs WHERE id = ?', args: [id] });
  return { id, number: Number(row.rows[0].number) };
}

async function finishProof(id, channelId, messageId) {
  await client.execute({
    sql: 'UPDATE proofs SET channel_id = ?, message_id = ? WHERE id = ?',
    args: [channelId, messageId, id],
  });
}

async function cancelProof(id) {
  await client.execute({ sql: 'DELETE FROM proofs WHERE id = ?', args: [id] });
}

/* ---------- Stock (Invite Rewards) ---------- */

async function getStockItems(guildId) {
  const rs = await client.execute({
    sql: 'SELECT id, emoji, name, invites FROM stock_items WHERE guild_id = ? ORDER BY id ASC',
    args: [guildId],
  });
  return rs.rows.map((r) => ({
    id: Number(r.id),
    emoji: r.emoji ? String(r.emoji) : '',
    name: String(r.name),
    invites: Number(r.invites),
  }));
}

async function addStockItem(guildId, emoji, name, invites) {
  await client.execute({
    sql: 'INSERT INTO stock_items (guild_id, emoji, name, invites) VALUES (?, ?, ?, ?)',
    args: [guildId, emoji || null, name, invites],
  });
}

async function removeStockItem(guildId, id) {
  const rs = await client.execute({
    sql: 'DELETE FROM stock_items WHERE guild_id = ? AND id = ?',
    args: [guildId, id],
  });
  return rs.rowsAffected > 0;
}

module.exports = {
  loadSettings,
  setSetting,
  deleteSetting,
  getStaff,
  addStaff,
  removeStaff,
  logError,
  getErrors,
  clearErrors,
  reserveProof,
  finishProof,
  cancelProof,
  getStockItems,
  addStockItem,
  removeStockItem,
  init,
  getConfig,
  setFakeDays,
  markSeeded,
  saveInvites,
  loadInvites,
  upsertInvite,
  deleteInvite,
  hasJoinedBefore,
  insertJoin,
  seedMembers,
  markLeft,
  getStats,
  getInvitedPage,
  addBonus,
  resetUser,
  getActiveInviters,
  getRewards,
  setReward,
  removeReward,
};
