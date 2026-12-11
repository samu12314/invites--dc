const config = require('./config');

/**
 * Cuando alguien entra al servidor, el bot manda el mensaje configurado con
 * `,pingcreate`, le hace ping, y lo borra pasados los segundos de `,pingtime`.
 */
async function onJoin(member) {
  if (member.user.bot) return;
  const guild = member.guild;

  if ((await config.get(guild.id, 'ping_on')) !== '1') return;
  const template = await config.get(guild.id, 'ping_text');
  if (!template) return;

  const channel = await config.channelFor(guild, 'pingcanal');
  if (!channel) return;

  const seconds = Number.parseInt(await config.get(guild.id, 'ping_time'), 10) || 0;
  const mention = `<@${member.id}>`;
  const content = /@user/i.test(template) ? template.replace(/@user/gi, mention) : `${mention} ${template}`;

  try {
    const sent = await channel.send({
      content: content.slice(0, 2000),
      allowedMentions: { users: [member.id] },
    });
    if (seconds > 0) setTimeout(() => sent.delete().catch(() => {}), seconds * 1000);
  } catch (err) {
    await config.logError(guild.id, 'pingcanal', `No pude enviar el ping en <#${channel.id}>: ${err.message}`);
  }
}

module.exports = { onJoin };
