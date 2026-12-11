const db = require('./db');
const { EMOJI, COLORS, card, v2, VANITY } = require('./ui');

const inviteCache = new Map(); // guildId -> Map(code -> { uses, inviterId, maxUses })
const vanityUses = new Map(); // guildId -> usos del enlace personalizado
const queues = new Map(); // clave -> promesa en curso (cola secuencial)
const processing = new Set(); // evita procesar dos veces el mismo evento

/** Ejecuta tareas en orden por clave para evitar condiciones de carrera. */
function enqueue(key, task) {
  const prev = queues.get(key) || Promise.resolve();
  const next = prev.then(task).catch((err) => console.error(`[cola ${key}]`, err));
  queues.set(key, next);
  next.finally(() => {
    if (queues.get(key) === next) queues.delete(key);
  });
  return next;
}

function toMap(invites) {
  const map = new Map();
  for (const inv of invites.values()) {
    map.set(inv.code, {
      uses: inv.uses ?? 0,
      inviterId: inv.inviterId ?? inv.inviter?.id ?? null,
      maxUses: inv.maxUses ?? 0,
    });
  }
  return map;
}

async function fetchInvites(guild) {
  const invites = await guild.invites.fetch({ cache: false });
  return toMap(invites);
}

async function initGuild(guild) {
  try {
    const map = await fetchInvites(guild);
    inviteCache.set(guild.id, map);
    await db.saveInvites(guild.id, map);
    console.log(`[init] ${guild.name}: ${map.size} invitaciones en caché.`);
  } catch (err) {
    console.error(`[init] No pude leer invitaciones de ${guild.name} (¿falta "Gestionar servidor"?):`, err.message);
    inviteCache.set(guild.id, await db.loadInvites(guild.id).catch(() => new Map()));
  }

  if (guild.vanityURLCode) {
    try {
      const vanity = await guild.fetchVanityData();
      vanityUses.set(guild.id, vanity.uses ?? 0);
    } catch {
      /* sin permiso para ver el vanity */
    }
  }

  await seedExistingMembers(guild);
}

/** Registra una sola vez a los miembros actuales para detectar Rejoin correctamente. */
async function seedExistingMembers(guild) {
  try {
    const cfg = await db.getConfig(guild.id);
    if (cfg.seeded) return;
    console.log(`[seed] Registrando miembros actuales de ${guild.name} (solo la primera vez)...`);
    const members = await guild.members.fetch();
    const list = [];
    for (const m of members.values()) {
      if (!m.user.bot) list.push({ id: m.id, tag: m.user.username });
    }
    await db.seedMembers(guild.id, list);
    await db.markSeeded(guild.id);
    console.log(`[seed] ${list.length} miembros registrados.`);
  } catch (err) {
    console.error('[seed]', err.message);
  }
}

async function log(guild, title, body, color) {
  const channelId = process.env.LOG_CHANNEL_ID;
  if (!channelId) return;
  try {
    const channel = guild.channels.cache.get(channelId) || (await guild.channels.fetch(channelId).catch(() => null));
    if (!channel || !channel.isTextBased()) return;
    await channel.send(v2([card(title, body, color)]));
  } catch (err) {
    console.error('[log]', err.message);
  }
}

function roleProblem(guild, role) {
  if (!role) return 'No encontré ese rol.';
  if (role.id === guild.id) return '@everyone no puede ser un rol de recompensa.';
  if (role.managed) return 'Ese rol lo gestiona una integración o bot y no puedo asignarlo.';
  const me = guild.members.me;
  if (me && role.position >= me.roles.highest.position) {
    return 'Ese rol está por encima de mi rol más alto. Sube mi rol en Ajustes del servidor → Roles.';
  }
  return null;
}

async function syncRoles(guild, userId) {
  const rewards = await db.getRewards(guild.id);
  if (!rewards.length) return;
  const member = await guild.members.fetch(userId).catch(() => null);
  if (!member || member.user.bot) return;
  const stats = await db.getStats(guild.id, userId);

  for (const reward of rewards) {
    const role = guild.roles.cache.get(reward.roleId);
    if (roleProblem(guild, role)) continue;
    const has = member.roles.cache.has(role.id);
    try {
      if (stats.validTotal >= reward.invites && !has) {
        await member.roles.add(role, `Recompensa: ${stats.validTotal} invitaciones válidas`);
      } else if (stats.validTotal < reward.invites && has) {
        await member.roles.remove(role, `Bajó a ${stats.validTotal} invitaciones válidas`);
      }
    } catch (err) {
      console.error(`[roles] ${member.user.username} / ${role.name}:`, err.message);
    }
  }
}

function queueSync(guild, userId) {
  return enqueue(`roles:${guild.id}:${userId}`, () => syncRoles(guild, userId));
}

/** Reevalúa los roles de todos los que tienen invitaciones (tras crear/editar una recompensa). */
function resyncAll(guild) {
  return enqueue(`resync:${guild.id}`, async () => {
    const users = await db.getActiveInviters(guild.id);
    for (const userId of users) {
      await syncRoles(guild, userId).catch((err) => console.error('[resync]', err.message));
    }
    console.log(`[resync] ${guild.name}: ${users.length} usuarios revisados.`);
  });
}

