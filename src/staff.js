const db = require('./db');
const { OWNER_ID, memberRoleIds } = require('./ui');

const LEVEL = { NONE: 0, ENCARGADO: 1, ADMIN: 2, OWNER: 3 };
const LEVEL_NAMES = { 1: 'Encargado', 2: 'Admin', 3: 'Owner' };

const cache = new Map(); // guildId -> { admin: {role:Set,user:Set}, encargado: {...} }

async function load(guildId) {
  if (cache.has(guildId)) return cache.get(guildId);
  const data = {
    admin: { role: new Set(), user: new Set() },
    encargado: { role: new Set(), user: new Set() },
  };
  const rows = await db.getStaff(guildId);
  for (const r of rows) data[r.level]?.[r.kind]?.add(r.targetId);
  cache.set(guildId, data);
  return data;
}

async function levelOf(guildId, userId, roleIds = []) {
  if (userId === OWNER_ID) return LEVEL.OWNER;
  const data = await load(guildId);
  const has = (group) => group.user.has(userId) || roleIds.some((id) => group.role.has(id));
  if (has(data.admin)) return LEVEL.ADMIN;
  if (has(data.encargado)) return LEVEL.ENCARGADO;
  return LEVEL.NONE;
}

function levelForInteraction(interaction) {
  return levelOf(interaction.guildId, interaction.user.id, memberRoleIds(interaction.member));
}

/** Agrega o quita (si ya estaba) un rol o usuario. kind: 'role' | 'user'. */
async function toggle(guildId, level, kind, targetId) {
  const data = await load(guildId);
  const set = data[level][kind];
  if (set.has(targetId)) {
    await db.removeStaff(guildId, level, kind, targetId);
    set.delete(targetId);
    return 'removed';
  }
  await db.addStaff(guildId, level, kind, targetId);
  set.add(targetId);
  return 'added';
}

async function list(guildId, level) {
  const group = (await load(guildId))[level];
  return { roles: [...group.role], users: [...group.user] };
}

module.exports = { LEVEL, LEVEL_NAMES, levelOf, levelForInteraction, toggle, list };
