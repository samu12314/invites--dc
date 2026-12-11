const {
  ContainerBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  ChannelSelectMenuBuilder,
  ChannelType,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  MessageFlags,
  PermissionFlagsBits,
} = require('discord.js');
const db = require('./db');
const config = require('./config');
const { EMOJI, text, sep, v2, channelUrl } = require('./ui');

const MAX_ITEMS = 25;
const ACCENT = 0x9b59ff;

const clean = (s) => String(s ?? '').replace(/[\r\n]+/g, ' ').trim();
const formatItem = (i) => `${i.emoji ? `${i.emoji} ` : ''}**${i.name}** ➜ \`${i.invites} INV\``;
const ephemeral = (content) => ({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });

/* ---------- Mensaje público ---------- */

async function messagePayload(guild, items, excludeChannelId) {
  const lines = items.length ? items.map(formatItem).join('\n') : '_Pronto habrá nuevos premios..._';
  const container = new ContainerBuilder()
    .setAccentColor(ACCENT)
    .addTextDisplayComponents(text('# 🎁 INVITE REWARDS'), text('-# Invita a tus amigos y reclama premios increíbles'))
    .addSeparatorComponents(sep(true))
    .addTextDisplayComponents(text(lines))
    .addSeparatorComponents(sep())
    .addTextDisplayComponents(text('-# Cantidad de invitaciones **válidas** necesarias para reclamar cada premio.'))
    .addActionRowComponents(await config.footerRow(guild, excludeChannelId));
  return v2([container]);
}

/* ---------- Panel de edición ---------- */

async function buildPanel(guild) {
  const items = await db.getStockItems(guild.id);
  const chId = await config.channelId(guild.id, 'stock');
  const channel = chId ? guild.channels.cache.get(chId) : null;
  const published = await config.get(guild.id, 'stock_msg');
  const lines = items.length ? items.map(formatItem).join('\n') : '_Aún no hay items. Pulsa **Añadir item**._';

  const container = new ContainerBuilder()
    .setAccentColor(ACCENT)
    .addTextDisplayComponents(
      text('## 🛒 Panel de Stock — INVITE REWARDS'),
      text(
        `**📍 Canal de publicación:** ${channel ? `<#${channel.id}>` : '⚠️ sin configurar (elígelo abajo)'}\n` +
          `**📌 Estado:** ${published ? 'ya hay un mensaje publicado (se edita al publicar)' : 'todavía no se ha publicado'}\n` +
          `**📦 Items:** ${items.length}/${MAX_ITEMS}`,
      ),
    )
    .addSeparatorComponents(sep())
    .addTextDisplayComponents(text(`### 👁️ Vista previa\n${lines}`))
    .addSeparatorComponents(sep())
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('stock:add').setLabel('Añadir item').setEmoji('➕').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('stock:publish').setLabel('Publicar / Actualizar').setEmoji('📤').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('stock:refresh').setLabel('Refrescar').setEmoji('🔄').setStyle(ButtonStyle.Secondary),
      ),
    );

  if (items.length) {
    container.addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('stock:remove')
          .setPlaceholder('🗑️ Quitar un item')
          .addOptions(
            items.slice(0, 25).map((i) => ({
              label: i.name.slice(0, 100),
              description: `${i.invites} INV`,
              value: String(i.id),
            })),
          ),
      ),
    );
  }

  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      new ChannelSelectMenuBuilder()
        .setCustomId('stock:channel')
        .setPlaceholder('📍 Elegir canal donde se publica el stock')
        .setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        .setMinValues(1)
        .setMaxValues(1),
    ),
  );

  return v2([container]);
}

/* ---------- Publicar ---------- */

async function publish(guild) {
  const channel = await config.channelFor(guild, 'stock');
  if (!channel) throw new Error('Primero elige el canal de stock en el menú del panel (o usa `.config stock #canal`).');
  const perms = channel.permissionsFor(guild.members.me);
  if (!perms || !perms.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages])) {
    throw new Error(`No tengo permiso para escribir en <#${channel.id}>.`);
  }

  const items = await db.getStockItems(guild.id);
  const payload = await messagePayload(guild, items, channel.id);

  const ref = await config.get(guild.id, 'stock_msg');
  if (ref) {
    const [chId, msgId] = ref.split(':');
    if (chId === channel.id) {
      const existing = await channel.messages.fetch(msgId).catch(() => null);
      if (existing) {
        await existing.edit({ components: payload.components, flags: MessageFlags.IsComponentsV2 });
        return { channel, message: existing, edited: true };
      }
    }
  }
  const sent = await channel.send(payload);
  await config.set(guild.id, 'stock_msg', `${channel.id}:${sent.id}`);
  return { channel, message: sent, edited: false };
}

