import {
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
  ThumbnailBuilder,
} from 'discord.js';
import { v4 as uuidv4 } from 'uuid';
import { CHANNELS } from '../../lib/constants';
import { LogAssistant, TokenLog } from '../../lib/database/models';
import { type GuildCommandInteraction, sendToChannel } from '../../lib/discord';
import { getDuty } from '../../lib/reviews/duties';
import {
  assistantsFromOptions,
  assistantsText,
  extraAttachments,
  isImage,
  REWARD_TEXT_ID,
  reviewButtons,
  rewardText,
  saveAssistants,
} from '../../lib/reviews/logReview';
import { FOOTER_TEXT } from '../../lib/embeds';
import { recordEvent } from '../../lib/events';

const NO_ATTACHMENT_IMAGE =
  'https://cdn.discordapp.com/attachments/1269336572428550165/1358726204781363340/image.png?ex=67f4e3e3&is=67f39263&hm=8e7e9db4956ed75beb86471e267129a8dd9a46f5f826403f3e04213ec2ff2266&';

/** /logging token-log: records a pending TokenLog and posts it for HR review (with buttons) and to the archive (without). */
export async function tokenlog(interaction: GuildCommandInteraction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const user = interaction.user;
  const furtherinf = interaction.options.getString('further-information') || 'No further information provided';
  const evidence = interaction.options.getString('evidence') || 'No link provided';
  const firstEvidence = interaction.options.getAttachment('attachment-evidence');
  const allEvidence = [...(firstEvidence ? [firstEvidence] : []), ...extraAttachments(interaction, 'attachment-evidence')];
  if (!allEvidence.every(isImage)) {
    await interaction.editReply('All evidence attachments must be images. Use the evidence link for videos.');
    return;
  }
  const evidenceUrls = allEvidence.length ? allEvidence.map((a) => a.url) : [NO_ATTACHMENT_IMAGE];
  const duty = interaction.options.getString('duty', true);
  const dutyName = getDuty(duty)?.name ?? 'Unknown';
  const reward = getDuty(duty)?.reward ?? 0;
  const assistants = assistantsFromOptions(interaction);
  const keyId = uuidv4();

  await TokenLog.create({ keyId, userId: user.id, duty });
  await saveAssistants(keyId, assistants);

  const buildContainer = () =>
    new ContainerBuilder()
      .setAccentColor(0xa77a2a)
      .addSectionComponents(
        new SectionBuilder()
          .addTextDisplayComponents(
            new TextDisplayBuilder().setContent('### Token Log Submitted'),
            new TextDisplayBuilder().setContent(`Action performed by <@${user.id}>\n`),
            new TextDisplayBuilder().setContent(`**Task Completed**\n${dutyName}`),
          )
          .setThumbnailAccessory(new ThumbnailBuilder().setURL(user.displayAvatarURL({ size: 128 })).setDescription(user.id)),
      )
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(`**Duty Assistants**\n${assistantsText(assistants)}`),
        new TextDisplayBuilder().setContent(`**Further Information**\n${furtherinf}`),
        new TextDisplayBuilder().setContent(`**Evidence**\n${evidence}`),
        new TextDisplayBuilder().setContent(rewardText(reward)).setId(REWARD_TEXT_ID),
      )
      .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small))
      .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(evidenceUrls.map((url) => new MediaGalleryItemBuilder().setURL(url))))
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${FOOTER_TEXT}`));

  let messageId: string;
  try {
    const message = await sendToChannel(interaction.guild, CHANNELS.TOKEN_LOG_REVIEW, {
      components: [buildContainer().addActionRowComponents(reviewButtons('tokenlog', keyId))],
      flags: MessageFlags.IsComponentsV2,
      allowedMentions: { parse: [] },
    });
    messageId = message.id;
  } catch (error) {
    console.error('Failed to post token log for review', error);
    await TokenLog.destroy({ where: { keyId } });
    await LogAssistant.destroy({ where: { keyId } });
    await interaction.editReply('Your token log could not be posted for review. Please try again later.').catch(() => {});
    return;
  }

  await recordEvent('log_submitted', {
    actorId: user.id,
    subjectId: user.id,
    amount: reward,
    refId: keyId,
    meta: { logType: 'token', duty, assistants: assistants.length, channelId: CHANNELS.TOKEN_LOG_REVIEW, messageId },
  });

  // The archive copy is for the record only; failing to post it should not undo the submission.
  // This has been edited out as a token logging channel is no longer required now that the actual token logs channel basically logs everything anyway.
  /*await sendToChannel(interaction.guild, CHANNELS.TOKEN_LOG_ARCHIVE, {
    components: [buildContainer().addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ID: ${keyId.replaceAll('-', '')}`))],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [] },
  }).catch((error) => console.error('Failed to post token log to archive', error));*/

  await interaction.editReply('Token Log Submitted.').catch(() => console.log('Bot timed out'));
}
