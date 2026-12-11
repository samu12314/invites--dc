const {
  ContainerBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  RoleSelectMenuBuilder,
  StringSelectMenuBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  MessageFlags,
} = require('discord.js');
const db = require('./db');
const tracker = require('./tracker');
const { EMOJI, COLORS, text, sep, v2, isAdmin, parseId } = require('./ui');

async function buildPanel(guild) {
  const cfg = await db.getConfig(guild.id);
  const rewards = await db.getRewards(guild.id);
  const rewardsText = rewards.length
    ? rewards.map((r) => `• **${r.invites}** invitaciones válidas → <@&${r.roleId}>`).join('\n')
    : '_Sin roles de recompensa configurados._';

  const container = new ContainerBuilder()
    .setAccentColor(COLORS.main)
    .addTextDisplayComponents(
      text('## ⚙️ Panel del Sistema de Invitaciones'),
      text(
        `**⏳ Antigüedad mínima anti-fake:** ${cfg.fakeDays} días (≈ ${Math.round(cfg.fakeDays / 30)} meses)\n` +
          `**🎁 Roles de recompensa:**\n${rewardsText}`,
      ),
    )
    .addSeparatorComponents(sep())
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('panel:fakedays').setLabel('Días anti-fake').setEmoji('⏳').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('panel:adjust').setLabel('Ajustar invites').setEmoji('➕').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('panel:reset').setLabel('Resetear usuario').setEmoji('♻️').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId('panel:refresh').setLabel('Actualizar').setEmoji('🔄').setStyle(ButtonStyle.Secondary),
      ),
    )
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new RoleSelectMenuBuilder()
          .setCustomId('panel:rr_add')
          .setPlaceholder('🎁 Agregar o editar un rol de recompensa')
          .setMinValues(1)
          .setMaxValues(1),
      ),
    );

  if (rewards.length) {
    container.addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('panel:rr_remove')
          .setPlaceholder('🗑️ Quitar un rol de recompensa')
          .addOptions(
            rewards.slice(0, 25).map((r) => ({
              label: `${r.invites} invitaciones`,
              description: (guild.roles.cache.get(r.roleId)?.name || `Rol ${r.roleId}`).slice(0, 100),
              value: r.roleId,
            })),
          ),
      ),
    );
  }

  container.addTextDisplayComponents(text('-# Solo administradores y el owner del bot pueden usar este panel.'));
  return v2([container]);
}

function makeModal(customId, title, inputs) {
  const modal = new ModalBuilder().setCustomId(customId).setTitle(title.slice(0, 45));
  for (const input of inputs) {
    const field = new TextInputBuilder()
      .setCustomId(input.id)
      .setLabel(input.label.slice(0, 45))
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setMaxLength(input.max || 30);
    if (input.placeholder) field.setPlaceholder(input.placeholder);
    if (input.value) field.setValue(input.value);
    modal.addComponents(new ActionRowBuilder().addComponents(field));
  }
  return modal;
}

const ephemeral = (content) => ({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });

async function refresh(interaction, message) {
  if (interaction.isModalSubmit() && !interaction.isFromMessage()) {
    return interaction.reply(ephemeral(message));
  }
  await interaction.deferUpdate();
  await interaction.editReply(await buildPanel(interaction.guild));
  await interaction.followUp(ephemeral(message));
}

