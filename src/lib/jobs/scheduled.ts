import { DiscordAPIError, RESTJSONErrorCodes, type Guild } from 'discord.js';
import { v4 as uuidv4 } from 'uuid';
import { CronJob } from 'cron';
import { adjustTokens } from '../balances';
import { medaljson } from '../config';
import { CHANNELS, ROLES } from '../constants';
import { sequelize } from '../database/connections';
import { requireRole, sendToChannel } from '../discord';
import * as roblox from '../roblox';
import { BuildLog, CasinoAccount, Event, JobTracker, KickRequest, Medal, Suspended, TempRole, TokenLog, TraineeTicker, UserData } from '../database/models';
import type { JobCounter } from '../database/models';
import { recordEvent } from '../events';
import { runJob } from './runJob';
import { tickVerifyDrive } from '../verifyDrive';
import { Op } from 'sequelize';
import { requestKick } from '../kickRequests';

/** The most members one daily refresh may purge. A bigger purge is almost certainly a mistake, so it alerts instead. */
const PURGE_LIMIT = 25;
/** Discord errors that mean the member is really gone: left the server, or deleted their account. */
const GONE_CODES = new Set<number>([RESTJSONErrorCodes.UnknownMember, RESTJSONErrorCodes.UnknownUser]);
/** Pending logs are treated as unread after this delay; Discord does not expose message read status to bots. */
const LOG_REVIEW_BUMP_DELAY_MS = 24 * 60 * 60 * 1000;

async function bumpStaleLogs(guild: Guild): Promise<void> {
  const cutoff = new Date(Date.now() - LOG_REVIEW_BUMP_DELAY_MS);
  const [buildLogs, tokenLogs] = await Promise.all([
    BuildLog.findAll(),
    TokenLog.findAll(),
  ]);
  const pendingLogs = [
    ...buildLogs.filter(({ createdAt }) => createdAt <= cutoff).map(({ keyId }) => ({ keyId, logType: 'build' as const })),
    ...tokenLogs.filter(({ createdAt }) => createdAt <= cutoff).map(({ keyId }) => ({ keyId, logType: 'token' as const })),
  ];
  if (pendingLogs.length === 0) return;

  const submissionEvents = await Event.findAll({
    attributes: ['refId', 'meta'],
    where: { kind: 'log_submitted', refId: { [Op.in]: pendingLogs.map(({ keyId }) => keyId) } },
  });
  const eventsByLogId = new Map<string, (typeof submissionEvents)[number]>();
  for (const event of submissionEvents) {
    if (event.refId) eventsByLogId.set(event.refId, event);
  }

  const failedLogIds: string[] = [];
  for (const log of pendingLogs) {
    const meta = eventsByLogId.get(log.keyId)?.meta;
    if (
      !meta ||
      meta.logType !== log.logType ||
      typeof meta.channelId !== 'string' ||
      typeof meta.messageId !== 'string'
    ) {
      console.warn(`Cannot bump pending ${log.logType} log ${log.keyId}: original review message reference is missing`);
      continue;
    }

    try {
      const channel = await guild.channels.fetch(meta.channelId);
      if (!channel?.isSendable()) throw new Error(`Channel ${meta.channelId} is missing or cannot receive messages`);
      const originalMessage = await channel.messages.fetch(meta.messageId);
      await originalMessage.reply({
        content: `Reminder: this ${log.logType} log has been awaiting review for more than 24 hours.`,
        allowedMentions: { parse: [] },
      });
    } catch (error) {
      console.error(`Failed to bump pending ${log.logType} log ${log.keyId}`, error);
      failedLogIds.push(log.keyId);
    }
  }
  if (failedLogIds.length > 0) throw new Error(`Could not bump pending logs: ${failedLogIds.join(', ')}`);
}

