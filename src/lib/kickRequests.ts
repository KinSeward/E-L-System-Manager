import { KickRequest } from './database/models';
import { getRobloxUser, setRank } from './roblox';

export interface KickRequestInput {
  robloxId: string | number;
  discordId?: string | null;
  robloxName?: string | null;
  previousRank?: number | null;
  reason: string;
}

/** Demotes to the Suspended role (rank 1) and records a human-removal request. */
export async function requestKick(input: KickRequestInput): Promise<{ demoted: boolean; request: KickRequest }> {
  const robloxId = String(input.robloxId);
  let demoted = false;
  try {
    await setRank(robloxId, 1);
    demoted = true;
  } catch (error) {
    console.log(`Could not demote Roblox user ${robloxId} to Suspended: ${error}`);
  }

  let robloxName = input.robloxName ?? null;
  if (!robloxName) {
    robloxName = await getRobloxUser(robloxId).then((user) => user.name).catch(() => null);
  }

  const request = await KickRequest.create({
    robloxId,
    robloxName,
    discordId: input.discordId ?? null,
    previousRank: input.previousRank ?? null,
    reason: input.reason,
  });
  return { demoted, request };
}
