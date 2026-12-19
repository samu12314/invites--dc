const crypto = require('node:crypto');
const {
  ContainerBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  AttachmentBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  escapeMarkdown,
} = require('discord.js');
const { COLORS, text, sep, v2, sleep } = require('./ui');
const phrases = require('./phrases');
const cards = require('./canvas');

const MAX_PLAYERS = 100;
const MIN_PLAYERS = 2;
const NAMES_IN_START_MESSAGE = 60;

const games = new Map(); // id -> game
const byChannel = new Map(); // channelId -> game
let sequence = 0;

const ephemeral = (content) => ({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const cleanName = (name) => escapeMarkdown(String(name || 'Jugador').slice(0, 32));

class RouletteGame {
  constructor({ client, guild, channel, claimChannelId, prize, joinMs, hostId, delayMs = 6000, delayScale = 1 }) {
    this.id = `${Date.now().toString(36)}${(sequence += 1).toString(36)}`;
    this.client = client;
    this.guild = guild;
    this.channel = channel;
    this.claimChannelId = claimChannelId;
    this.prize = prize;
    this.joinMs = joinMs;
    this.hostId = hostId;
    this.delayMs = delayMs; // pausa entre eliminaciones (la define el admin en el panel)
    this.delayScale = delayScale;

    this.players = new Map(); // userId -> { id, name, avatarUrl }
    this.state = 'lobby'; // lobby | running | ended | cancelled
    this.endsAt = Date.now() + joinMs;
    this.message = null;
    this.startTimer = null;
    this.updateTimer = null;
    this.usedPhrases = new Set();
  }

  /* ---------- Lobby ---------- */

  lobbyPayload(note = null) {
    const open = this.state === 'lobby';
    const ts = Math.floor(this.endsAt / 1000);

    const container = new ContainerBuilder()
      .setAccentColor(open ? COLORS.red : COLORS.grey)
      .addTextDisplayComponents(
        text('# 🔫 RULETA RUSA'),
        text(open ? '-# ¡Únete y sobrevive! Solo uno se lleva el premio.' : `-# ${note}`),
      )
      .addSeparatorComponents(sep(true))
      .addTextDisplayComponents(
        text(
          `🎁 **Premio:** ${this.prize}\n` +
            (open ? `⏰ **Inicia:** <t:${ts}:R> · <t:${ts}:T>\n` : '') +
            `👥 **Participantes:** ${this.players.size}\n` +
            `🏆 **Reclamo del premio:** <#${this.claimChannelId}>`,
        ),
      );

    if (open) {
      container.addSeparatorComponents(sep()).addActionRowComponents(
        new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId(`rr:join:${this.id}`).setLabel('Unirme').setEmoji('🔫').setStyle(ButtonStyle.Danger),
          new ButtonBuilder().setCustomId(`rr:leave:${this.id}`).setLabel('Salir').setEmoji('🚪').setStyle(ButtonStyle.Secondary),
        ),
      );
    }
    return v2([container]);
  }

  async open() {
    this.message = await this.channel.send(this.lobbyPayload());
    games.set(this.id, this);
    byChannel.set(this.channel.id, this);
    this.startTimer = setTimeout(() => {
      this.start().catch((err) => {
        console.error('[ruleta] Error en la partida:', err);
        this.cancel('La partida se detuvo por un error.');
      });
    }, this.joinMs);
  }

  /** Actualiza el contador de participantes sin saturar a Discord. */
  scheduleLobbyUpdate() {
    if (this.updateTimer || this.state !== 'lobby') return;
    this.updateTimer = setTimeout(async () => {
      this.updateTimer = null;
      if (this.state !== 'lobby') return;
      await this.editLobby(this.lobbyPayload());
    }, 1500);
  }

  async editLobby(payload) {
    if (!this.message) return;
    try {
      await this.message.edit({ components: payload.components, flags: MessageFlags.IsComponentsV2 });
    } catch (err) {
      console.warn('[ruleta] No pude editar el lobby:', err.message);
    }
  }

  join(user, member) {
    if (this.state !== 'lobby') return 'closed';
    if (this.players.has(user.id)) return 'already';
    if (this.players.size >= MAX_PLAYERS) return 'full';
    const avatarOptions = { extension: 'png', size: 128, forceStatic: true };
    this.players.set(user.id, {
      id: user.id,
      name: member?.displayName || user.globalName || user.username,
      avatarUrl: (member?.displayAvatarURL ? member.displayAvatarURL(avatarOptions) : null) || user.displayAvatarURL(avatarOptions),
    });
    this.scheduleLobbyUpdate();
    return 'joined';
  }

  leave(userId) {
    if (this.state !== 'lobby' || !this.players.has(userId)) return false;
    this.players.delete(userId);
    this.scheduleLobbyUpdate();
    return true;
  }

  /* ---------- Partida ---------- */

  async start() {
    if (this.state !== 'lobby') return;
    clearTimeout(this.updateTimer);
    this.updateTimer = null;

    if (this.players.size < MIN_PLAYERS) {
      this.state = 'cancelled';
      await this.editLobby(this.lobbyPayload(`Cancelada: no hubo suficientes participantes (mínimo ${MIN_PLAYERS}).`));
      this.finish();
      return;
    }

    this.state = 'running';
    await this.editLobby(this.lobbyPayload('Inscripciones cerradas. ¡La ruleta ya empezó!'));

    const names = [...this.players.values()].map((p) => cleanName(p.name));
    const shown = names.slice(0, NAMES_IN_START_MESSAGE).join(' · ');
    const extra = names.length > NAMES_IN_START_MESSAGE ? ` … y ${names.length - NAMES_IN_START_MESSAGE} más` : '';
    await this.send(
      v2([
        new ContainerBuilder()
          .setAccentColor(COLORS.red)
          .addTextDisplayComponents(
            text('# 🔫 ¡COMIENZA LA RULETA RUSA!'),
            text(
              `🎁 **Premio:** ${this.prize}\n👥 **${plural(this.players.size, 'participante', 'participantes')}**\n` +
                `⏱️ **Pausa entre eliminaciones:** ${this.delayMs / 1000} s`,
            ),
          )
          .addSeparatorComponents(sep())
          .addTextDisplayComponents(text(`${shown}${extra}`), text('-# El tambor ya está girando... ¡suerte a todos!')),
      ]),
    );

    await sleep(Math.round(5000 * this.delayScale));
    await this.runRounds();
  }

  async runRounds() {
    while (this.state === 'running' && this.players.size > 1) {
      await sleep(Math.round(this.delayMs * this.delayScale));
      if (this.state !== 'running') return;

      const ids = [...this.players.keys()];
      const victimId = ids[crypto.randomInt(ids.length)];
      const victim = this.players.get(victimId);
      this.players.delete(victimId);

      const ok = await this.announceElimination(victim, this.players.size);
      if (!ok) {
        this.cancel('La partida se canceló porque no pude enviar mensajes en el canal.');
        return;
      }
    }

    if (this.state !== 'running') return;
    const winner = [...this.players.values()][0];
    await sleep(Math.round(this.delayMs * this.delayScale));
    await this.announceWinner(winner);
    this.state = 'ended';
    this.finish();
  }

  async imageFile(builder, name) {
    try {
      return new AttachmentBuilder(await builder(), { name });
    } catch (err) {
      console.warn('[ruleta] No pude crear la imagen:', err.message);
      return null;
    }
  }

  async announceElimination(victim, remaining) {
    const phrase = phrases
      .pick(this.usedPhrases)
      .replaceAll('{user}', `**${cleanName(victim.name)}**`);

    const file = await this.imageFile(
      () => cards.eliminationCard({ name: victim.name, avatarUrl: victim.avatarUrl, remaining }),
      'eliminado.png',
    );

    const container = new ContainerBuilder()
      .setAccentColor(COLORS.red)
      .addTextDisplayComponents(text(`### 💥 ELIMINADO: ${cleanName(victim.name)}`), text(phrase));
    if (file) {
      container.addMediaGalleryComponents(
        new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL('attachment://eliminado.png')),
      );
    }
    container.addTextDisplayComponents(
      text(
        `👥 **${remaining === 1 ? 'Queda 1 participante' : `Quedan ${remaining} participantes`}**` +
          (remaining === 1 ? '\n-# ¡Ya casi tenemos ganador!' : ''),
      ),
    );

    return this.send(v2([container]), file ? [file] : []);
  }

  async announceWinner(winner) {
    const file = await this.imageFile(
      () => cards.winnerCard({ name: winner.name, avatarUrl: winner.avatarUrl, prize: this.prize }),
      'ganador.png',
    );

    const container = new ContainerBuilder()
      .setAccentColor(COLORS.gold)
      .addTextDisplayComponents(
        text('# 🏆 ¡TENEMOS GANADOR!'),
        text(
          `<@${winner.id}> (**${cleanName(winner.name)}**) sobrevivió a la ruleta rusa y ganó **${this.prize}** 🎉\n\n` +
            `¡Felicidades! Reclama tu premio en <#${this.claimChannelId}>.`,
        ),
      );
    if (file) {
      container.addMediaGalleryComponents(
        new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL('attachment://ganador.png')),
      );
    }
    container.addTextDisplayComponents(text('-# Gracias a todos por jugar. ¡Nos vemos en la próxima ruleta!'));

    return this.send(v2([container], { allowedMentions: { users: [winner.id] } }), file ? [file] : []);
  }

  /** Envía un mensaje al canal con un reintento. Devuelve true si salió bien. */
  async send(payload, files = []) {
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        await this.channel.send(files.length ? { ...payload, files } : payload);
        return true;
      } catch (err) {
        console.warn(`[ruleta] Falló el envío (intento ${attempt}):`, err.message);
        if (attempt === 1) await sleep(2000);
      }
    }
    return false;
  }

  cancel(reason = 'Cancelada por un administrador.') {
    if (this.state === 'ended' || this.state === 'cancelled') return;
    const wasLobby = this.state === 'lobby';
    this.state = 'cancelled';
    clearTimeout(this.startTimer);
    clearTimeout(this.updateTimer);
    this.editLobby(this.lobbyPayload(reason)).catch(() => {});
    if (!wasLobby) {
      this.send(v2([new ContainerBuilder().setAccentColor(COLORS.grey).addTextDisplayComponents(text(`### ⛔ Ruleta cancelada\n${reason}`))])).catch(() => {});
    }
    this.finish();
  }

  finish() {
    clearTimeout(this.startTimer);
    clearTimeout(this.updateTimer);
    games.delete(this.id);
    if (byChannel.get(this.channel.id) === this) byChannel.delete(this.channel.id);
  }
}

