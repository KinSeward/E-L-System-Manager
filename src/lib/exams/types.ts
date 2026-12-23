// Application exams: a member presses the application panel, the bot checks they qualify, then runs a
// multiple-choice exam in their DMs. Passing promotes them on Roblox. Each exam is one entry in registry.ts.
// An exam may also have a written section (see WrittenSection and written.ts), which staff mark before promotion.

export const OPTION_LETTERS = ['A', 'B', 'C', 'D'] as const;
export type OptionLetter = (typeof OPTION_LETTERS)[number];

export interface BankQuestion {
  id: number;
  category: string;
  question: string;
  options: Record<OptionLetter, string>;
  correctAnswer: OptionLetter;
  explanation?: string;
  /**
   * An image shown above the question: a file in ./banks/images, named with or without its extension
   * (e.g. "dockyard" finds dockyard.png/.jpg/.jpeg/.webp/.gif). Until that file exists the question is left out of
   * the exam, so image questions can be written before their screenshots are added.
   */
  image?: string;
  disabled?: boolean;
}

/** An open-ended scenario for the written section. The rubric is what a marker (staff, later an LLM) checks for. */
export interface WrittenQuestion {
  id: number;
  category: string;
  prompt: string;
  rubric: string[];
}

export interface QuestionBank {
  title: string;
  questions: BankQuestion[];
  /** Written prompts. Only used when the exam's `written` section is enabled. */
  written?: WrittenQuestion[];
}

/** What a member needs before the exam is sent to their DMs. Every set field must be met. Verification is always required. */
export interface ExamRequirements {
  /** Allowed E&L Roblox group ranks (checked live). */
  robloxRanks?: number[];
  /** Shown when the Roblox rank doesn't qualify, e.g. "You must be a Trainee in the E&L group." */
  rankText?: string;
  /** Discord roles the member must have (all of them). */
  discordRoles?: string[];
  /** Minimum token balance. Only checked, never spent. */
  minTokens?: number;
  /** Minimum lifetime tokens earned (UserData.totaltokens), e.g. "1,000 total tokens". Spending doesn't lower it. */
  minTotalTokens?: number;
  /**
   * Minimum approved build logs + token logs combined, lifetime. A log counts for its submitter and for every assistant
   * on it. Counted from the event history (el_events), so logs approved before it existed are not included.
   */
  minTotalJobs?: number;
  /** Minimum approved build logs, lifetime, submitted or assisted. */
  minTotalBuilds?: number;
  /** Shown instead of the default message when minTotalBuilds isn't met, e.g. "You need to be an assistant on a build." */
  buildsText?: string;
  /** Minimum approved token logs, lifetime, submitted or assisted. */
  minTotalTokenLogs?: number;
}

export interface ExamPromotion {
  /** E&L Roblox group rank number to move the member to on a pass. */
  robloxRank: number;
  rankName: string;
}

/**
 * A written section after the multiple choice. Members who pass the multiple choice answer `questionCount` drawn
 * prompts, then staff pass or fail the attempt in the review channel before any promotion.
 */
export interface WrittenSection {
  /** The on/off switch. Off: a multiple-choice pass promotes straight away. */
  enabled: boolean;
  questionCount: number;
}

export interface ExamDefinition {
  /** Stored on attempts; never change it once attempts exist. */
  id: string;
  name: string;
  /** One-line description shown in the picker when a member qualifies for several exams. */
  description: string;
  /** JSON file in src/lib/exams/banks. */
  bankFile: string;
  questionCount: number;
  /**
   * Questions every attempt must include, as category → how many, e.g. { 'Building Evaluation': 2, 'Chainsaw use': 1 }.
   * Category names must match the bank exactly. These count towards questionCount; the rest are drawn at random from
   * the whole bank (which can add more from the same categories).
   */
  guaranteedCategories?: Record<string, number>;
  passMark: number;
  failCooldownMs: number;
  requirements: ExamRequirements;
  promotion: ExamPromotion;
  written?: WrittenSection;
  /** Channel that gets a public "has passed" post after a successful promotion. */
  passAnnouncementChannel?: string;
  /** Removes the member's TraineeTicker after a successful promotion (Trainee exam only). */
  clearsTraineeTicker?: boolean;
  /** Hidden from everyone except DEVELOPER_USER_IDS, for testing an exam before it opens. */
  developersOnly?: boolean;
}

/** An exam with its bank loaded, indexed by question id. */
export interface LoadedExam extends ExamDefinition {
  bank: QuestionBank;
  /** Only the questions that can be asked: disabled questions and image questions whose image file is missing are left out. */
  questionsById: Map<number, BankQuestion>;
  /** Absolute path of each image question's file, by question id. */
  imagePaths: Map<number, string>;
  writtenById: Map<number, WrittenQuestion>;
  /** True when the written section is switched on for this exam. */
  writtenEnabled: boolean;
}
