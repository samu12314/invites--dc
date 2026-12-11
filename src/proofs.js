const {
  AttachmentBuilder,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  PermissionFlagsBits,
  MessageFlags,
} = require('discord.js');
const db = require('./db');
const config = require('./config');
const { EMOJI, COLORS, text, sep, v2, errorCard, okCard, channelUrl } = require('./ui');

const locks = new Map();

/** Ejecuta tareas una por una por servidor, para que el número del proof nunca se repita. */
function withLock(key, fn) {
  const prev = locks.get(key) || Promise.resolve();
  const run = prev.catch(() => {}).then(fn);
  locks.set(key, run.catch(() => {}));
  return run;
}

/**
 * `,p soul king 2` -> premio "soul king", cantidad 2.
 * Si no hay número al final, la cantidad es 1.
 * Si mencionas a alguien (`,p soul king 2 @usuario`) se le entrega a esa persona
 * en vez de al autor del mensaje con la imagen.
 */
function parseArgs(args) {
  let override = null;
  const words = [];
  for (const arg of args) {
    const mention = arg.match(/^<@!?(\d{17,20})>$/);
    if (mention) {
      override = override || mention[1];
      continue;
    }
    words.push(arg);
  }
  let quantity = 1;
  const last = words[words.length - 1];
  if (words.length > 1 && last && /^x?\d+$/i.test(last)) {
    quantity = Number.parseInt(last.replace(/^x/i, ''), 10);
    words.pop();
  }
  return { prize: words.join(' ').trim(), quantity, override };
}

const isImage = (att) => (att.contentType || '').startsWith('image/') || /\.(png|jpe?g|gif|webp)$/i.test(att.name || '');

function proofPayload({ number, recipientId, prize, quantity, fileName }) {
  const container = new ContainerBuilder()
    .setAccentColor(COLORS.ok)
    .addTextDisplayComponents(
      text(`## 🧾 Proff #${number}`),
      text(`**Entrega a:** <@${recipientId}>\n**Premio:** ${prize}\n**Cantidad:** ${quantity}`),
    )
    .addSeparatorComponents(sep())
    .addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${fileName}`)),
    );
  return { components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

async function run(ctx) {
  const { guild, message } = ctx;

  const channel = await config.channelFor(guild, 'entregas');
  if (!channel) return ctx.send(errorCard('Primero configura el canal de entregas con `,entregas #canal`.'));

  const { prize, quantity, override } = parseArgs(ctx.args);
  if (!prize) {
    return ctx.send(errorCard('**Uso:** responde al mensaje de la imagen con `,p nombre del premio cantidad`\n**Ejemplo:** `,p soul king 2`'));
  }
  if (prize.length > 100) return ctx.send(errorCard('El nombre del premio es demasiado largo (máx. 100 caracteres).'));
  if (quantity < 1 || quantity > 1_000_000) return ctx.send(errorCard('La cantidad debe ser un número mayor que 0.'));

  const refId = message.reference?.messageId;
  if (!refId) return ctx.send(errorCard('Debes **responder al mensaje que tiene la imagen** (usa la opción Responder de Discord).'));

  const ref = await message.channel.messages.fetch(refId).catch(() => null);
  if (!ref) return ctx.send(errorCard('No pude leer el mensaje al que respondiste.'));

  const att = ref.attachments.find(isImage);
  if (!att) return ctx.send(errorCard('El mensaje al que respondiste **no tiene una imagen**.'));

  const perms = channel.permissionsFor(guild.members.me);
  if (!perms || !perms.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.AttachFiles])) {
    await config.logError(guild.id, 'entregas', `Sin permisos (ver, escribir o adjuntar archivos) en <#${channel.id}>.`);
    return ctx.send(errorCard(`No tengo permisos para enviar archivos en <#${channel.id}>.`));
  }

  const limit = guild.maximumUploadLimit || 10 * 1024 * 1024;
  if (att.size > limit) return ctx.send(errorCard('La imagen pesa demasiado para volver a subirla en este servidor.'));

  // Descargamos la imagen y la volvemos a subir como archivo propio del bot:
  // así no depende del mensaje original ni del enlace temporal de Discord.
  const res = await fetch(att.url, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`No pude descargar la imagen (HTTP ${res.status}).`);
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length > limit) return ctx.send(errorCard('La imagen pesa demasiado para volver a subirla en este servidor.'));

  const ext = ((att.name || '').split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5) || 'png';
  const recipientId = override || ref.author.id;

  const { number, sent } = await withLock(`proof:${guild.id}`, async () => {
    const reserved = await db.reserveProof({
      guildId: guild.id,
      recipientId,
      prize,
      quantity,
      staffId: ctx.user.id,
    });
    try {
      const fileName = `proof-${reserved.number}.${ext}`;
      const file = new AttachmentBuilder(buffer, { name: fileName });
      const msg = await channel.send({
        ...proofPayload({ number: reserved.number, recipientId, prize, quantity, fileName }),
        files: [file],
      });
      await db.finishProof(reserved.id, channel.id, msg.id);
      return { number: reserved.number, sent: msg };
    } catch (err) {
      await db.cancelProof(reserved.id).catch(() => {});
      throw err;
    }
  });

  return ctx.send(
    okCard('Proff enviada', `Proff **#${number}** publicada en <#${channel.id}>.\n${channelUrl(guild.id, channel.id)}/${sent.id}`),
  );
}

module.exports = { run, parseArgs, proofPayload, EMOJI };
