import type { Transaction } from 'sequelize';
import { sequelize } from './database/connections';
import { LegacyTokens, UserData } from './database/models';
import { recordEvent } from './events';

export async function claimLegacyTokens(userId: string, robloxId: string, transaction?: Transaction): Promise<number> {
  const run = async (t: Transaction) => {
    const [count, rows] = await LegacyTokens.update(
      { claimedBy: userId, claimedAt: new Date() },
      { where: { robloxId, claimedAt: null }, returning: true, transaction: t },
    );
    if (count === 0) return 0;
    const amount = rows[0].amount;
    const [user] = await UserData.findOrCreate({ where: { userId }, transaction: t });
    await user.increment({ tokens: amount, totaltokens: amount }, { transaction: t });
    await recordEvent('tokens_awarded', { subjectId: userId, amount, refId: robloxId, meta: { source: 'legacy' } }, t);
    return amount;
  };
  return transaction ? run(transaction) : sequelize.transaction(run);
}
