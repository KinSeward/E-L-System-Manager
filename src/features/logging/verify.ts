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
import { createRobloxOAuthAttempt, getRobloxOAuthConfig } from '../../lib/robloxOAuth';
import { clearUnverifiedRole } from '../../lib/verifyDrive';
import { syncMemberRoles, syncResultContainer } from '../user/update';
import { editStatus, statusContainer, trackPendingVerification, verificationLifetimeMs } from './applyLink';

// One-click verification, in the style of Bloxlink and RoVer. Runs from /logging verify and the panel's Verify button.
// - Already linked: the member's nickname and rank roles are synced straight away.
// - Not linked, or relinking: the member approves the bot's Roblox OAuth app; only a successful callback changes the
//   saved Roblox ID.
export async function verify(interaction: GuildRepliableInteraction) {
  await runVerification(interaction, false);
}

export async function relink(interaction: GuildRepliableInteraction) {
  await runVerification(interaction, true);
}

async function runVerification(interaction: GuildRepliableInteraction, forceRelink: boolean) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2 });
  const playerProfile = interaction.user;
  // Looked up, not created: a row is only made when the member actually links (in applyLink.ts), so abandoned attempts leave nothing behind.
  const db = await UserData.findByPk(playerProfile.id);
  if (!forceRelink && db?.robloxId != null) {
    await editStatus(interaction, statusContainer(`<a:loading:1361778653788110979> Updating your roles...`));
    try {
      await clearUnverifiedRole(interaction.guild, playerProfile.id);
      const result = await syncMemberRoles(interaction.guild, playerProfile.id, db.robloxId);
      await editStatus(interaction, syncResultContainer(result, `To change your linked account, use **/logging relink**.`));
    } catch (err) {
      // Without this, a failed sync would leave the "Updating your roles..." message on screen forever.
      console.error(`Failed to sync roles for ${playerProfile.id}: ${err}`);
      await editStatus(
        interaction,
        statusContainer(`Something went wrong updating your roles. Press **Verify** to try again, or contact a manager.`),
      );
    }
    return;
  }

  const config = getRobloxOAuthConfig();
  if (!config) {
    await editStatus(interaction, statusContainer(`Roblox account linking is not set up on this bot yet. Please contact a manager.`));
    return;
  }
  const attempt = createRobloxOAuthAttempt(config);
  const expiresAt = new Date(Date.now() + verificationLifetimeMs);
  const hasExistingLink = db?.robloxId != null;
  trackPendingVerification(attempt.state, attempt.codeVerifier, interaction, expiresAt, hasExistingLink);
  const minutes = Math.max(1, Math.round(verificationLifetimeMs / 60000));
  const title = hasExistingLink ? `Relink your account` : `Verify your account`;
  const linkNotice = hasExistingLink ? `Your current Roblox account stays linked unless this new verification succeeds. ` : ``;
  const container = new ContainerBuilder()
    .setAccentColor(0xa77a2a)
    .addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(
          new TextDisplayBuilder().setContent(`## ${title}`),
          new TextDisplayBuilder().setContent(
            `${linkNotice}Press the button below and approve the request on Roblox. We receive your Roblox user ID and username, but never your password. Your roles will be applied automatically, and this message will update when you're done.`,
          ),
        )
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(GROUP_ICON_URL).setDescription(`Verification`)),
    )
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`This link expires in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`),
    )
    .addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setLabel(`Verify with Roblox`).setStyle(ButtonStyle.Link).setURL(attempt.url),
      ),
    );

  await editStatus(interaction, container);
}