/* ---------- API pública ---------- */

function getByChannel(channelId) {
  return byChannel.get(channelId) || null;
}

function activeInGuild(guildId) {
  return [...games.values()].filter((g) => g.guild.id === guildId);
}

function cancelAll(guildId) {
  const list = activeInGuild(guildId);
  for (const game of list) game.cancel();
  return list.length;
}

async function create(options) {
  const game = new RouletteGame(options);
  await game.open();
  return game;
}

/** Botones públicos del lobby: unirse y salir. */
async function handleButton(interaction) {
  const [, action, gameId] = interaction.customId.split(':');
  const game = games.get(gameId);
  if (!game || game.state !== 'lobby') {
    return interaction.reply(ephemeral('Esta ruleta ya cerró las inscripciones o terminó.'));
  }

  if (action === 'join') {
    const result = game.join(interaction.user, interaction.member);
    const messages = {
      joined: '🔫 ¡Te uniste a la ruleta! Mucha suerte, la vas a necesitar.',
      already: '✅ Ya estás participando.',
      full: `⛔ La ruleta está llena (máximo ${MAX_PLAYERS} jugadores).`,
      closed: 'Las inscripciones ya cerraron.',
    };
    return interaction.reply(ephemeral(messages[result]));
  }

  if (action === 'leave') {
    const left = game.leave(interaction.user.id);
    return interaction.reply(ephemeral(left ? '🚪 Saliste de la ruleta.' : 'No estabas participando.'));
  }
  return null;
}

module.exports = { create, getByChannel, activeInGuild, cancelAll, handleButton, MAX_PLAYERS, MIN_PLAYERS };
