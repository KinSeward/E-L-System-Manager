import { DataTypes, Model } from 'sequelize';
import type { CreationOptional, InferAttributes, InferCreationAttributes, NonAttribute } from 'sequelize';
import { sequelize } from '../connections';

// All tables live in one Postgres database. Table names are set explicitly.

/** Sequelize adds these columns automatically; they are typed here but not redefined. */
abstract class TimestampedModel<A extends {}, C extends {}> extends Model<A, C> {
  declare readonly createdAt: NonAttribute<Date>;
  declare readonly updatedAt: NonAttribute<Date>;
}

export class UserData extends TimestampedModel<InferAttributes<UserData>, InferCreationAttributes<UserData>> {
  declare userId: string;
  declare tokens: CreationOptional<number>;
  declare totaltokens: CreationOptional<number>;
  declare robloxId: CreationOptional<string | null>;
  declare totaljobs: CreationOptional<number>;
}
UserData.init(
  {
    userId: { type: DataTypes.STRING, primaryKey: true },
    tokens: { type: DataTypes.INTEGER, defaultValue: 0, allowNull: false },
    totaltokens: { type: DataTypes.INTEGER, defaultValue: 0, allowNull: false },
    robloxId: { type: DataTypes.STRING, defaultValue: null, allowNull: true },
    totaljobs: { type: DataTypes.INTEGER, defaultValue: 0, allowNull: false },
  },
  { sequelize, modelName: 'UserData', tableName: 'users' },
);

export class Managerial extends TimestampedModel<InferAttributes<Managerial>, InferCreationAttributes<Managerial>> {
  declare userId: string;
  declare count: CreationOptional<number>;
}
Managerial.init(
  {
    userId: { type: DataTypes.STRING, primaryKey: true },
    count: { type: DataTypes.INTEGER, defaultValue: 0, allowNull: false },
  },
  { sequelize, modelName: 'Managerial', tableName: 'managerial_counts' },
);

export class Suspended extends TimestampedModel<InferAttributes<Suspended>, InferCreationAttributes<Suspended>> {
  declare userId: string;
  declare duration: CreationOptional<number>;
  declare previousrank: CreationOptional<number>;
  declare robloxId: CreationOptional<string | null>;
}
Suspended.init(
  {
    userId: { type: DataTypes.STRING, primaryKey: true },
    duration: { type: DataTypes.INTEGER, defaultValue: 0, allowNull: false },
    previousrank: { type: DataTypes.INTEGER, defaultValue: 0, allowNull: false },
    robloxId: { type: DataTypes.STRING, defaultValue: null, allowNull: true },
  },
  { sequelize, modelName: 'Suspended', tableName: 'suspensions' },
);

export class TempRole extends TimestampedModel<InferAttributes<TempRole>, InferCreationAttributes<TempRole>> {
  declare keyId: string;
  declare userId: string;
  declare role: string;
  declare duration: number;
}
TempRole.init(
  {
    keyId: { type: DataTypes.STRING, primaryKey: true },
    userId: { type: DataTypes.STRING, allowNull: false },
    role: { type: DataTypes.STRING, allowNull: false },
    duration: { type: DataTypes.INTEGER, allowNull: false },
  },
  { sequelize, modelName: 'TempRole', tableName: 'temp_roles' },
);

export class TokenLog extends TimestampedModel<InferAttributes<TokenLog>, InferCreationAttributes<TokenLog>> {
  declare keyId: string;
  declare userId: string;
  declare duty: string;
  /** Tokens paid on approval when a reviewer changed it with "Edit Amount"; null means the duty's reward. */
  declare amount: CreationOptional<number | null>;
}
TokenLog.init(
  {
    keyId: { type: DataTypes.STRING, primaryKey: true },
    userId: { type: DataTypes.STRING, allowNull: false },
    duty: { type: DataTypes.STRING, allowNull: false },
    amount: { type: DataTypes.INTEGER, defaultValue: null, allowNull: true },
  },
  { sequelize, modelName: 'TokenLog', tableName: 'token_logs' },
);

