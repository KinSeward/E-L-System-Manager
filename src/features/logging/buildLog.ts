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
import { BuildLog, LogAssistant } from '../../lib/database/models';
import { type GuildCommandInteraction, sendToChannel } from '../../lib/discord';
import {
  assistantsFromOptions,
  assistantsText,
  getBuildTier,
  extraAttachments,
  isImage,
  REWARD_TEXT_ID,
  reviewButtons,
  rewardText,
  saveAssistants,
} from '../../lib/reviews/logReview';
import { FOOTER_TEXT } from '../../lib/embeds';
import { recordEvent } from '../../lib/events';

/** /logging build-log: records a pending BuildLog and posts it to the build log review channel. */
export async function buildlog(interaction: GuildCommandInteraction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const mapScreenshot = interaction.options.getAttachment('map-screenshot', true);
  const buildPicture = interaction.options.getAttachment('build-picture', true);
  const extraPictures = extraAttachments(interaction, 'build-picture');
  if (![mapScreenshot, buildPicture, ...extraPictures].every(isImage)) {
    await interaction.editReply('The map screenshot and all build pictures must be images.');
    return;
  }

  const user = interaction.user;
  const tier = getBuildTier(interaction.options.getString('build-size', true));
  if (!tier) {
    await interaction.editReply('That build size is not valid. Please pick one from the list.');
    return;
  }
  const location = interaction.options.getString('location', true);
  const furtherinf = interaction.options.getString('further-information') || 'No further information provided';
  const assistants = assistantsFromOptions(interaction);
  const keyId = uuidv4();

  await BuildLog.create({ keyId, userId: user.id, amount: tier.reward });
  await saveAssistants(keyId, assistants);

  const container = new ContainerBuilder()
    .setAccentColor(0xa77a2a)
    .addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(
          new TextDisplayBuilder().setContent('## Build Log Submitted'),
          new TextDisplayBuilder().setContent(`Action performed by <@${user.id}>`),
          new TextDisplayBuilder().setContent(`**Build Size**\n${tier.name}`),
        )
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(user.displayAvatarURL({ size: 128 })).setDescription(user.id)),
    )
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`**Location**\n${location}`),
      new TextDisplayBuilder().setContent(`**Duty Assistants**\n${assistantsText(assistants)}`),
      new TextDisplayBuilder().setContent(`**Further Information**\n${furtherinf}`),
      new TextDisplayBuilder().setContent(rewardText(tier.reward)).setId(REWARD_TEXT_ID),
    )
    .addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder().setURL(mapScreenshot.url).setDescription('Map screenshot'),
        new MediaGalleryItemBuilder().setURL(buildPicture.url).setDescription('Build picture'),
        ...extraPictures.map((a, i) => new MediaGalleryItemBuilder().setURL(a.url).setDescription(`Build picture ${i + 2}`)),
      ),
    )
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${FOOTER_TEXT}`))
    .addActionRowComponents(reviewButtons('buildlog', keyId));

  let messageId: string;
  try {
    const message = await sendToChannel(interaction.guild, CHANNELS.BUILD_LOG_REVIEW, {
      components: [container],
      flags: MessageFlags.IsComponentsV2,
    });
    messageId = message.id;
  } catch (error) {
    console.error('Failed to post build log for review', error);
    await BuildLog.destroy({ where: { keyId } });
    await LogAssistant.destroy({ where: { keyId } });
    await interaction.editReply('Your build log could not be posted for review. Please try again later.').catch(() => {});
    return;
  }
  await recordEvent('log_submitted', {
    actorId: user.id,
    subjectId: user.id,
    amount: tier.reward,
    refId: keyId,
    meta: { logType: 'build', tier: tier.name, assistants: assistants.length, channelId: CHANNELS.BUILD_LOG_REVIEW, messageId },
  });
  await interaction.editReply('Build Log Submitted.').catch(() => console.log('Bot timed out'));
}