export function startScheduledJobs(guild: Guild) {
  // SUSPENDED USER CHECKER
  const suspendedRefresh = new CronJob(
    `30 30 13 * * *`,
    runJob('suspended', async () => {
      const suspendedCheck = await Suspended.findAll({ attributes: [`userId`, `duration`, `robloxId`, `previousrank`, `createdAt`] });
      for (const entry of suspendedCheck) {
        const ca = entry.createdAt.toString();
        const created = new Date(ca).getTime() / 1000;
        const now = new Date().getTime() / 1000;
        if ((now - created) / 86400 >= entry.duration) {
          await roblox.setRank(Number(entry.robloxId), entry.previousrank).catch((err) => {
            console.log(`Error setting rank back from suspension: ${(entry.userId, err)}`);
            return;
          });
          let virtmember = null;
          virtmember = await guild.members.fetch(entry.userId).catch(() => {
            console.log("User doesn't exist");
            virtmember = null;
          });
          if (virtmember) {
            const susrole = requireRole(guild, ROLES.SUSPENDED); // Suspended role ID
            if (virtmember.roles.cache.some((role) => role.id === susrole.id)) {
              await virtmember.roles.remove(susrole).catch((err) => {
                console.log(`Error removing suspended role: ${err}`);
              });
            }
          }
          await Suspended.destroy({ where: { userId: entry.userId } });
          await recordEvent('member_unsuspended', { subjectId: entry.userId, meta: { days: entry.duration } });
          sendToChannel(guild, CHANNELS.TRANSACTIONS, { content: `User <@${entry.userId}> has been unsuspended` }); // E&L Token Transactions Channel ID (1274037246663725126)
          if (virtmember) {
            virtmember
              .send(`Your Engineering & Logistics suspension has ended, and your previous rank restored.`)
              .catch(() => console.log(`User has DMs disabled`));
          }
        }
      }
    }),
    null,
    true,
    `America/New_York`,
  );

  // NITRO BOOSTER CHECKER
  const nitroRefresh = new CronJob(
    `0 0 15 1 * *`, //0 0 15 1 * *
    runJob('nitro', async () => {
      await guild.members.fetch();
      const role = await guild.roles.fetch(ROLES.NITRO_BOOSTER);
      if (!role) throw new Error(`Role ${ROLES.NITRO_BOOSTER} does not exist`);
      const boosters: { userId: string; premiumSince: number; months: number }[] = [];
      // One member's failure doesn't stop the others; failures are reported after processing everyone.
      const failed: string[] = [];
      for (const member of role.members.values()) {
        const prem = member.premiumSinceTimestamp || 0;
        const months = Math.max(1, Math.ceil((Date.now() - prem) / 2629746000));
        const newtokens = Math.floor(200 * (1 + months / 10));
        try {
          await sequelize.transaction(async (transaction) => {
            await adjustTokens(member.id, newtokens, {}, transaction);
            await recordEvent('tokens_awarded', { subjectId: member.id, amount: newtokens, meta: { source: 'nitro', months } }, transaction);
          });
          boosters.push({ userId: member.id, premiumSince: prem, months });
        } catch (error) {
          console.error(`Failed to pay nitro tokens to ${member.id}`, error);
          failed.push(member.id);
        }
      }
      const list = boosters
        .sort((a, b) => a.premiumSince - b.premiumSince)
        .map(({ userId, months }) => `* <@${userId}> (${months} Months) \n`)
        .join('');
      if (list !== '') {
        await sendToChannel(guild, CHANNELS.NOTICES, { content: `Thank you to our Nitro Boosters for their continued support: \n ${list}` });
      }
      if (failed.length > 0) throw new Error(`Nitro tokens not paid to: ${failed.join(', ')}`);
    }),
    null,
    true,
    `America/New_York`,
  );

  // MEDAL AWARDER
  const medalRefresh = new CronJob(
    `0 15 * * * *`,
    runJob('medals', async () => {
      const dbCheck = await UserData.findAll({ attributes: [`userId`, `createdAt`] });
      const now = Math.floor(Date.now() / 1000);
      const failed: string[] = [];
      for (const entry of dbCheck) {
        // AUTOMATIC MEDAL CHECK
        const jbdb = await JobTracker.findOne({ where: { userId: entry.userId } });
        if (!jbdb) continue;
        for (const [medal] of Object.values(medaljson.automedals)) {
          if (medal.autoearn === null) continue;
          const earned =
            medal.autoearnjob === 'seniority'
              ? now - Math.floor(entry.createdAt.getTime() / 1000) > medal.autoearnjobamnt
              : jbdb[medal.autoearnjob as JobCounter] >= medal.autoearnjobamnt;
          if (!earned) continue;
          if (await Medal.findOne({ where: { userId: entry.userId, medal: medal.id } })) continue;
          // The medal, its tokens and the event are written together, so a failed step never pays without the medal
          // (which would pay again next hour) or records a medal that was never paid.
          const keyIdGenerated = uuidv4();
          try {
            await sequelize.transaction(async (transaction) => {
              await Medal.create({ uuid: keyIdGenerated, userId: entry.userId, medal: medal.id, type: 'automedals' }, { transaction });
              await adjustTokens(entry.userId, medal.tokens, { changeTotal: true }, transaction);
              await recordEvent(
                'medal_awarded',
                { subjectId: entry.userId, amount: medal.tokens, refId: keyIdGenerated, meta: { medal: medal.id, type: 'automedals', auto: true } },
                transaction,
              );
            });
          } catch (error) {
            console.error(`Failed to award automatic medal ${medal.id} to ${entry.userId}`, error);
            failed.push(`${entry.userId}:${medal.id}`);
          }
        }
      }
      if (failed.length > 0) throw new Error(`Automatic medals not awarded: ${failed.join(', ')}`);
    }),
    null,
    true,
    `America/New_York`,
  );

  //TRAINEE KICK TICKER
  const ttRefresh = new CronJob(
    `0 10,20,35,55 * * * *`,
    runJob('trainee', async () => {
      // Iterates through the Trainee role and checks if they have a Trainee Ticker
      const members = await guild.members.fetch();
      const trrole = requireRole(guild, ROLES.TRAINEE); //Trainee role 1213872074410434611
      const elrole = requireRole(guild, ROLES.EL); //E&L role 1213878454865502258
      const trmembers = members.filter((member) => member.roles.cache.some((role) => role.id === trrole.id));
      for (const member of trmembers) {
        const trcheck = await TraineeTicker.findOne({ where: { userId: member[0] } });
        if (!trcheck) {
          const maindbcheck = await UserData.findOne({ where: { userId: member[0] } });
          if (maindbcheck) {
            const rbId = maindbcheck.robloxId;
            if (rbId) {
              const playerRank = await roblox.getRankInGroup(Number(rbId)).catch((err) => {console.log(`Error getting player rank: ${err}`); return;});
              if (playerRank === 2) {
                await TraineeTicker.create({ userId: member[0], robloxId: rbId }).catch(() => { console.log(`Error creating TraineeTicker entry`); });
              } else if (typeof playerRank === 'number' && playerRank > 2) {
                await member[1].send(`I believe your rank in Engineering & Logistics is incorrect! Please update your Discord roles.`).catch(() => console.log(`User has DMs disabled`));
              }
            } 
          }
        }
      } 

      // Checks the TraineeTicker database
      const ttCheck = await TraineeTicker.findAll({ attributes: [`userId`, `robloxId`, `createdAt`, `updatedAt`] });
      let list = '';
      for (const entry of ttCheck) {
        const ca = entry.createdAt.toString();
        const la = entry.updatedAt.toString();
        const created = new Date(ca).getTime() / 1000;
        const updated = new Date(la).getTime() / 1000;
        const now = new Date().getTime() / 1000;
        //
        let virtmember = null;
        virtmember = await guild.members.fetch(entry.userId).catch(() => {
          virtmember = null;
        });
        if (virtmember) {
          if (!virtmember.roles.cache.some((role) => role.id === trrole.id) && (virtmember.roles.cache.some((role) => role.id === elrole.id))) {
            await TraineeTicker.destroy({ where: { userId: entry.userId } });
          }
        }
        //
        if (now - created > 1209600) { // 14 days; 0 DAYS LEFT KICKING
          //1209600
          const rbId = entry.robloxId;
          if (virtmember) {
            if (virtmember.roles.cache.some((role) => role.id === trrole.id)) {
              const playerRank = await roblox.getRankInGroup(Number(entry.robloxId)).catch((err) => {
                console.log(`Error getting player rank: ${err}`);
                return;
              });
              if (playerRank === 2) {
                await requestKick({
                  robloxId: rbId,
                  discordId: virtmember.id,
                  previousRank: playerRank ?? null,
                  reason: 'Trainee exam incomplete after 14 days',
                });
              }
              if (virtmember.roles.cache.some((role) => role.id === elrole.id)) {
                virtmember.roles.remove(elrole).catch((err) => {
                  console.log(`Error removing role: ${err}`);
                });
              }
              await TraineeTicker.destroy({ where: { robloxId: rbId } });
              list += `<@${virtmember.id}> `;
            } else {
              await TraineeTicker.destroy({ where: { robloxId: rbId } });
            }
          } else {
            const playerRank = await roblox.getRankInGroup(Number(entry.robloxId)).catch((err) => {
              console.log(`Error getting player rank: ${err}`);
              return;
            });
            if ((playerRank ?? 0) > 0) {
              await requestKick({
                robloxId: rbId,
                discordId: entry.userId,
                previousRank: playerRank ?? null,
                reason: 'Trainee exam incomplete after 14 days',
              });
            }
            await TraineeTicker.destroy({ where: { robloxId: rbId } });
            list += `<@${entry.userId}> `;
          }
        } else if ((now - created < 1036800 && now - created > 604800) && (now - updated > 86345)) { // DAILY; 7 DAYS LEFT WARNING MESSAGES
          if (virtmember) {
            if (virtmember.roles.cache.some((role) => role.id === trrole.id)) {
              virtmember.send(`You have **${Math.floor((1209600 - (now - created)) / 86400)} days** left to complete your Trainee Exam before you are demoted and queued for removal from Engineering & Logistics!`).catch(() => console.log(`User has DMs disabled`));
              await TraineeTicker.update({ userId: entry.userId }, { where: { userId: entry.userId } });
            }
          }
        } else if ((now - created < 1209600 && now - created > 1036800) && (now - updated > 18000)) { // EVERY 5 HOURS; 2 DAYS LEFT WARNING MESSAGES
          if (virtmember) {
            if (virtmember.roles.cache.some((role) => role.id === trrole.id)) {
              virtmember.send(`You have **${Math.floor((1209600 - (now - created)) / 3600)} hours** left to complete your Trainee Exam before you are demoted and queued for removal from Engineering & Logistics! Please click [here](https://discord.com/channels/1204054562311512084/1204106627574399036/1571758341548675073) to conduct it NOW.`).catch(() => console.log(`User has DMs disabled`));
              await TraineeTicker.update({ userId: entry.userId }, { where: { userId: entry.userId } });
            }
          }
        }
      }
      if (!(list === '') && list.length < 2000) {
        sendToChannel(guild, CHANNELS.TRANSACTIONS, { content: `Trainees ${list} have been demoted and queued for manual Roblox removal` });
      } else if (list.length >= 2000) {
        sendToChannel(guild, CHANNELS.TRANSACTIONS, { content: `Too many users to list have been demoted and queued for manual Roblox removal` });
      } // E&L Token Transactions Channel ID (1274037246663725126)
    }),
    null,
    true,
    `America/New_York`,
  );

  // PENDING ROBLOX GROUP REMOVALS
  const kickRequestRefresh = new CronJob(
    `0 0 12 * * *`,
    runJob('roblox-kick-requests', async () => {
      const requests = await KickRequest.findAll({ where: { status: 'pending' } });
      if (requests.length === 0) return;

      const lines: string[] = [];
      for (const request of requests) {
        const identity = request.discordId ? `<@${request.discordId}> / ` : '';
        const name = request.robloxName ? ` (${request.robloxName})` : '';
        const previous = request.previousRank !== null ? `; previous rank ${request.previousRank}` : '';
        let nextStep: string;
        try {
          const currentRank = await roblox.getRankInGroup(request.robloxId);
          if (currentRank === 0) {
            await request.update({ status: 'resolved', resolvedAt: new Date() });
            continue;
          } else if (currentRank === 1) {
            nextStep = 'Awaiting manual removal.';
          } else {
            await roblox.setRank(request.robloxId, 1);
            nextStep = 'Awaiting manual removal.';
          }
        } catch (error) {
          console.error(`Could not prepare Roblox kick request ${request.id} for user ${request.robloxId}`, error);
          nextStep = 'automatic demotion failed; awaiting manual removal.';
        }
        lines.push(`- ${identity}${request.robloxId} ${name}${previous}; ${request.reason}; ${nextStep}`);
      }
      for (let start = 0; start < lines.length; start += 6) {
        const chunk = lines.slice(start, start + 6).join('\n');
        await sendToChannel(guild, CHANNELS.EXEC_CHAT, {
          content: `**Daily Kick List**\n${chunk}`,
          allowedMentions: { parse: [] },
        });
      }
      await KickRequest.update(
        { notifiedAt: new Date() },
        { where: { status: 'pending' } },
      );
    }),
    null,
    true,
    `America/New_York`,
  );

  //-- TEMP ROLE DATABASE UPDATE
  const tpRefresh = new CronJob(
    `0 0 0 * * *`,
    runJob('temprole', async () => {
      const trCheck = await TempRole.findAll({ attributes: [`keyId`, `userId`, `role`, `duration`, `createdAt`] });
      for (const entry of trCheck) {
        const ca = entry.createdAt.toString();
        const created = new Date(ca).getTime() / 1000;
        const now = new Date().getTime() / 1000;
        if (now - created > 57600) {
          const userId = entry.userId;
          var duration = entry.duration;
          let virtmember = null;
          virtmember = await guild.members.fetch(userId).catch(() => {
            console.log("User doesn't exist");
            virtmember = null;
          });
          duration = duration - 1;
          if (duration <= 0 && virtmember) {
            const roleId = entry.role;
            const virtrole = requireRole(guild, roleId);
            //--
            if (virtmember.roles.cache.some((role) => role === virtrole)) {
              await virtmember.roles.remove(virtrole);
            }
            await TempRole.destroy({ where: { keyId: entry.keyId } });
            sendToChannel(guild, CHANNELS.TRANSACTIONS, { content: `Temporary Role (${virtrole}) removed from <@${virtmember.id}>` }); // E&L Token Transactions Channel ID (1274037246663725126)
            virtmember
              .send(`Your subscription to the ${virtrole.name} permission has ended. You can now renew it if you want to.`)
              .catch(() => console.log(`User has DMs disabled`));
          } else if (duration <= 0 && !virtmember) {
            await TempRole.destroy({ where: { keyId: entry.keyId } });
          } else {
            await TempRole.update({ duration: duration }, { where: { keyId: entry.keyId } });
          }
        }
      }
    }),
    null,
    true,
    `America/New_York`,
  );
  // VERIFICATION DRIVE: keeps the Unverified role up to date, pings it every 12 hours, DMs in the last 24 hours and
  // posts the removal preview at the deadline (src/lib/verifyDrive.ts). Does nothing unless a drive is running.
  const verifyDriveRefresh = new CronJob(
    `0 5 * * * *`,
    runJob('verifydrive', () => tickVerifyDrive(guild)),
    null,
    true,
    `America/New_York`,
  );

  // DATABASE REFRESH
  const dbRefresh = new CronJob(
    `0 0 12 * * *`,
    runJob('dbrefresh', async () => {
      // Purges members who left the server or no longer hold the E&L or Suspended role. Deleting is permanent, so a
      // member counts as gone only when Discord says so (Unknown Member). Any other error (rate limit, outage) aborts
      // the run, and a run that would purge more than PURGE_LIMIT members purges nobody and alerts instead.
      const elrole = requireRole(guild, ROLES.EL);
      const spndrole = requireRole(guild, ROLES.SUSPENDED);
      // Throws if Discord can't return the member list, which fails the run before anything is deleted.
      const members = await guild.members.fetch();
      const rows = await UserData.findAll({ attributes: [`userId`] });

      const toPurge: string[] = [];
      for (const { userId } of rows) {
        let member = members.get(userId) ?? null;
        if (!member) {
          // Not in the bulk list: confirm with Discord before treating them as gone. Rethrow anything else.
          member = await guild.members.fetch(userId).catch((error) => {
            if (error instanceof DiscordAPIError && GONE_CODES.has(Number(error.code))) return null;
            throw error;
          });
        }
        if (!member || (!member.roles.cache.has(elrole.id) && !member.roles.cache.has(spndrole.id))) {
          toPurge.push(userId);
        }
      }

      if (toPurge.length > PURGE_LIMIT) {
        await sendToChannel(guild, CHANNELS.TRANSACTIONS, {
          content:
            `⚠️ The daily database refresh found ${toPurge.length} members to purge, more than the limit of ${PURGE_LIMIT}, ` +
            `so it purged nobody. Check whether the E&L role was removed from people by mistake. If the purge is ` +
            `expected, raise PURGE_LIMIT in src/lib/jobs/scheduled.ts for one run.`,
        });
        throw new Error(`dbrefresh would purge ${toPurge.length} members (limit ${PURGE_LIMIT}); purged nobody`);
      }

      for (const userId of toPurge) {
        await sequelize.transaction(async (transaction) => {
          await UserData.destroy({ where: { userId }, transaction });
          await Medal.destroy({ where: { userId }, transaction });
          await CasinoAccount.destroy({ where: { userId }, transaction });
          await TraineeTicker.destroy({ where: { userId }, transaction });
        });
      }

      const list = toPurge.map((userId) => `<@${userId}>`).join(' ');
      if (list !== '') {
        await sendToChannel(guild, CHANNELS.TRANSACTIONS, {
          content: list.length < 1900 ? `Users ${list} have been purged from the database` : `${toPurge.length} users have been purged from the database`,
          allowedMentions: { parse: [] },
        });
      }
      await sendToChannel(guild, CHANNELS.DATABASE_REFRESH, { content: `Last refreshed at <t:${Math.floor(Date.now() / 1000)}:F>` });
    }),
    null,
    true,
    `America/New_York`,
  );

  // Replies to each still-pending log every 12 hours after the 24-hour review window.
  const logReviewBumpRefresh = new CronJob(
    `0 0 */12 * * *`,
    runJob('log-review-bumps', () => bumpStaleLogs(guild)),
    null,
    true,
    `America/New_York`,
  );
}
