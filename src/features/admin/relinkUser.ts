import {
  ContainerBuilder,
  MessageFlags,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
  ThumbnailBuilder,
  type User,
} from 'discord.js';
import { Op, UniqueConstraintError } from 'sequelize';
import { CHANNELS } from '../../lib/constants';
import { sequelize } from '../../lib/database/connections';
import { Suspended, TraineeTicker, UserData } from '../../lib/database/models';
import { type GuildCommandInteraction, sendToChannel } from '../../lib/discord';
import { EL_COLOR, FOOTER_TEXT } from '../../lib/embeds';
import { recordEvent } from '../../lib/events';
import { claimLegacyTokens } from '../../lib/legacyTokens';
import { getRobloxUser, getRobloxUserByName } from '../../lib/roblox';
import { clearUnverifiedRole } from '../../lib/verifyDrive';
import { syncMemberRoles } from '../user/update';

//--relinkUser

const OLD_ACCOUNT_NOTE = `-# The old Roblox account's group rank was not changed; handle it by hand if needed.`;

/** Resolves a username or numeric ID to an existing Roblox account, or null if there is none. */
async function resolveRobloxAccount(input: string): Promise<{ id: string; name: string } | null> {
  const trimmed = input.trim();
  if (/^\d+$/.test(trimmed)) {
    // getRobloxUser throws on unknown IDs (404), which counts as "not found" here.
    return getRobloxUser(trimmed).then(
      (user) => ({ id: user.id, name: user.name }),
      () => null,
    );
  }
  return getRobloxUserByName(trimmed);
}

/** A plain E&L container holding one block of text, for the admin's ephemeral replies. */
function textContainer(text: string) {
  return new ContainerBuilder().setAccentColor(EL_COLOR).addTextDisplayComponents(new TextDisplayBuilder().setContent(text));
}

