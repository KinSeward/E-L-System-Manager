import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { CHANNELS } from '../constants';
import { OPTION_LETTERS, type ExamDefinition, type LoadedExam, type QuestionBank, type WrittenQuestion } from './types';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

const DEFINITIONS: ExamDefinition[] = [
  {
    id: 'trainee',
    name: 'E&L - Trainee Exam',
    description: 'Trainee → Junior Logistics Technician',
    bankFile: 'trainee.json',
    questionCount: 12,
    passMark: 12,
    failCooldownMs: 2 * HOUR,
    requirements: {
      robloxRanks: [2],
      rankText: 'You must be a Trainee in the E&L group to take this exam.',
      // minTotalBuilds: 1,
      // buildsText: 'You need to be an assistant on at least 1 build before you can take the Trainee Exam.',
    },
    promotion: { robloxRank: 3, rankName: 'Junior Logistics Technician' },
    passAnnouncementChannel: CHANNELS.TRAINEE_EXAM_RESULTS,
    clearsTraineeTicker: true,
  },
  {
    id: 'specialist',
    name: 'E&L - Specialist Exam',
    description: 'Logistics Technician → Specialist Logistics Technician',
    bankFile: 'specialist.json',
    questionCount: 19,
    guaranteedCategories: { 'Building Evaluation': 2, 'Chainsaw use': 1, 'Location Finding': 2 },
    passMark: 18,
    failCooldownMs: 48 * HOUR,
    requirements: {
      robloxRanks: [4],
      rankText: 'You must be a Logistics Technician in the E&L group to take this exam.',
      minTotalTokens: 1000,
      minTotalJobs: 25,
      buildsText: 'You need to have completed at least 10 builds before you can take the Specialist Exam.',
    },
    promotion: { robloxRank: 5, rankName: 'Specialist Logistics Technician' },
    passAnnouncementChannel: CHANNELS.TRAINEE_EXAM_RESULTS,
    written: { enabled: false, questionCount: 3 },
    developersOnly: false,
  },
];

/** Loads and checks a bank. Throws at startup rather than letting a broken bank reach members. */
function loadExam(definition: ExamDefinition): LoadedExam {
  const bank = JSON.parse(readFileSync(join(__dirname, 'banks', definition.bankFile), 'utf8')) as QuestionBank;
  const where = `Exam "${definition.id}" (${definition.bankFile})`;
  if (!Array.isArray(bank.questions)) throw new Error(`${where} has no questions array`);

  const questionsById = new Map<number, (typeof bank.questions)[number]>();
  const imagePaths = new Map<number, string>();
  const seenIds = new Set<number>();
  const missingImages: string[] = [];
  for (const question of bank.questions) {
    if (seenIds.has(question.id)) throw new Error(`${where} has duplicate question id ${question.id}`);
    seenIds.add(question.id);
    const keys = Object.keys(question.options ?? {});
    if (keys.length !== OPTION_LETTERS.length || !OPTION_LETTERS.every((letter) => keys.includes(letter))) {
      throw new Error(`${where}: question ${question.id} must have exactly the options A, B, C and D`);
    }
    if (!OPTION_LETTERS.includes(question.correctAnswer)) throw new Error(`${where}: question ${question.id} has no valid correctAnswer`);
    if (question.disabled === true) continue;
    if (question.image !== undefined) {
      const path = findImage(question.image);
      if (!path) {
        missingImages.push(`${question.id} (${question.image})`);
        continue;
      }
      const { size } = statSync(path);
      if (size > MAX_IMAGE_BYTES) {
        console.warn(`${where}: image for question ${question.id} is over ${MAX_IMAGE_BYTES / 1024 / 1024}MB, so it is left out`);
        continue;
      }
      imagePaths.set(question.id, path);
    }
    questionsById.set(question.id, question);
  }
  if (missingImages.length) {
    console.warn(`${where}: left out ${missingImages.length} image question(s) with no file in banks/images: ${missingImages.join(', ')}`);
  }
  if (questionsById.size < definition.questionCount) {
    throw new Error(`${where} has ${questionsById.size} questions but the exam asks ${definition.questionCount}`);
  }
  if (definition.passMark < 1 || definition.passMark > definition.questionCount) throw new Error(`${where} has an invalid pass mark`);

  const guaranteed = Object.entries(definition.guaranteedCategories ?? {});
  let guaranteedTotal = 0;
  for (const [category, count] of guaranteed) {
    if (!Number.isInteger(count) || count < 1) throw new Error(`${where}: guaranteed category "${category}" needs a whole number of 1 or more`);
    const available = [...questionsById.values()].filter((question) => question.category === category).length;
    if (available < count) {
      throw new Error(`${where}: guaranteed category "${category}" needs ${count} question(s) but the bank has ${available} that can be asked`);
    }
    guaranteedTotal += count;
  }
  if (guaranteedTotal > definition.questionCount) {
    throw new Error(`${where} guarantees ${guaranteedTotal} questions but the exam only asks ${definition.questionCount}`);
  }

  const writtenById = new Map<number, WrittenQuestion>();
  for (const question of bank.written ?? []) {
    if (writtenById.has(question.id)) throw new Error(`${where} has duplicate written question id ${question.id}`);
    if (!question.prompt?.trim()) throw new Error(`${where}: written question ${question.id} has no prompt`);
    if (!Array.isArray(question.rubric) || question.rubric.length === 0) {
      throw new Error(`${where}: written question ${question.id} has no rubric`);
    }
    writtenById.set(question.id, question);
  }
  const writtenEnabled = definition.written?.enabled === true;
  if (writtenEnabled) {
    const count = definition.written!.questionCount;
    if (count < 1) throw new Error(`${where} has an invalid written question count`);
    if (writtenById.size < count) throw new Error(`${where} has ${writtenById.size} written questions but the exam asks ${count}`);
  }
  return { ...definition, bank, questionsById, imagePaths, writtenById, writtenEnabled };
}

const IMAGE_DIR = join(__dirname, 'banks', 'images');
const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.gif'];
/** Discord's upload limit for bots is 10MB; keep a little headroom. */
const MAX_IMAGE_BYTES = 9.5 * 1024 * 1024;

/** The file for a question's `image`, which may leave off its extension. Null if there is none. */
function findImage(name: string): string | null {
  const base = join(IMAGE_DIR, name);
  if (!base.startsWith(IMAGE_DIR)) return null;
  const candidates = IMAGE_EXTENSIONS.includes(extname(name).toLowerCase()) ? [base] : IMAGE_EXTENSIONS.map((ext) => base + ext);
  return candidates.find((path) => existsSync(path)) ?? null;
}

export const EXAMS: ReadonlyMap<string, LoadedExam> = new Map(DEFINITIONS.map((definition) => [definition.id, loadExam(definition)]));

export function getExam(id: string): LoadedExam | undefined {
  return EXAMS.get(id);
}
