import { packBlocks, type PackedMessage, type PanelBlock } from './pack';
import { serverInfoPanel } from './serverInfo';

// Info panels: permanent messages the bot owns, defined in code as a list of Components V2 containers.
// /admin panel-post posts one; /admin panel-update re-renders every panel in the channel and edits the messages in place.
// To add a panel, write a file like serverInfo.ts and add it to INFO_PANELS.

export type { PanelBlock } from './pack';

export interface InfoPanel {
  /** Stored with each posted message. Don't rename it once posted, or panel-update loses track of the messages. */
  id: string;
  /** Shown in the panel-post choices. */
  label: string;
  /** Where panel-post posts when no channel is given. */
  defaultChannelId: string;
  /** Builds fresh blocks every time (builders and attachments are not reusable between sends). */
  blocks: () => PanelBlock[];
}

export const INFO_PANELS: ReadonlyMap<string, InfoPanel> = new Map([serverInfoPanel].map((panel) => [panel.id, panel]));

/** Renders a panel into the messages to send, in order. */
export function renderPanel(panel: InfoPanel): PackedMessage[] {
  return packBlocks(panel.blocks(), `Panel "${panel.id}"`);
}
