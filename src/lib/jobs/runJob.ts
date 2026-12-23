import { JobRun } from '../database/models';

/**
 * Runs a scheduled job body and records the run in job_runs, so Grafana can alert when one fails.
 * Never throws: a failed job is recorded and logged, and the cron schedule carries on.
 */
export function runJob(name: string, fn: () => Promise<void>): () => Promise<void> {
  return async () => {
    const run = await JobRun.create({ job: name }).catch((error) => {
      console.error(`Failed to record start of job ${name}`, error);
      return null;
    });
    let ok = true;
    let message: string | null = null;
    try {
      await fn();
    } catch (error) {
      ok = false;
      message = error instanceof Error ? (error.stack ?? error.message) : String(error);
      console.error(`Scheduled job ${name} failed`, error);
    }
    await run
      ?.update({ finishedAt: new Date(), ok, error: message?.slice(0, 4000) ?? null })
      .catch((error) => console.error(`Failed to record end of job ${name}`, error));
  };
}