/** A build log waiting for review. Deleting the row claims the review, so a log can only be paid out once. */
export class BuildLog extends TimestampedModel<InferAttributes<BuildLog>, InferCreationAttributes<BuildLog>> {
  declare keyId: string;
  declare userId: string;
  /** Tokens paid on approval; reviewers can change it with "Edit Amount". */
  declare amount: CreationOptional<number>;
}
BuildLog.init(
  {
    keyId: { type: DataTypes.STRING, primaryKey: true },
    userId: { type: DataTypes.STRING, allowNull: false },
    amount: { type: DataTypes.INTEGER, defaultValue: 5, allowNull: false },
  },
  { sequelize, modelName: 'BuildLog', tableName: 'build_logs' },
);

/** An assistant credited on a pending token or build log. keyId is the TokenLog/BuildLog keyId. */
export class LogAssistant extends TimestampedModel<InferAttributes<LogAssistant>, InferCreationAttributes<LogAssistant>> {
  declare id: CreationOptional<number>;
  declare keyId: string;
  declare userId: string;
}
LogAssistant.init(
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    keyId: { type: DataTypes.STRING, allowNull: false },
    userId: { type: DataTypes.STRING, allowNull: false },
  },
  { sequelize, modelName: 'LogAssistant', tableName: 'log_assistants', indexes: [{ fields: ['keyId'] }] },
);

/** awaiting_review: multiple choice passed and written answers submitted; staff decide passed/failed. */
export type ExamStatus = 'in_progress' | 'awaiting_review' | 'passed' | 'failed' | 'cancelled';

/** One drawn question. optionOrder[i] is the bank's option key shown as the i-th letter (A, B, C, D). */
export interface ExamQuestionSlot {
  questionId: number;
  optionOrder: string[];
}

/**
 * One sitting of an application exam (see src/lib/exams). Open (in_progress) attempts hold the member's
 * progress; finished ones are kept for the fail cooldown and as a record. Answers are the bank's original option keys,
 * so scoring does not depend on the shuffle. A member has at most one open attempt per exam (partial unique index).
 */
export class ExamAttempt extends TimestampedModel<InferAttributes<ExamAttempt>, InferCreationAttributes<ExamAttempt>> {
  declare id: CreationOptional<string>;
  declare userId: string;
  declare examId: string;
  declare status: CreationOptional<ExamStatus>;
  declare questions: ExamQuestionSlot[];
  declare answers: CreationOptional<(string | null)[]>;
  declare currentIndex: CreationOptional<number>;
  declare dmChannelId: CreationOptional<string | null>;
  declare dmMessageId: CreationOptional<string | null>;
  declare score: CreationOptional<number | null>;
  declare promoted: CreationOptional<boolean>;
  declare completedAt: CreationOptional<Date | null>;
}
ExamAttempt.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    userId: { type: DataTypes.STRING, allowNull: false },
    examId: { type: DataTypes.STRING, allowNull: false },
    status: { type: DataTypes.STRING, defaultValue: 'in_progress', allowNull: false },
    questions: { type: DataTypes.JSONB, allowNull: false },
    answers: { type: DataTypes.JSONB, defaultValue: [], allowNull: false },
    currentIndex: { type: DataTypes.INTEGER, defaultValue: 0, allowNull: false },
    dmChannelId: { type: DataTypes.STRING, defaultValue: null, allowNull: true },
    dmMessageId: { type: DataTypes.STRING, defaultValue: null, allowNull: true },
    score: { type: DataTypes.INTEGER, defaultValue: null, allowNull: true },
    promoted: { type: DataTypes.BOOLEAN, defaultValue: false, allowNull: false },
    completedAt: { type: DataTypes.DATE, defaultValue: null, allowNull: true },
  },
  {
    sequelize,
    modelName: 'ExamAttempt',
    tableName: 'exam_attempts',
    indexes: [{ fields: ['userId', 'examId'] }, { fields: ['status'] }],
  },
);

/**
 * One drawn written prompt of an exam attempt (only for exams with the written section switched on). Rows are created
 * when the multiple choice is passed; `answer` fills in as the member submits each one. `position` is the order shown.
 * Written phase index i is attempt.currentIndex - attempt.questions.length.
 */
