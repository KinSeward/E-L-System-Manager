import { EmbedBuilder } from 'discord.js';
import { GROUP_ICON_URL } from './constants';

export const EL_COLOR = 0xa77a2a;
export const FOOTER_TEXT = 'E&L | System Manager - Steel Hearts, Work Never Ends';

/** An embed in the E&L house style: brand colour and the System Manager footer with the group icon. */
export function elEmbed(): EmbedBuilder {
  return new EmbedBuilder().setColor(EL_COLOR).setFooter({ text: FOOTER_TEXT, iconURL: GROUP_ICON_URL });
}
