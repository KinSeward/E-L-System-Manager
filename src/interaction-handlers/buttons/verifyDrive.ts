import { InteractionHandler, InteractionHandlerTypes } from '@sapphire/framework';
import { MessageFlags, type ButtonInteraction } from 'discord.js';
import { VerifyDrive } from '../../lib/database/models';
import { isAdmin, isDeveloper } from '../../lib/permissions';
import { VERIFY_DRIVE_BUTTONS, cancelVerifyDrive, executePurge, previewButtons } from '../../lib/verifyDrive';

type Action = 'confirm' | 'cancel';

/** Confirm / Cancel on the verification drive's deadline preview (see src/lib/verifyDrive.ts). */
export class VerifyDriveHandler extends InteractionHandler {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    if (!interaction.inCachedGuild()) return this.none();
    const [prefix, id] = interaction.customId.split(':');
    const driveId = Number(id);
    if (!Number.isInteger(driveId)) return this.none();
    if (prefix === VERIFY_DRIVE_BUTTONS.CONFIRM) return this.some({ action: 'confirm' as Action, driveId });
    if (prefix === VERIFY_DRIVE_BUTTONS.CANCEL) return this.some({ action: 'cancel' as Action, driveId });
    return this.none();
  }

  public async run(interaction: ButtonInteraction<'cached'>, { action, driveId }: { action: Action; driveId: number }) {
    if (!isAdmin(interaction.member) && !isDeveloper(interaction.user.id)) {
      await interaction.reply({ content: 'Only admins can do this.', flags: MessageFlags.Ephemeral });
      return;
    }
    // Claiming the drive with a conditional update means a double click, or two admins at once, can only act once.
    const [claimed] = await VerifyDrive.update(
      { status: action === 'confirm' ? 'running' : 'cancelled' },
      { where: { id: driveId, status: 'awaiting_confirm' } },
    );
    if (claimed === 0) {
      await interaction.reply({
        content: 'This verification drive has already been confirmed or cancelled.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    const drive = await VerifyDrive.findByPk(driveId);
    if (!drive) return;

    if (action === 'cancel') {
      await cancelVerifyDrive(interaction.guild, drive);
      await interaction.update({
        content: `${interaction.message.content}\n\n**Cancelled by ${interaction.user}.** Nobody was removed.`,
        components: [],
        allowedMentions: { parse: [] },
      });
      return;
    }

    await interaction.update({
      content: `${interaction.message.content}\n\n**Confirmed by ${interaction.user}.** Removing members now...`,
      components: [],
      allowedMentions: { parse: [] },
    });
    try {
      const result = await executePurge(interaction.guild, drive);
      await interaction.editReply({
        content:
          `${interaction.message.content}\n\n**Confirmed by ${interaction.user}.** Removed roles from ${result.rolesRemoved} members and queued ${result.demoted} for manual Roblox removal after demotion to Suspended` +
          `${result.roleFailures.length + result.kickFailures.length ? ` (${result.roleFailures.length + result.kickFailures.length} failed, see the result message)` : ''}.`,
        allowedMentions: { parse: [] },
      });
    } catch (error) {
      console.error(`Verification drive purge failed`, error);
      // Put the drive back so the purge can be retried; it works the lists out again, so a retry is safe.
      await drive.update({ status: 'awaiting_confirm' }).catch(() => {});
      await interaction
        .editReply({
          content: `${interaction.message.content}\n\n**The removal failed partway through** (${error instanceof Error ? error.message : String(error)}). Press Confirm again to retry; it skips anyone already removed.`,
          components: [previewButtons(driveId)],
          allowedMentions: { parse: [] },
        })
        .catch(() => {});
    }
  }
}