export class ExamWrittenAnswer extends TimestampedModel<InferAttributes<ExamWrittenAnswer>, InferCreationAttributes<ExamWrittenAnswer>> {
  declare id: CreationOptional<string>;
  declare attemptId: string;
  declare position: number;
  declare questionId: number;
  declare answer: CreationOptional<string | null>;
}
ExamWrittenAnswer.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    attemptId: { type: DataTypes.UUID, allowNull: false },
    position: { type: DataTypes.INTEGER, allowNull: false },
    questionId: { type: DataTypes.INTEGER, allowNull: false },
    answer: { type: DataTypes.TEXT, defaultValue: null, allowNull: true },
  },
  {
    sequelize,
    modelName: 'ExamWrittenAnswer',
    tableName: 'exam_written_answers',
    indexes: [{ unique: true, fields: ['attemptId', 'position'] }],
  },
);

export class TraineeTicker extends TimestampedModel<InferAttributes<TraineeTicker>, InferCreationAttributes<TraineeTicker>> {
  declare userId: string;
  declare robloxId: string;
}
TraineeTicker.init(
  {
    userId: { type: DataTypes.STRING, primaryKey: true },
    robloxId: { type: DataTypes.STRING, allowNull: false },
  },
  { sequelize, modelName: 'TraineeTicker', tableName: 'trainee_tickers' },
);

/**
 * Roblox accounts holding Staff in the main group as of the last Staff tracker run (src/lib/mainStaff.ts). Read-only
 * tracking: the bot compares this with the group to record who gained or lost Staff, and never changes a rank.
 */
export class StaffTracker extends TimestampedModel<InferAttributes<StaffTracker>, InferCreationAttributes<StaffTracker>> {
  declare robloxId: string;
  /** The data/mainstaff.json department that last earned them Staff, so a demotion can say which one they left. */
  declare department: CreationOptional<string | null>;
}
StaffTracker.init(
  {
    robloxId: { type: DataTypes.STRING, primaryKey: true },
    department: { type: DataTypes.STRING, allowNull: true },
  },
  { sequelize, modelName: 'StaffTracker', tableName: 'el_staff' },
);

/** Job counters used for automatic medals. */
export type JobCounter = 'RIS' | 'BT' | 'RMP' | 'RS' | 'ME';

export class JobTracker extends TimestampedModel<InferAttributes<JobTracker>, InferCreationAttributes<JobTracker>> {
  declare userId: string;
  declare RIS: CreationOptional<number>;
  declare BT: CreationOptional<number>;
  declare RMP: CreationOptional<number>;
  declare RS: CreationOptional<number>;
  declare ME: CreationOptional<number>;
}
JobTracker.init(
  {
    userId: { type: DataTypes.STRING, primaryKey: true },
    RIS: { type: DataTypes.INTEGER, defaultValue: 0, allowNull: false },
    BT: { type: DataTypes.INTEGER, defaultValue: 0, allowNull: false },
    RMP: { type: DataTypes.INTEGER, defaultValue: 0, allowNull: true },
    RS: { type: DataTypes.INTEGER, defaultValue: 0, allowNull: true },
    ME: { type: DataTypes.INTEGER, defaultValue: 0, allowNull: true },
  },
  { sequelize, modelName: 'JobTracker', tableName: 'job_trackers' },
);

export class Medal extends TimestampedModel<InferAttributes<Medal>, InferCreationAttributes<Medal>> {
  declare uuid: string;
  declare userId: string;
  declare medal: string;
  declare type: string;
}
Medal.init(
  {
    uuid: { type: DataTypes.STRING, primaryKey: true },
    userId: { type: DataTypes.STRING, allowNull: false },
    medal: { type: DataTypes.STRING, allowNull: false },
    type: { type: DataTypes.STRING, allowNull: false },
  },
  { sequelize, modelName: 'Medal', tableName: 'medals' },
);

export class CasinoAccount extends TimestampedModel<InferAttributes<CasinoAccount>, InferCreationAttributes<CasinoAccount>> {
  declare userId: string;
  declare credit: CreationOptional<number>;
  declare totalStaked: CreationOptional<number>;
  declare totalWon: CreationOptional<number>;
  declare totalLost: CreationOptional<number>;
  declare balance: CreationOptional<number>;
}
// Amounts are DOUBLE because payouts can be fractional (0.75x slots, 2.5x blackjack);
// SQLite tolerated fractions in its INTEGER columns, Postgres does not.
CasinoAccount.init(
  {
    userId: { type: DataTypes.STRING, allowNull: false, primaryKey: true },
    credit: { type: DataTypes.DOUBLE, defaultValue: 0, allowNull: false },
    totalStaked: { type: DataTypes.DOUBLE, defaultValue: 0, allowNull: false },
    totalWon: { type: DataTypes.DOUBLE, defaultValue: 0, allowNull: false },
    totalLost: { type: DataTypes.DOUBLE, defaultValue: 0, allowNull: false },
    balance: { type: DataTypes.DOUBLE, defaultValue: 0, allowNull: false },
  },
  { sequelize, modelName: 'CasinoAccount', tableName: 'casino_accounts' },
);