async function handleJoin(member) {
  if (member.user.bot) return;
  const guild = member.guild;
  const key = `${guild.id}:${member.id}:join`;
  if (processing.has(key)) return;
  processing.add(key);

  try {
    await enqueue(guild.id, async () => {
      const old = inviteCache.get(guild.id) || new Map();
      let fresh = null;
      try {
        fresh = await fetchInvites(guild);
      } catch (err) {
        console.error('[join] No pude obtener invitaciones:', err.message);
      }

      let used = null;
      if (fresh) {
        for (const [code, inv] of fresh) {
          const prev = old.get(code);
          if (inv.uses > (prev ? prev.uses : 0)) {
            used = { code, ...inv };
            break;
          }
        }
        if (!used) {
          // Invitación que llegó a su máximo de usos y Discord la borró
          for (const [code, inv] of old) {
            if (!fresh.has(code) && inv.maxUses > 0 && inv.uses + 1 >= inv.maxUses) {
              used = { code, ...inv };
              break;
            }
          }
        }
        inviteCache.set(guild.id, fresh);
        if (used && fresh.has(used.code)) {
          db.upsertInvite(guild.id, used.code, fresh.get(used.code)).catch(() => {});
        }
      }

      let isVanity = false;
      if (!used && guild.vanityURLCode) {
        try {
          const vanity = await guild.fetchVanityData();
          const prev = vanityUses.get(guild.id) ?? 0;
          vanityUses.set(guild.id, vanity.uses ?? 0);
          isVanity = (vanity.uses ?? 0) > prev;
        } catch {
          isVanity = true;
        }
      }

      const cfg = await db.getConfig(guild.id);
      const ageDays = (Date.now() - member.user.createdTimestamp) / 86_400_000;
      const inviterId = used ? used.inviterId : null;
      let status;
      let reason;

      if (!used) {
        status = isVanity ? 'vanity' : 'unknown';
        reason = isVanity
          ? `Enlace del servidor (discord.gg/${guild.vanityURLCode || VANITY})`
          : 'Origen desconocido';
      } else if (inviterId === member.id) {
        status = 'fake';
        reason = 'Auto-invitación';
      } else if (await db.hasJoinedBefore(guild.id, member.id)) {
        status = 'rejoin';
        reason = 'Rejoin — No es válido';
      } else if (ageDays < cfg.fakeDays) {
        status = 'fake';
        reason = `Cuenta menor a ${cfg.fakeDays} días`;
      } else {
        status = 'valid';
        reason = 'Válida';
      }

      await db.insertJoin({
        guildId: guild.id,
        userId: member.id,
        userTag: member.user.username,
        inviterId,
        code: used ? used.code : null,
        status,
        reason,
      });

      if (status === 'valid' && inviterId) queueSync(guild, inviterId);

      const icon = status === 'valid' ? EMOJI.verify : EMOJI.cross;
      const by = inviterId ? `Invitado por <@${inviterId}> con \`${used.code}\`` : reason;
      const motivo = status === 'valid' ? 'Válida' : status === 'fake' ? `Fake — ${reason}` : reason;
      await log(
        guild,
        `${icon} Nuevo miembro`,
        `<@${member.id}> (\`${member.user.username}\`)\n${by}\n**Estado:** ${motivo}`,
        status === 'valid' ? COLORS.ok : COLORS.err,
      );
    });
  } finally {
    setTimeout(() => processing.delete(key), 10_000);
  }
}

async function handleLeave(member) {
  if (member.user?.bot) return;
  const guild = member.guild;
  await enqueue(guild.id, async () => {
    const result = await db.markLeft(guild.id, member.id);
    if (!result) return;
    if (result.wasValid && result.inviterId) queueSync(guild, result.inviterId);
    if (result.inviterId) {
      await log(
        guild,
        `${EMOJI.cross} Left server`,
        `<@${member.id}> salió del servidor.\nInvitado por <@${result.inviterId}>` +
          (result.wasValid ? ' — se restó 1 invitación válida.' : ' — no era válida, no cambia su conteo.'),
        COLORS.warn,
      );
    }
  });
}

function onInviteCreate(invite) {
  if (!invite.guild) return;
  const guildId = invite.guild.id;
  enqueue(guildId, async () => {
    const map = inviteCache.get(guildId) || new Map();
    const data = {
      uses: invite.uses ?? 0,
      inviterId: invite.inviterId ?? invite.inviter?.id ?? null,
      maxUses: invite.maxUses ?? 0,
    };
    map.set(invite.code, data);
    inviteCache.set(guildId, map);
    await db.upsertInvite(guildId, invite.code, data);
  });
}

function onInviteDelete(invite) {
  if (!invite.guild) return;
  const guildId = invite.guild.id;
  // Esperamos un poco: si se borró por llegar al máximo de usos, la entrada se procesa primero.
  setTimeout(() => {
    enqueue(guildId, async () => {
      inviteCache.get(guildId)?.delete(invite.code);
      await db.deleteInvite(guildId, invite.code);
    });
  }, 5_000);
}

module.exports = {
  enqueue,
  initGuild,
  handleJoin,
  handleLeave,
  onInviteCreate,
  onInviteDelete,
  syncRoles,
  queueSync,
  resyncAll,
  roleProblem,
};
