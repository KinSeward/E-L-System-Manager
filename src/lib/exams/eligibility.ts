import type { GuildMember } from 'discord.js';
import { sequelize } from '../database/connections';
import { ExamAttempt, UserData } from '../database/models';
import { isDeveloper } from '../permissions';
import { getRankInGroup } from '../roblox';
import type { LoadedExam } from './types';

export type Eligibility = { ok: true } | { ok: false; reason: string };

/** When the member may retry after their latest failed attempt, or null if they are not on a cooldown. */
export async function cooldownEndsAt(userId: string, exam: LoadedExam): Promise<Date | null> {
  const lastFail = await ExamAttempt.findOne({
    where: { userId, examId: exam.id, status: 'failed' },
    order: [['completedAt', 'DESC']],
  });
  if (!lastFail?.completedAt) return null;
  const endsAt = new Date(lastFail.completedAt.getTime() + exam.failCooldownMs);
  return endsAt.getTime() > Date.now() ? endsAt : null;
}

/**
 * Lifetime approved build and token logs for a member, as submitter or assistant. UserData.totaljobs can't be used: it
 * is reset every month for EOTM and doesn't count assists. Approvals are never reversed, so the event history is exact.
 */
async function countApprovedLogs(userId: string): Promise<{ builds: number; tokenLogs: number }> {
  const [rows] = (await sequelize.query(
    `SELECT meta->>'logType' AS "logType", COUNT(*)::int AS count
       FROM el_events
      WHERE "subjectId" = :userId
        AND (kind = 'log_approved' OR (kind = 'tokens_awarded' AND meta->>'source' = 'assist'))
      GROUP BY 1`,
    { replacements: { userId } },
  )) as [{ logType: string | null; count: number }[], unknown];
  const count = (logType: string) => rows.find((row) => row.logType === logType)?.count ?? 0;
  return { builds: count('build'), tokenLogs: count('token') };
}

/** Checks everything a member needs before an exam is sent to their DMs. */
export async function checkEligibility(member: GuildMember, userData: UserData, exam: LoadedExam): Promise<Eligibility> {
  const { requirements } = exam;
  if (userData.robloxId === null) return { ok: false, reason: 'You need to verify your Roblox account first.' };
  if (isDeveloper(member.id)) return { ok: true };
  if (exam.developersOnly) return { ok: false, reason: 'This exam is not open yet.' };

  const missingRoles = (requirements.discordRoles ?? []).filter((roleId) => !member.roles.cache.has(roleId));
  if (missingRoles.length > 0) {
    return { ok: false, reason: `You need the ${missingRoles.map((roleId) => `<@&${roleId}>`).join(', ')} role(s).` };
  }

  if (requirements.robloxRanks) {
    let rank: number;
    try {
      rank = await getRankInGroup(userData.robloxId);
    } catch (error) {
      console.error(`Failed to check Roblox rank for exam eligibility (${member.id})`, error);
      return { ok: false, reason: 'Your Roblox rank could not be checked. Please try again later.' };
    }
    if (!requirements.robloxRanks.includes(rank)) {
      return { ok: false, reason: requirements.rankText ?? 'Your rank in the E&L group does not qualify for this exam.' };
    }
  }

  if (requirements.minTokens !== undefined && userData.tokens < requirements.minTokens) {
    return { ok: false, reason: `You need at least ${requirements.minTokens} tokens (you have ${userData.tokens}).` };
  }
  if (requirements.minTotalTokens !== undefined && userData.totaltokens < requirements.minTotalTokens) {
    return {
      ok: false,
      reason: `You need at least ${requirements.minTotalTokens} total tokens earned (you have ${userData.totaltokens}).`,
    };
  }

  const { minTotalJobs, minTotalBuilds, minTotalTokenLogs } = requirements;
  if (minTotalJobs !== undefined || minTotalBuilds !== undefined || minTotalTokenLogs !== undefined) {
    const { builds, tokenLogs } = await countApprovedLogs(member.id);
    const jobs = builds + tokenLogs;
    if (minTotalJobs !== undefined && jobs < minTotalJobs) {
      return { ok: false, reason: `You need at least ${minTotalJobs} approved jobs (build + token logs, assists count; you have ${jobs}).` };
    }
    if (minTotalBuilds !== undefined && builds < minTotalBuilds) {
      const detail = `You need at least ${minTotalBuilds} approved build logs (assists count; you have ${builds}).`;
      return { ok: false, reason: requirements.buildsText ? `${requirements.buildsText}\n-# ${detail}` : detail };
    }
    if (minTotalTokenLogs !== undefined && tokenLogs < minTotalTokenLogs) {
      return { ok: false, reason: `You need at least ${minTotalTokenLogs} approved token logs (assists count; you have ${tokenLogs}).` };
    }
  }

  const awaitingReview =await ExamAttempt.findOne({ where: { userId: member.id, examId: exam.id, status: 'awaiting_review' } });
  if (awaitingReview) {
    return { ok: false, reason: 'Your written answers are waiting for staff review. You will get a DM with the result.' };
  }

  const cooldown = await cooldownEndsAt(member.id, exam);
  if (cooldown) {
    return { ok: false, reason: `You recently failed this exam. You can try again <t:${Math.floor(cooldown.getTime() / 1000)}:R>.` };
  }
  return { ok: true };
}