export class Croupier extends TimestampedModel<InferAttributes<Croupier>, InferCreationAttributes<Croupier>> {
  declare croupierId: string;
  declare communityPot: CreationOptional<number>;
}
Croupier.init(
  {
    croupierId: { type: DataTypes.STRING, allowNull: false, primaryKey: true },
    communityPot: { type: DataTypes.DOUBLE, defaultValue: 0, allowNull: false },
  },
  { sequelize, modelName: 'Croupier', tableName: 'casino_croupiers' },
);

/**
 * Token balances carried over from the old Engineering and Logistics spreadsheet, keyed by Roblox ID because the
 * spreadsheet never had Discord IDs. A row is paid out once, when its Roblox account is linked to a member
 * (see claimLegacyTokens). Claimed rows are kept, so re-running the import cannot pay anyone twice.
 */
export class LegacyTokens extends TimestampedModel<InferAttributes<LegacyTokens>, InferCreationAttributes<LegacyTokens>> {
  declare robloxId: string;
  /** Username as written in the spreadsheet, for reference only. */
  declare username: string;
  declare amount: number;
  declare claimedBy: CreationOptional<string | null>;
  declare claimedAt: CreationOptional<Date | null>;
}
LegacyTokens.init(
  {
    robloxId: { type: DataTypes.STRING, primaryKey: true },
    username: { type: DataTypes.STRING, allowNull: false },
    amount: { type: DataTypes.INTEGER, allowNull: false },
    claimedBy: { type: DataTypes.STRING, defaultValue: null, allowNull: true },
    claimedAt: { type: DataTypes.DATE, defaultValue: null, allowNull: true },
  },
  { sequelize, modelName: 'LegacyTokens', tableName: 'legacy_tokens' },
);

export type EventKind =
  | 'log_submitted'
  | 'log_approved'
  | 'log_denied'
  | 'tokens_awarded'
  | 'tokens_spent'
  | 'tokens_adjusted'
  | 'medal_awarded'
  /** A slash command finished. meta: command, group, subcommand, outcome (ok, denied, error), ms. */
  | 'command_used'
  /** One settled casino round. meta: game, bet and returned in credits (returned includes the stake on a win). */
  | 'casino_round'
  | 'member_suspended'
  | 'member_unsuspended'
  /** meta.outcome: not_el, unverified, not_in_group, kicked or kick_failed. */
  | 'member_left'
  /** A member linked their Roblox account for the first time. */
  | 'member_verified'
  /**
   * An admin changed or cleared a member's linked Roblox account (/admin relink). refId is the new Roblox ID (null when
   * cleared). meta: oldRobloxId, newRobloxId, forced, movedFrom (Discord ID the link was taken from, if forced), reason.
   */
  | 'member_relinked'
  /** Staff passed or failed an exam on its written section. refId is the attempt id. */
  | 'exam_reviewed'
  | 'nitro_boost'
  | 'temp_role_granted'
  /** refId is the drive id. meta: rolesRemoved, kicked, failures. */
  | 'verify_drive_finished'
  /**
   * The Staff tracker saw one member gain or lose main-group Staff (src/lib/mainStaff.ts). refId is the Roblox ID,
   * subjectId the linked Discord ID if any. meta: action ('promote' gained Staff, 'demote' lost it), source 'scan', and
   * department (+ departmentRank on promote) from data/mainstaff.json when known. Rows from before the bot stopped
   * syncing (2026-11) may also have track, untrack or failed actions, other sources, dryRun, attempted and error.
   */
  | 'main_staff_synced'
  /**
   * One Staff tracker run. meta: mode 'observe', checked (Staff now), promote, demote, baseline (first run after the
   * switch; no per-member events). Older sync runs have dryRun and track/untrack/none/failed counts instead of mode.
   */
  | 'main_staff_scan';