/* ---------- Interacciones ---------- */

async function refresh(interaction, message) {
  if (interaction.isModalSubmit() && !interaction.isFromMessage()) {
    return interaction.reply(ephemeral(message));
  }
  await interaction.deferUpdate();
  await interaction.editReply(await buildPanel(interaction.guild));
  if (message) await interaction.followUp(ephemeral(message));
  return null;
}

function addItemModal() {
  const field = (id, label, style, required, max, placeholder) =>
    new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId(id)
        .setLabel(label)
        .setStyle(style)
        .setRequired(required)
        .setMaxLength(max)
        .setPlaceholder(placeholder),
    );
  return new ModalBuilder()
    .setCustomId('stock:m_add')
    .setTitle('Añadir item al stock')
    .addComponents(
      field('emoji', 'Emoji al inicio (opcional)', TextInputStyle.Short, false, 60, '👾  o  <:nombre:123456789012345678>'),
      field('name', 'Nombre del item', TextInputStyle.Short, true, 50, 'Soul King'),
      field('invites', 'Invitaciones para reclamar', TextInputStyle.Short, true, 5, '3'),
    );
}

async function handle(interaction) {
  const guild = interaction.guild;
  const id = interaction.customId;

  if (interaction.isButton()) {
    if (id === 'stock:add') return interaction.showModal(addItemModal());
    if (id === 'stock:refresh') return refresh(interaction, null);
    if (id === 'stock:publish') {
      await interaction.deferUpdate();
      try {
        const result = await publish(guild);
        await interaction.editReply(await buildPanel(guild));
        const url = `${channelUrl(guild.id, result.channel.id)}/${result.message.id}`;
        return interaction.followUp(
          ephemeral(`${EMOJI.verify} Stock ${result.edited ? 'actualizado' : 'publicado'} en <#${result.channel.id}>.\n${url}`),
        );
      } catch (err) {
        await config.logError(guild.id, 'stock', err.message);
        return interaction.followUp(ephemeral(`${EMOJI.cross} ${err.message}`));
      }
    }
  }

  if (interaction.isStringSelectMenu() && id === 'stock:remove') {
    const removed = await db.removeStockItem(guild.id, Number(interaction.values[0]));
    return refresh(interaction, removed ? `${EMOJI.verify} Item eliminado.` : `${EMOJI.cross} Ese item ya no existe.`);
  }

  if (interaction.isChannelSelectMenu() && id === 'stock:channel') {
    const picked = interaction.channels.first();
    await config.set(guild.id, 'stock', picked.id);
    return refresh(interaction, `${EMOJI.verify} El stock se publicará en <#${picked.id}>.`);
  }

  if (interaction.isModalSubmit() && id === 'stock:m_add') {
    const emoji = clean(interaction.fields.getTextInputValue('emoji'));
    const name = clean(interaction.fields.getTextInputValue('name'));
    const invites = Number.parseInt(interaction.fields.getTextInputValue('invites'), 10);
    if (!name) return interaction.reply(ephemeral(`${EMOJI.cross} Escribe el nombre del item.`));
    if (!Number.isInteger(invites) || invites < 1 || invites > 99999) {
      return interaction.reply(ephemeral(`${EMOJI.cross} Las invitaciones deben ser un número mayor que 0.`));
    }
    const count = (await db.getStockItems(guild.id)).length;
    if (count >= MAX_ITEMS) {
      return interaction.reply(ephemeral(`${EMOJI.cross} Máximo ${MAX_ITEMS} items. Quita alguno primero.`));
    }
    await db.addStockItem(guild.id, emoji, name, invites);
    return refresh(interaction, `${EMOJI.verify} Agregado: ${formatItem({ emoji, name, invites })}\nPulsa **Publicar / Actualizar** para verlo en el canal.`);
  }

  return null;
}

module.exports = { buildPanel, handle, publish, messagePayload };