/** The record posted to the transactions channel: title and actor beside the member's avatar, then the details. */
function logContainer(title: string, actorId: string, target: User, fields: [string, string][]) {
  return new ContainerBuilder()
    .setAccentColor(EL_COLOR)
    .addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(
          new TextDisplayBuilder().setContent(`### ${title}`),
          new TextDisplayBuilder().setContent(`Action performed by <@${actorId}>`),
        )
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(target.displayAvatarURL({ size: 128 })).setDescription(target.id)),
    )
    .addTextDisplayComponents(...fields.map(([name, value]) => new TextDisplayBuilder().setContent(`**${name}**\n${value}`)))
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${FOOTER_TEXT} • <t:${Math.floor(Date.now() / 1000)}:f>`));
}

export async function relinkUser(interaction: GuildCommandInteraction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2 });
  // The reply is Components V2, so every answer is a container rather than `content`.
  const reply = (container: ContainerBuilder) =>
    interaction.editReply({ components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
  const say = (text: string) => reply(textContainer(text));
  const postLog = (container: ContainerBuilder) =>
    sendToChannel(interaction.guild, CHANNELS.TRANSACTIONS, {
      components: [container],
      flags: MessageFlags.IsComponentsV2,
      allowedMentions: { parse: [] },
    }).catch((err) => console.error(`Failed to post relink log: ${err}`));

  const target = interaction.options.getUser('user', true);
  const robloxInput = interaction.options.getString('roblox');
  const force = interaction.options.getBoolean('force') ?? false;
  const reason = interaction.options.getString('reason') ?? 'No reason given';

  if (await Suspended.findByPk(target.id)) {
    return say(`<@${target.id}> is suspended. Unsuspend them before changing their Roblox account.`);
  }

  const [db] = await UserData.findOrCreate({ where: { userId: target.id } });
  const oldRobloxId = db.robloxId;
  const oldName = oldRobloxId
    ? await getRobloxUser(oldRobloxId).then(
        (u) => u.name,
        () => null,
      )
    : null;
  const describe = (id: string | null, name: string | null) => (id ? `${name ?? 'Unknown'} (\`${id}\`)` : 'None');

  // UNLINK
  if (!robloxInput) {
    if (oldRobloxId === null) return say(`<@${target.id}> has no linked Roblox account.`);
    await UserData.update({ robloxId: null }, { where: { userId: target.id } });
    void recordEvent('member_relinked', {
      actorId: interaction.user.id,
      subjectId: target.id,
      refId: null,
      meta: { oldRobloxId, newRobloxId: null, forced: false, movedFrom: null, reason },
    });
    await postLog(
      logContainer(`Roblox Link Cleared: ${target.displayName}`, interaction.user.id, target, [
        ['Member', `<@${target.id}>`],
        ['Old account', describe(oldRobloxId, oldName)],
        ['Reason', reason],
      ]),
    );
    return say(
      [
        `### Roblox link cleared`,
        `Cleared <@${target.id}>'s link to ${describe(oldRobloxId, oldName)}. They can press **Verify** to link their new account.`,
        OLD_ACCOUNT_NOTE,
      ].join('\n'),
    );
  }

  // SET
  let account: { id: string; name: string } | null;
  try {
    account = await resolveRobloxAccount(robloxInput);
  } catch (err) {
    console.error(`Failed to look up Roblox account "${robloxInput}": ${err}`);
    return say(`Could not reach Roblox to look up \`${robloxInput}\`. Try again in a moment.`);
  }
  if (!account) return say(`No Roblox account found for \`${robloxInput}\`.`);
  if (account.id === oldRobloxId) return say(`<@${target.id}> is already linked to ${describe(account.id, account.name)}.`);

  const holder = await UserData.findOne({ where: { robloxId: account.id, userId: { [Op.ne]: target.id } } });
  if (holder && !force) {
    return say(
      `${describe(account.id, account.name)} is already linked to <@${holder.userId}>. Rerun with \`force:true\` to move it to <@${target.id}>.`,
    );
  }
  const movedFrom = holder?.userId ?? null;

  try {
    await sequelize.transaction(async (transaction) => {
      if (movedFrom) await UserData.update({ robloxId: null }, { where: { userId: movedFrom }, transaction });
      await UserData.update({ robloxId: account.id }, { where: { userId: target.id }, transaction });
      await TraineeTicker.update({ robloxId: account.id }, { where: { userId: target.id }, transaction });
    });
  } catch (err) {
    if (err instanceof UniqueConstraintError) {
      return say(`${describe(account.id, account.name)} was just linked to another member. Run the command again.`);
    }
    throw err;
  }

  void recordEvent('member_relinked', {
    actorId: interaction.user.id,
    subjectId: target.id,
    refId: account.id,
    meta: { oldRobloxId, newRobloxId: account.id, forced: movedFrom !== null, movedFrom, reason },
  });

  const carriedOver = await claimLegacyTokens(target.id, account.id).catch((err) => {
    console.error(`Failed to claim legacy tokens for ${target.id} (Roblox ${account.id}): ${err}`);
    return 0;
  });
  await clearUnverifiedRole(interaction.guild, target.id);
  const synced = await syncMemberRoles(interaction.guild, target.id, account.id).catch((err) => {
    console.error(`Failed to sync roles for ${target.id} after relinking: ${err}`);
    return null;
  });

  const logFields: [string, string][] = [
    ['Member', `<@${target.id}>`],
    ['Old account', describe(oldRobloxId, oldName)],
    ['New account', describe(account.id, account.name)],
  ];
  if (movedFrom) logFields.push(['Moved from', `<@${movedFrom}> (forced)`]);
  logFields.push(['Reason', reason]);
  await postLog(logContainer(`Roblox Account Changed: ${target.displayName}`, interaction.user.id, target, logFields));

  const roleList = (roles: { id: string }[]) => (roles.length ? roles.map((role) => `<@&${role.id}>`).join(', ') : 'None');
  const lines = [
    `### Roblox account changed`,
    `Linked <@${target.id}> to ${describe(account.id, account.name)} (was ${describe(oldRobloxId, oldName)}).`,
  ];
  if (movedFrom) lines.push(`The link was removed from <@${movedFrom}>.`);
  lines.push(``);
  if (synced) {
    lines.push(`**Added roles:** ${roleList(synced.added)}`, `**Removed roles:** ${roleList(synced.removed)}`);
    if (!synced.meetsMainRank) lines.push(`They are below Intern in the main group, so they have no rank roles yet.`);
  } else {
    lines.push(`Their roles could not be updated; run \`/user update\` for them.`);
  }
  if (carriedOver > 0) lines.push(`${carriedOver} tokens from the old spreadsheet were added to their balance.`);
  if (oldRobloxId) lines.push(OLD_ACCOUNT_NOTE);
  return say(lines.join('\n'));
}
