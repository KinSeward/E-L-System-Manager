import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
  ThumbnailBuilder,
} from 'discord.js';
import { GROUP_ICON_URL } from '../../lib/constants';
import { UserData } from '../../lib/database/models';
import { type GuildRepliableInteraction } from '../../lib/discord';
import { createLinkSession, getVerifyConfig } from '../../lib/verifyService';
import { clearUnverifiedRole } from '../../lib/verifyDrive';
import { syncMemberRoles, syncResultContainer } from '../user/update';
import { editStatus, statusContainer, trackPendingVerification } from './applyLink';

// One-click verification, in the style of Bloxlink and RoVer. Runs from /logging verify and the panel's Verify button.
// - Already linked: the member's nickname and rank roles are synced straight away.
// - Not linked: the member approves once on Roblox through Callisto Verify (verify.callistoinnovations.com), which
//   tells the bot; applyLink.ts then links the account, syncs their roles and edits this ephemeral reply.
export async function verify(interaction: GuildRepliableInteraction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2 });
  const playerProfile = interaction.user;
  // Looked up, not created: a row is only made when the member actually links (in applyLink.ts), so abandoned attempts leave nothing behind.
  const db = await UserData.findByPk(playerProfile.id);
  if (db?.robloxId != null) {
    await editStatus(interaction, statusContainer(`<a:loading:1361778653788110979> Updating your roles...`));
    try {
      await clearUnverifiedRole(interaction.guild, playerProfile.id);
      const result = await syncMemberRoles(interaction.guild, playerProfile.id, db.robloxId);
      await editStatus(interaction, syncResultContainer(result));
    } catch (err) {
      // Without this, a failed sync would leave the "Updating your roles..." message on screen forever.
      console.error(`Failed to sync roles for ${playerProfile.id}: ${err}`);
      await editStatus(interaction, statusContainer(`Something went wrong updating your roles. Press **Verify** to try again, or contact a manager.`));
    }
    return;
  }

  if (!getVerifyConfig()) {
    await editStatus(interaction, statusContainer(`Verification is not set up on this bot yet. Please contact a manager.`));
    return;
  }
  // Callisto Verify does the Roblox side and reports back through POST /hooks/verify, where applyVerifyEvent links
  // the account, syncs roles and edits this message. No second button press is needed.
  let session;
  try {
    session = await createLinkSession(playerProfile.id, { guildId: interaction.guildId });
  } catch (err) {
    console.error(`Failed to start verification for ${playerProfile.id}: ${err}`);
    await editStatus(interaction, statusContainer(`Verification is unavailable right now. Please try again in a few minutes, or contact a manager.`));
    return;
  }
  const expiresAt = new Date(session.expiresAt);
  trackPendingVerification(session.state, interaction, expiresAt);
  const url = session.url;

  const minutes = Math.max(1, Math.round((expiresAt.getTime() - Date.now()) / 60000));
  const container = new ContainerBuilder()
    .setAccentColor(0xa77a2a)
    .addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(
          new TextDisplayBuilder().setContent(`## Verify your account`),
          new TextDisplayBuilder().setContent(
            `Press the button below and approve the request on Roblox. Your roles will be applied automatically, and this message will update when you're done.`,
          ),
        )
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(GROUP_ICON_URL).setDescription(`Verification`)),
    )
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`This link expires in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`))
    .addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setLabel(`Verify with Roblox`).setStyle(ButtonStyle.Link).setURL(url),
      ),
    );

  await editStatus(interaction, container);
}