// Ported from esmBot commands/message/select-image.js and src/utils/rerunprompt.ts
// (esmBot is MIT licensed, see THIRD_PARTY_NOTICES.md).
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  MessageFlags,
  type Message,
  type MessageContextMenuCommandInteraction,
} from 'discord.js';
import { pendingCommands, selectedImages, type MediaMeta, type PendingCommand } from '../../lib/media/collections';
import mediaDetect from '../../lib/media/detect';
import { request } from '../../lib/media/request';
import { format, imageStrings } from '../../lib/media/strings';

/** How long the "Run ... with image" button stays clickable. */
const RERUN_TIMEOUT = 120000;

function rerunButton(name: string) {
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setStyle(ButtonStyle.Primary)
        .setCustomId('rerun')
        .setLabel(format(imageStrings.rerun, { command: name })),
    ),
  ];
}

function awaitRerun(interaction: MessageContextMenuCommandInteraction, message: Message, command: PendingCommand) {
  const collector = message.createMessageComponentCollector({ componentType: ComponentType.Button, time: RERUN_TIMEOUT });
  let clicked = false;
  collector.on('collect', async (click) => {
    if (clicked || click.customId !== 'rerun') return;
    clicked = true;
    collector.stop();
    try {
      await click.update({ content: format(imageStrings.rerunning, { command: command.cmdName }), components: [] });
    } catch (e) {
      console.warn(`Failed to update re-run prompt: ${e}`);
    }
    command.rerun().catch((e) => console.error(`Failed to re-run command ${command.cmdName}`, e));
  });
  collector.once('end', async () => {
    if (clicked) return;
    try {
      await interaction.editReply({ components: [] });
    } catch (e) {
      console.warn(`Failed to remove re-run button: ${e}`);
    }
  });
}

async function findImage(interaction: MessageContextMenuCommandInteraction) {
  const mediaArr = await mediaDetect(interaction.client, interaction.appPermissions, interaction.targetMessage, undefined, true).catch(
    (e: Error) => {
      if (e.name === 'AbortError' || e.name === 'TimeoutError') return imageStrings.timeout;
      throw e;
    },
  );
  if (typeof mediaArr === 'string') return mediaArr;
  if (mediaArr.length === 0) return imageStrings.couldNotFind;

  let final: MediaMeta | undefined;
  for (const media of mediaArr) {
    const type = await request(new URL(media.path), ['image'], true).catch(() => {});
    if (type) {
      final = media;
      break;
    }
  }
  if (!final) return imageStrings.couldNotFind;

  selectedImages.set(interaction.user.id, final);
  const pending = pendingCommands.get(interaction.user.id);
  if (!pending) return imageStrings.selected;
  return { content: imageStrings.selected, pending };
}

export async function selectImage(interaction: MessageContextMenuCommandInteraction) {
  try {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const result = await findImage(interaction);
    if (typeof result === 'string') {
      await interaction.editReply({ content: result });
      return;
    }

    const res = await interaction.editReply({ content: result.content, components: rerunButton(result.pending.cmdName) });
    pendingCommands.delete(interaction.user.id);
    awaitRerun(interaction, res, result.pending);
  } catch (error) {
    console.error('Failed to handle Select Image', error);
    const content = 'An error occurred while processing this command. Please try again later.';
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply({ content, components: [] }).catch(() => {});
    } else {
      await interaction.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => {});
    }
  }
}
