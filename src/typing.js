const {
  ContainerBuilder,
  AttachmentBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
} = require('discord.js');
const { COLORS, text, sep, v2, sleep } = require('./ui');
const { formatSeconds, formatElapsed } = require('./time');
const words = require('./words');
const cards = require('./canvas');

const TIE_WINDOW_MS = 350; // ventana de desempate: gana el mensaje con el ID más bajo
const CUSTOM_LIMIT_SECONDS = 180;

const games = new Map(); // id -> game
const byChannel = new Map(); // channelId -> game
let sequence = 0;

/** Muestra un texto en código sin que las comillas invertidas lo rompan. */
function inlineCode(value) {
  const runs = value.match(/`+/g);
  const size = runs ? Math.max(...runs.map((r) => r.length)) + 1 : 1;
  const fence = '`'.repeat(size);
  return size > 1 ? `${fence} ${value} ${fence}` : `${fence}${value}${fence}`;
}

class TypingGame {
  constructor({ client, guild, channel, claimChannelId, prize, startMs, difficulty, customWord, limitMs, hostId }) {
    this.id = `t${Date.now().toString(36)}${(sequence += 1).toString(36)}`;
    this.client = client;
    this.guild = guild;
    this.channel = channel;
    this.claimChannelId = claimChannelId || null;
    this.prize = prize;
    this.startMs = startMs;
    this.hostId = hostId;
    this.startsAt = Date.now() + startMs;

    this.custom = Boolean(customWord);
    this.difficulty = words.DIFFICULTIES[difficulty] ? difficulty : 'facil';
    const level = words.DIFFICULTIES[this.difficulty];
    this.word = (customWord || words.pickWord(this.difficulty)).normalize('NFC');
    this.limitMs = limitMs || (this.custom ? CUSTOM_LIMIT_SECONDS : level.limitSeconds) * 1000;
    this.badge = this.custom ? 'PERSONALIZADA' : level.label.toUpperCase();
    this.color = this.custom ? '#5865f2' : level.color;
    this.modeLabel = this.custom ? '✍️ Palabra personalizada' : `${level.emoji} ${level.label}`;

    this.state = 'countdown'; // countdown | sending | live | ended | cancelled
    this.announcement = null;
    this.imageMessage = null;
    this.imageBuffer = null;
    this.candidates = [];
    this.startTimer = null;
    this.limitTimer = null;
    this.resolveTimer = null;
  }

  /* ---------- Mensajes ---------- */

  announcementPayload(note = null) {
    const open = this.state === 'countdown';
    const ts = Math.floor(this.startsAt / 1000);
    const container = new ContainerBuilder()
      .setAccentColor(open ? COLORS.gold : COLORS.grey)
      .addTextDisplayComponents(
        text('# ⌨️ ESCRIBE RÁPIDO'),
        text(open ? '-# ¡El primero en copiar la palabra se lleva el premio! Solo hay un ganador.' : `-# ${note}`),
      )
      .addSeparatorComponents(sep(true))
      .addTextDisplayComponents(
        text(
          `🎁 **Premio:** ${this.prize}\n` +
            (open ? `⏰ **La palabra aparece:** <t:${ts}:R> · <t:${ts}:T>\n` : '') +
            `🎯 **Modo:** ${this.modeLabel}\n` +
            `⏳ **Tiempo para copiarla:** ${formatSeconds(Math.round(this.limitMs / 1000))}`,
        ),
      )
      .addSeparatorComponents(sep())
      .addTextDisplayComponents(
        text(
          '📜 **Reglas**\n' +
            '• Cuando salga la imagen, copia la palabra **exactamente igual** en este chat.\n' +
            '• Mayúsculas, minúsculas, tildes y signos cuentan: si no es idéntica, el bot la ignora.\n' +
            '• Gana **solo el primero** que la envíe bien.',
        ),
      );
    return v2([container]);
  }

  async editAnnouncement(note) {
    if (!this.announcement) return;
    try {
      await this.announcement.edit({
        components: this.announcementPayload(note).components,
        flags: MessageFlags.IsComponentsV2,
      });
    } catch (err) {
      console.warn('[escribe] No pude editar el anuncio:', err.message);
    }
  }

  imagePayload() {
    const container = new ContainerBuilder()
      .setAccentColor(COLORS.gold)
      .addTextDisplayComponents(
        text('# ⌨️ ¡COPIA LA PALABRA!'),
        text(
          `🎁 **Premio:** ${this.prize}\n` +
            `⏳ Tienes **${formatSeconds(Math.round(this.limitMs / 1000))}** · Gana **solo el primero**.`,
        ),
      )
      .addMediaGalleryComponents(
        new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL('attachment://palabra.png')),
      )
      .addTextDisplayComponents(text('-# Escríbela igual en este chat: mayúsculas, minúsculas, tildes y signos.'));
    return v2([container]);
  }

  /* ---------- Ciclo de vida ---------- */

  async open() {
    // La imagen se prepara antes, así sale al instante cuando termina la cuenta regresiva.
    this.imageBuffer = await cards.wordCard({ word: this.word, badge: this.badge, color: this.color });
    this.announcement = await this.channel.send(this.announcementPayload());
    games.set(this.id, this);
    byChannel.set(this.channel.id, this);
    this.startTimer = setTimeout(() => {
      this.begin().catch((err) => {
        console.error('[escribe] Error al publicar la palabra:', err);
        this.cancel('No pude publicar la imagen de la palabra.');
      });
    }, this.startMs);
  }

  async begin() {
    if (this.state !== 'countdown') return;
    this.state = 'sending';

    let sent = null;
    for (let attempt = 1; attempt <= 2 && !sent; attempt += 1) {
      try {
        sent = await this.channel.send({
          ...this.imagePayload(),
          files: [new AttachmentBuilder(this.imageBuffer, { name: 'palabra.png' })],
        });
      } catch (err) {
        console.warn(`[escribe] Falló el envío de la imagen (intento ${attempt}):`, err.message);
        if (attempt === 1) await sleep(1000);
      }
    }
    if (!sent) throw new Error('No se pudo enviar la imagen.');
    if (this.state !== 'sending') return; // se canceló mientras se enviaba

    this.imageMessage = sent;
    this.state = 'live';
    this.limitTimer = setTimeout(() => this.timeout(), this.limitMs);
    this.editAnnouncement('La palabra ya salió. ¡A copiarla!').catch(() => {});
    if (this.candidates.length) this.scheduleResolve();
  }

  /** Se llama con cada mensaje del canal. Debe ser rápido y no esperar nada. */
  onMessage(message) {
    if (message.author.bot) return;
    if (this.state !== 'sending' && this.state !== 'live') return;
    // Comparación EXACTA (mayúsculas, minúsculas, tildes y signos). Si no es idéntica se ignora.
    if (message.content.normalize('NFC') !== this.word) return;
    this.candidates.push(message);
    if (this.state === 'live') this.scheduleResolve();
  }

  scheduleResolve() {
    if (this.resolveTimer) return;
    this.resolveTimer = setTimeout(() => {
      this.resolve().catch((err) => console.error('[escribe] Error al elegir ganador:', err));
    }, TIE_WINDOW_MS);
  }

  async resolve() {
    this.resolveTimer = null;
    if (this.state !== 'live') return;

    // Solo cuentan los mensajes enviados DESPUÉS de la imagen. Entre varios, gana el de ID más bajo.
    const imageId = BigInt(this.imageMessage.id);
    const valid = this.candidates.filter((m) => BigInt(m.id) > imageId);
    this.candidates = [];
    if (!valid.length) return;
    valid.sort((a, b) => {
      const x = BigInt(a.id);
      const y = BigInt(b.id);
      return x < y ? -1 : x > y ? 1 : 0;
    });
    const winnerMessage = valid[0];

    this.state = 'ended'; // se marca antes de cualquier espera: nunca habrá dos ganadores
    clearTimeout(this.limitTimer);
    const elapsed = winnerMessage.createdTimestamp - this.imageMessage.createdTimestamp;

    await this.announceWinner(winnerMessage, elapsed);
    this.editAnnouncement(`Terminado · Ganó <@${winnerMessage.author.id}> en ${formatElapsed(elapsed)}`).catch(() => {});
    this.finish();
  }

  async announceWinner(winnerMessage, elapsed) {
    const winnerId = winnerMessage.author.id;
    const lines = [
      `<@${winnerId}> ¡Felicidades! Fuiste el primero en decir la palabra ${inlineCode(this.word)} en **${formatElapsed(elapsed)}** ⚡`,
      `🎁 **Premio:** ${this.prize}`,
    ];
    if (this.claimChannelId) lines.push(`Reclama tu premio en <#${this.claimChannelId}>.`);

    const payload = v2(
      [
        new ContainerBuilder()
          .setAccentColor(COLORS.green)
          .addTextDisplayComponents(text('### 🏆 ¡Tenemos ganador!'), text(lines.join('\n'))),
      ],
      { allowedMentions: { users: [winnerId], repliedUser: true } },
    );

    try {
      await winnerMessage.reply(payload);
    } catch (err) {
      console.warn('[escribe] No pude responder al mensaje del ganador:', err.message);
      await this.channel.send(payload).catch((e) => console.error('[escribe] Tampoco pude enviar el aviso:', e.message));
    }
  }

  async timeout() {
    if (this.state !== 'live') return;
    this.state = 'ended';
    clearTimeout(this.resolveTimer);
    this.resolveTimer = null;
    await this.channel
      .send(
        v2([
          new ContainerBuilder()
            .setAccentColor(COLORS.grey)
            .addTextDisplayComponents(
              text('### ⌛ Se acabó el tiempo'),
              text(`Nadie logró copiar la palabra a tiempo.\nLa palabra era: ${inlineCode(this.word)}`),
            ),
        ]),
      )
      .catch(() => {});
    this.editAnnouncement('Terminado · Nadie copió la palabra a tiempo').catch(() => {});
    this.finish();
  }

  cancel(reason = 'Cancelado por un administrador.') {
    if (this.state === 'ended' || this.state === 'cancelled') return;
    const imageWasSent = this.state === 'live';
    this.state = 'cancelled';
    this.editAnnouncement(reason).catch(() => {});
    if (imageWasSent) {
      this.channel
        .send(v2([new ContainerBuilder().setAccentColor(COLORS.grey).addTextDisplayComponents(text(`### ⛔ Escribe rápido cancelado\n${reason}`))]))
        .catch(() => {});
    }
    this.finish();
  }

  finish() {
    clearTimeout(this.startTimer);
    clearTimeout(this.limitTimer);
    clearTimeout(this.resolveTimer);
    games.delete(this.id);
    if (byChannel.get(this.channel.id) === this) byChannel.delete(this.channel.id);
    this.candidates = [];
    this.imageBuffer = null;
  }
}

/* ---------- API pública ---------- */

async function create(options) {
  const game = new TypingGame(options);
  await game.open();
  return game;
}

function handleMessage(message) {
  const game = byChannel.get(message.channelId);
  if (game) game.onMessage(message);
}

const getByChannel = (channelId) => byChannel.get(channelId) || null;
const activeInGuild = (guildId) => [...games.values()].filter((g) => g.guild.id === guildId);

function cancelAll(guildId) {
  const list = activeInGuild(guildId);
  for (const game of list) game.cancel();
  return list.length;
}

module.exports = { create, handleMessage, getByChannel, activeInGuild, cancelAll, inlineCode };