/**
 * Append-only history for the stats dashboard (src/lib/events.ts). Pending logs are deleted when reviewed and balances
 * are running totals, so this is the only record of what happened when. Rows are never updated or deleted.
 * actorId is who did it (reviewer, moderator, buyer; null for scheduled jobs), subjectId is whose tokens or log it was.
 */
export class Event extends Model<InferAttributes<Event>, InferCreationAttributes<Event>> {
  declare id: CreationOptional<number>;
  declare occurredAt: CreationOptional<Date>;
  declare kind: EventKind;
  declare actorId: CreationOptional<string | null>;
  declare subjectId: CreationOptional<string | null>;
  /** Tokens moved. Positive for awards and spending alike; tokens_adjusted is signed. */
  declare amount: CreationOptional<number | null>;
  /** The TokenLog/BuildLog keyId or another record this event belongs to. */
  declare refId: CreationOptional<string | null>;
  declare meta: CreationOptional<Record<string, unknown> | null>;
}
Event.init(
  {
    id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
    occurredAt: { type: DataTypes.DATE, defaultValue: DataTypes.NOW, allowNull: false },
    kind: { type: DataTypes.STRING, allowNull: false },
    actorId: { type: DataTypes.STRING, defaultValue: null, allowNull: true },
    subjectId: { type: DataTypes.STRING, defaultValue: null, allowNull: true },
    amount: { type: DataTypes.INTEGER, defaultValue: null, allowNull: true },
    refId: { type: DataTypes.STRING, defaultValue: null, allowNull: true },
    meta: { type: DataTypes.JSONB, defaultValue: null, allowNull: true },
  },
  {
    sequelize,
    modelName: 'Event',
    tableName: 'el_events',
    timestamps: false,
    indexes: [{ fields: ['kind', 'occurredAt'] }, { fields: ['actorId'] }, { fields: ['refId'] }],
  },
);

/** One run of a scheduled job (src/lib/jobs/runJob.ts). finishedAt is null while it runs or if the bot died mid-run. */
export class JobRun extends Model<InferAttributes<JobRun>, InferCreationAttributes<JobRun>> {
  declare id: CreationOptional<number>;
  declare job: string;
  declare startedAt: CreationOptional<Date>;
  declare finishedAt: CreationOptional<Date | null>;
  declare ok: CreationOptional<boolean | null>;
  declare error: CreationOptional<string | null>;
}
JobRun.init(
  {
    id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
    job: { type: DataTypes.STRING, allowNull: false },
    startedAt: { type: DataTypes.DATE, defaultValue: DataTypes.NOW, allowNull: false },
    finishedAt: { type: DataTypes.DATE, defaultValue: null, allowNull: true },
    ok: { type: DataTypes.BOOLEAN, defaultValue: null, allowNull: true },
    error: { type: DataTypes.TEXT, defaultValue: null, allowNull: true },
  },
  { sequelize, modelName: 'JobRun', tableName: 'job_runs', timestamps: false, indexes: [{ fields: ['job', 'startedAt'] }] },
);

/** Latest result of each health check (src/lib/health.ts), one row per check. Grafana alerts on these. */
export class HealthCheck extends Model<InferAttributes<HealthCheck>, InferCreationAttributes<HealthCheck>> {
  declare name: string;
  declare ok: boolean;
  declare detail: CreationOptional<string | null>;
  declare checkedAt: Date;
}
HealthCheck.init(
  {
    name: { type: DataTypes.STRING, primaryKey: true },
    ok: { type: DataTypes.BOOLEAN, allowNull: false },
    detail: { type: DataTypes.TEXT, defaultValue: null, allowNull: true },
    checkedAt: { type: DataTypes.DATE, allowNull: false },
  },
  { sequelize, modelName: 'HealthCheck', tableName: 'health_checks', timestamps: false },
);

export type VerifyDriveStatus = 'staged' | 'active' | 'awaiting_confirm' | 'running' | 'done' | 'cancelled';

/**
 * A verification drive (src/lib/verifyDrive.ts): unverified E&L members get the Unverified role and are pinged until the
 * deadline, then an admin confirms removing them from E&L and the Roblox group. At most one drive is open at a time.
 */
