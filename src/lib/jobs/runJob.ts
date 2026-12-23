/**
 * Runs a scheduled job body and logs failures without stopping the cron schedule.
 */
export function runJob(name: string, fn: () => Promise<void>): () => Promise<void> {
  return async () => {
    try {
      await fn();
    } catch (error) {
      console.error(`Scheduled job ${name} failed`, error);
    }
  };
}
