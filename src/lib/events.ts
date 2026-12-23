// History for the stats dashboard. See the Event model in database/models for what each field means.
import type { ChatInputCommandInteraction } from 'discord.js';
import type { Transaction } from 'sequelize';
import { Event, type EventKind } from './database/models';

export interface EventFields {
  actorId?: string | null;
  subjectId?: string | null;
  amount?: number | null;
  refId?: string | null;
  meta?: Record<string, unknown> | null;
}

export type EventRow = EventFields & { kind: EventKind };

/**
 * Records events. Inside a transaction a failure throws, so the event commits or rolls back with the change it
 * describes. Without one, a failure is only logged: losing a stats row must never break the feature itself.
 */
export async function recordEvents(rows: EventRow[], transaction?: Transaction): Promise<void> {
  if (rows.length === 0) return;
  if (transaction) {
    await Event.bulkCreate(rows, { transaction });
    return;
  }
  await Event.bulkCreate(rows).catch((error) => console.error(`Failed to record ${rows.map((row) => row.kind).join(', ')} event`, error));
}

export async function recordEvent(kind: EventKind, fields: EventFields, transaction?: Transaction): Promise<void> {
  await recordEvents([{ kind, ...fields }], transaction);
}

/** Records one finished slash command (see src/listeners/commands). ms runs from when Discord created the interaction. */
export async function recordCommand(interaction: ChatInputCommandInteraction, outcome: 'ok' | 'denied' | 'error'): Promise<void> {
  await recordEvent('command_used', {
    actorId: interaction.user.id,
    meta: {
      command: interaction.commandName,
      group: interaction.options.getSubcommandGroup(false),
      subcommand: interaction.options.getSubcommand(false),
      outcome,
      ms: Date.now() - interaction.createdTimestamp,
    },
  });
}

/** Records one settled casino round, in credits. Never throws. */
export async function recordCasinoRound(
  userId: string,
  game: 'slots' | 'blackjack' | 'roulette' | 'poker',
  bet: number,
  returned: number,
  extra: Record<string, unknown> = {},
) {
  await recordEvent('casino_round', { actorId: userId, subjectId: userId, meta: { game, bet, returned, ...extra } });
}