export class VerifyDrive extends TimestampedModel<InferAttributes<VerifyDrive>, InferCreationAttributes<VerifyDrive>> {
  declare id: CreationOptional<number>;
  declare startedBy: string;
  /** A placeholder while staged; set for real when the first ping starts the countdown. */
  declare deadline: Date;
  declare unverifiedRoleId: string;
  declare lastPingAt: CreationOptional<Date | null>;
  declare warnedAt: CreationOptional<Date | null>;
  declare status: CreationOptional<VerifyDriveStatus>;
  declare previewMessageId: CreationOptional<string | null>;
}
VerifyDrive.init(
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    startedBy: { type: DataTypes.STRING, allowNull: false },
    deadline: { type: DataTypes.DATE, allowNull: false },
    unverifiedRoleId: { type: DataTypes.STRING, allowNull: false },
    lastPingAt: { type: DataTypes.DATE, defaultValue: null, allowNull: true },
    warnedAt: { type: DataTypes.DATE, defaultValue: null, allowNull: true },
    status: { type: DataTypes.STRING, defaultValue: 'active', allowNull: false },
    previewMessageId: { type: DataTypes.STRING, defaultValue: null, allowNull: true },
  },
  { sequelize, modelName: 'VerifyDrive', tableName: 'verify_drives', indexes: [{ fields: ['status'] }] },
);

/**
 * A key for the public token API (src/lib/api), normally one per game. Only a SHA-256 hash of the key is stored; the
 * key itself is shown once by /admin api-key create. Revoked keys are kept so their history in el_events has a name.
 */
export class ApiKey extends TimestampedModel<InferAttributes<ApiKey>, InferCreationAttributes<ApiKey>> {
  declare id: CreationOptional<string>;
  declare name: string;
  /** The first characters of the key (e.g. el_live_AbC1), so a key can be recognised without storing it. */
  declare prefix: string;
  declare hash: string;
  /** Discord ID of whoever created it. */
  declare createdBy: string;
  declare lastUsedAt: CreationOptional<Date | null>;
  declare revokedAt: CreationOptional<Date | null>;
}
ApiKey.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    name: { type: DataTypes.STRING, allowNull: false },
    prefix: { type: DataTypes.STRING, allowNull: false },
    hash: { type: DataTypes.STRING, allowNull: false, unique: true },
    createdBy: { type: DataTypes.STRING, allowNull: false },
    lastUsedAt: { type: DataTypes.DATE, defaultValue: null, allowNull: true },
    revokedAt: { type: DataTypes.DATE, defaultValue: null, allowNull: true },
  },
  { sequelize, modelName: 'ApiKey', tableName: 'api_keys' },
);

/**
 * The stored result of a token API award sent with an Idempotency-Key, so a retried request (Roblox HttpService
 * timeouts are common) returns the first result instead of paying twice. The primary key makes the claim race-safe.
 */
export class ApiIdempotency extends TimestampedModel<InferAttributes<ApiIdempotency>, InferCreationAttributes<ApiIdempotency>> {
  declare apiKeyId: string;
  declare idempotencyKey: string;
  /** The Roblox ID and body of the first request; reusing the key for a different request is rejected. */
  declare fingerprint: string;
  declare body: Record<string, unknown>;
}
ApiIdempotency.init(
  {
    apiKeyId: { type: DataTypes.UUID, primaryKey: true },
    idempotencyKey: { type: DataTypes.STRING(128), primaryKey: true },
    fingerprint: { type: DataTypes.TEXT, allowNull: false },
    body: { type: DataTypes.JSONB, allowNull: false },
  },
  { sequelize, modelName: 'ApiIdempotency', tableName: 'api_idempotency', indexes: [{ fields: ['createdAt'] }] },
);

/** A message the bot posted for an info panel (src/lib/infoPanels), so /admin panel-update can edit it in place. */
export class PanelMessage extends TimestampedModel<InferAttributes<PanelMessage>, InferCreationAttributes<PanelMessage>> {
  declare id: CreationOptional<number>;
  declare panelId: string;
  declare channelId: string;
  /** 0-based order of the message within the panel. */
  declare position: number;
  declare messageId: string;
}
PanelMessage.init(
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    panelId: { type: DataTypes.STRING, allowNull: false },
    channelId: { type: DataTypes.STRING, allowNull: false },
    position: { type: DataTypes.INTEGER, allowNull: false },
    messageId: { type: DataTypes.STRING, allowNull: false },
  },
  {
    sequelize,
    modelName: 'PanelMessage',
    tableName: 'panel_messages',
    indexes: [{ unique: true, fields: ['panelId', 'channelId', 'position'] }],
  },
);
