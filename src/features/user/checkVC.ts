import {
  ChannelType,
  ContainerBuilder,
  MessageFlags,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
  type VoiceBasedChannel,
} from 'discord.js';
import { UserData } from '../../lib/database/models';
import { type GuildCommandInteraction } from '../../lib/discord';
import { EL_COLOR, FOOTER_TEXT } from '../../lib/embeds';

//--checkVC

export const DEFAULT_VC_TOKEN_THRESHOLD = 200;

export interface VCMemberTokens {
  userId: string;
  tokens: number;
}

export interface VCTokenCheckResult {
  channel: VoiceBasedChannel;
  threshold: number;
  meetsThreshold: VCMemberTokens[];
  belowThreshold: VCMemberTokens[];
}

export async function getVCTokenLists(
  channel: VoiceBasedChannel,
  threshold: number = DEFAULT_VC_TOKEN_THRESHOLD,
): Promise<VCTokenCheckResult> {
  const memberIds = channel.members.filter((member) => !member.user.bot).map((member) => member.id);

  const rows = memberIds.length > 0 ? await UserData.findAll({ where: { userId: memberIds } }) : [];
  const tokensById = new Map(rows.map((row) => [row.userId, row.tokens]));

  const meetsThreshold: VCMemberTokens[] = [];
  const belowThreshold: VCMemberTokens[] = [];

  for (const userId of memberIds) {
    const tokens = tokensById.get(userId) ?? 0;
    (tokens >= threshold ? meetsThreshold : belowThreshold).push({ userId, tokens });
  }
  meetsThreshold.sort((a, b) => b.tokens - a.tokens);
  belowThreshold.sort((a, b) => b.tokens - a.tokens);

  return { channel, threshold, meetsThreshold, belowThreshold };
}

function formatList(title: string, members: VCMemberTokens[], maxLength = 1800): string {
  const header = `### ${title} (${members.length})`;
  if (members.length === 0) return `${header}\n*None*`;

  let body = '';
  let shown = 0;
  for (const m of members) {
    const line = `<@${m.userId}> - ${m.tokens} tokens`;
    const remaining = members.length - shown - 1;
    const reserve = remaining > 0 ? 20 : 0; // room for the "...and N more" line
    if (header.length + body.length + line.length + 1 + reserve > maxLength) break;
    body += `\n${line}`;
    shown++;
  }
  if (shown < members.length) body += `\n*...and ${members.length - shown} more*`;
  return header + body;
}

function vcTokenCheckContainer(result: VCTokenCheckResult) {
    return new ContainerBuilder()
        .setAccentColor(EL_COLOR)
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                `## VC Token Check: ${result.channel.name}\nThreshold: **${result.threshold}** tokens`
            ),
        )
        .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small))
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(`${result.threshold}+tokens\n${formatList('Meets Threshold', result.meetsThreshold)}`)
        )
        .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small))
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(`Below ${result.threshold} tokens\n${formatList('Below Threshold', result.belowThreshold)}`)
        )
        .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small))
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(`-# ${FOOTER_TEXT} | <t:${Math.floor(Date.now() / 1000)}:f>`)
        )
}

export async function checkVC(interaction: GuildCommandInteraction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const threshold = Number(interaction.options.get('amount')?.value ?? DEFAULT_VC_TOKEN_THRESHOLD);
    const channel = interaction.options.getChannel('channel', false, [ChannelType.GuildVoice, ChannelType.GuildStageVoice]) ??
    interaction.member.voice.channel;

    if (!channel) {
        await interaction.editReply({ content: `You're not in a voice channel. Join one or pick one with the \`channel\` option.` });
        return;
    }

    const result = await getVCTokenLists(channel, threshold);

    if (result.meetsThreshold.length + result.belowThreshold.length === 0) {
        await interaction.editReply({ content: `No members found in the voice channel.` });
        return;
    }

    await interaction.editReply({
        components: [vcTokenCheckContainer(result)],
        flags: MessageFlags.IsComponentsV2,
        allowedMentions: { parse: [] }

    });
}