async function handle(interaction) {
  if (!isAdmin(interaction.memberPermissions, interaction.user.id)) {
    return interaction.reply(ephemeral(`${EMOJI.cross} Solo los administradores pueden usar este panel.`));
  }
  const guild = interaction.guild;
  const id = interaction.customId;

  if (interaction.isButton()) {
    if (id === 'panel:fakedays') {
      const cfg = await db.getConfig(guild.id);
      return interaction.showModal(
        makeModal('panel:m_fakedays', 'Antigüedad mínima anti-fake', [
          { id: 'days', label: 'Días mínimos (ej. 90 = 3 meses)', placeholder: '90', value: String(cfg.fakeDays), max: 4 },
        ]),
      );
    }
    if (id === 'panel:adjust') {
      return interaction.showModal(
        makeModal('panel:m_adjust', 'Ajustar invitaciones', [
          { id: 'user', label: 'ID o mención del usuario', placeholder: '123456789012345678', max: 40 },
          { id: 'amount', label: 'Cantidad (+ suma, - resta)', placeholder: '5 o -2', max: 7 },
        ]),
      );
    }
    if (id === 'panel:reset') {
      return interaction.showModal(
        makeModal('panel:m_reset', 'Resetear invitaciones', [
          { id: 'user', label: 'ID o mención del usuario', placeholder: '123456789012345678', max: 40 },
        ]),
      );
    }
    if (id === 'panel:refresh') {
      await interaction.deferUpdate();
      return interaction.editReply(await buildPanel(guild));
    }
  }

  if (interaction.isRoleSelectMenu() && id === 'panel:rr_add') {
    const roleId = interaction.values[0];
    const role = guild.roles.cache.get(roleId);
    const problem = tracker.roleProblem(guild, role);
    if (problem) return interaction.reply(ephemeral(`${EMOJI.cross} ${problem}`));
    return interaction.showModal(
      makeModal(`panel:m_rr:${role.id}`, 'Rol de recompensa', [
        { id: 'count', label: `Invitaciones para ${role.name}`, placeholder: '3', max: 5 },
      ]),
    );
  }

  if (interaction.isStringSelectMenu() && id === 'panel:rr_remove') {
    const roleId = interaction.values[0];
    await db.removeReward(guild.id, roleId);
    return refresh(interaction, `${EMOJI.verify} Recompensa de <@&${roleId}> eliminada.`);
  }

  if (interaction.isModalSubmit()) {
    if (id === 'panel:m_fakedays') {
      const days = Number.parseInt(interaction.fields.getTextInputValue('days'), 10);
      if (!Number.isInteger(days) || days < 0 || days > 3650) {
        return interaction.reply(ephemeral(`${EMOJI.cross} Escribe un número de días entre 0 y 3650.`));
      }
      await db.setFakeDays(guild.id, days);
      return refresh(interaction, `${EMOJI.verify} Antigüedad mínima actualizada a **${days} días**. Aplica a las nuevas entradas.`);
    }

    if (id === 'panel:m_adjust') {
      const userId = parseId(interaction.fields.getTextInputValue('user'));
      const amount = Number.parseInt(interaction.fields.getTextInputValue('amount'), 10);
      if (!userId) return interaction.reply(ephemeral(`${EMOJI.cross} ID de usuario no válido.`));
      if (!Number.isInteger(amount) || amount === 0 || Math.abs(amount) > 100000) {
        return interaction.reply(ephemeral(`${EMOJI.cross} La cantidad debe ser un número distinto de 0 (ej. 5 o -2).`));
      }
      await db.addBonus(guild.id, userId, amount);
      tracker.queueSync(guild, userId);
      const stats = await db.getStats(guild.id, userId);
      return refresh(
        interaction,
        `${EMOJI.verify} <@${userId}> ${amount > 0 ? 'recibió' : 'perdió'} **${Math.abs(amount)}** invitaciones. Válidas ahora: **${stats.validTotal}**.`,
      );
    }

    if (id === 'panel:m_reset') {
      const userId = parseId(interaction.fields.getTextInputValue('user'));
      if (!userId) return interaction.reply(ephemeral(`${EMOJI.cross} ID de usuario no válido.`));
      await db.resetUser(guild.id, userId);
      tracker.queueSync(guild, userId);
      return refresh(interaction, `${EMOJI.verify} Invitaciones de <@${userId}> reseteadas a **0**.`);
    }

    if (id.startsWith('panel:m_rr:')) {
      const roleId = id.split(':')[2];
      const count = Number.parseInt(interaction.fields.getTextInputValue('count'), 10);
      if (!Number.isInteger(count) || count < 1 || count > 100000) {
        return interaction.reply(ephemeral(`${EMOJI.cross} La cantidad debe ser un número mayor que 0.`));
      }
      await db.setReward(guild.id, roleId, count);
      tracker.resyncAll(guild);
      return refresh(
        interaction,
        `${EMOJI.verify} <@&${roleId}> se entregará con **${count}** invitaciones válidas. Revisando a los usuarios actuales en segundo plano...`,
      );
    }
  }

  return null;
}

module.exports = { buildPanel, handle };
