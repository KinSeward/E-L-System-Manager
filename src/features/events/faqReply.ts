import { EmbedBuilder } from 'discord.js';
import type { Message } from 'discord.js';
import { elEmbed } from '../../lib/embeds';

// Answers common questions posted in chat. Matching is deliberately loose keyword ordering, e.g.
// "how do I get junior?" matches because "how" and "get" both come before "junior".

const BOT_CMDS = 'https://discord.com/channels/1204054562311512084/1204113013850902622';
const RANK_STRUCTURE = 'https://trello.com/c/qczdDIkh/13-rank-structure';

interface FaqEntry {
  /** Does the message ask about this topic? The first entry whose topic matches is the only one considered. */
  topic: (msg: string) => boolean;
  /** Is it phrased as a question we answer? */
  asked: (msg: string) => boolean;
  title: string;
  description: string;
}

/** True if any of `words` appears in `msg` before `target` does. */
function anyBefore(msg: string, words: string[], target: string) {
  const at = msg.indexOf(target);
  return words.some((word) => msg.includes(word) && msg.indexOf(word) < at);
}

const FAQ: FaqEntry[] = [
  {
    topic: (m) => !m.includes('why') && m.includes('junior') && anyBefore(m, ['get', 'promote', 'rank', 'exam', 'become'], 'junior'),
    asked: (m) => anyBefore(m, ['how', 'what'], 'junior'),
    title: '"How do I get promoted to Junior?"',
    description:
      `To get promoted to Junior, you have to pass the [Trainee Exam](${RANK_STRUCTURE}). \n \n ` +
      `The Trainee Exam is designed to test your knowledge on our trello, and can be taken by completing the Google Form found on the trello. \n ` +
      `*Please note, make sure you have thoroughly read through the entire trello as it tests your knowledge on the entire thing.*`,
  },
  {
    topic: (m) => !m.includes('why') && m.includes('token') && anyBefore(m, ['get', 'earn', 'are', 'do', 'make'], 'token'),
    asked: (m) => anyBefore(m, ['how', 'what'], 'token'),
    title: '"What are tokens, and how do they work?"',
    description:
      `Tokens are what Engineering & Logistics use to promote themselves inside of the department, and are typically *earnt* through completing in-game duties. \n \n ` +
      `To earn tokens, you must complete a duty and run the **/logging token-log** command inside of the [#bot-cmds](${BOT_CMDS}) channel. \n \n ` +
      `The amount of tokens you earn is based on the duty you complete, and can be found in the [Token Economy](https://trello.com/c/YyvnNyWA) card.`,
  },
  {
    topic: (m) => m.includes('fail') && (m.includes('exam') || m.includes('test')),
    asked: (m) => anyBefore(m, ['how', 'what', 'why'], 'fail'),
    title: '"Why did I fail the Trainee Exam?"',
    description:
      `The Trainee Exam is designed to test your knowledge on our trello, and covers many of the cards spread across it. ` +
      `If you've failed the exam, it is likely because you missed information on one of them, so make sure you read EVERY card before trying again - the answers for each question lie inside the trello.`,
  },
  {
    topic: (m) =>
      !m.includes('why') &&
      !m.includes('specialist') &&
      ['logistics technician', 'logi tech', 'logi technician'].some((name) => m.includes(name)) &&
      anyBefore(m, ['get', 'promote', 'rank', 'become'], 'tech'),
    asked: (m) => anyBefore(m, ['how', 'what'], 'tech'),
    title: '"How do I get promoted to Logistics Technician?"',
    description: `To become a Logistics Technician, you must have 200 tokens and attend a Technician Duty Orientation. To read about this more, click [here](${RANK_STRUCTURE}).`,
  },
];

export async function replyToFaq(message: Message<true>) {
  const msg = message.content.toLowerCase();
  if (msg.length >= 65 || !['how', 'what', 'why'].some((word) => msg.includes(word))) return;

  const entry = FAQ.find((faq) => faq.topic(msg));
  if (!entry?.asked(msg)) return;

  const embed = elEmbed().setTitle(entry.title).setDescription(entry.description).setTimestamp();
  await message.reply({ embeds: [embed] }).catch(() => console.log('Failed to reply to FAQ question'));
}
