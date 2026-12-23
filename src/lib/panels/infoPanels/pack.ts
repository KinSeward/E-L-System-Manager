import { ComponentType, MessageFlags } from 'discord.js';
import type { AttachmentBuilder, ContainerBuilder } from 'discord.js';

// Discord's limits for one Components V2 message. Containers are packed into as few messages as fit within them.
export const MESSAGE_LIMITS = {
  /** Total characters across every TextDisplay in the message. */
  TEXT: 4000,
  /** Every component, nested ones included (containers, sections, thumbnails, rows, buttons...). */
  COMPONENTS: 40,
  /** Top-level components. */
  TOP_LEVEL: 10,
  FILES: 10,
} as const;

/** One container of an info panel, plus the files its media components reference as `attachment://<name>`. */
export interface PanelBlock {
  container: ContainerBuilder;
  files?: AttachmentBuilder[];
  /** Always start a new message at this block, even if it would fit in the previous one. */
  newMessage?: boolean;
}

interface Size {
  text: number;
  components: number;
}

/** Counts every component in a serialized component tree and the characters in its TextDisplays. */
function measure(node: unknown, size: Size = { text: 0, components: 0 }): Size {
  if (Array.isArray(node)) {
    for (const child of node) measure(child, size);
    return size;
  }
  if (node === null || typeof node !== 'object') return size;
  const record = node as Record<string, unknown>;
  if (typeof record.type === 'number') {
    size.components++;
    if (record.type === ComponentType.TextDisplay && typeof record.content === 'string') size.text += record.content.length;
  }
  if (record.components) measure(record.components, size);
  if (record.accessory) measure(record.accessory, size);
  return size;
}

export interface PackedMessage {
  payload: { components: ContainerBuilder[]; files: AttachmentBuilder[]; flags: MessageFlags.IsComponentsV2 };
  text: number;
  components: number;
}

/**
 * Packs blocks, in order, into as few Components V2 messages as Discord's limits allow. Throws if a single block is too
 * big for a message on its own, so the mistake shows up when the command runs instead of as a Discord API error.
 */
export function packBlocks(blocks: PanelBlock[], label = 'panel'): PackedMessage[] {
  const messages: PackedMessage[] = [];

  for (const [index, block] of blocks.entries()) {
    const size = measure(block.container.toJSON());
    const files = block.files ?? [];
    if (size.text > MESSAGE_LIMITS.TEXT || size.components > MESSAGE_LIMITS.COMPONENTS || files.length > MESSAGE_LIMITS.FILES) {
      throw new Error(
        `${label} block ${index + 1} is too big for one message (${size.text}/${MESSAGE_LIMITS.TEXT} characters, ` +
          `${size.components}/${MESSAGE_LIMITS.COMPONENTS} components, ${files.length}/${MESSAGE_LIMITS.FILES} files). Split it into smaller containers.`,
      );
    }

    let current = messages.at(-1);
    const fits =
      current !== undefined &&
      !block.newMessage &&
      current.text + size.text <= MESSAGE_LIMITS.TEXT &&
      current.components + size.components <= MESSAGE_LIMITS.COMPONENTS &&
      current.payload.components.length < MESSAGE_LIMITS.TOP_LEVEL &&
      current.payload.files.length + files.length <= MESSAGE_LIMITS.FILES;

    if (!current || !fits) {
      current = { payload: { components: [], files: [], flags: MessageFlags.IsComponentsV2 }, text: 0, components: 0 };
      messages.push(current);
    }
    current.payload.components.push(block.container);
    current.payload.files.push(...files);
    current.text += size.text;
    current.components += size.components;
  }

  return messages;
}
