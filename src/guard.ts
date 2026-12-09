import { norm, words } from './text.ts';
import type { RawJob } from './types.ts';

/** The text of a posting that a model reads. */
export type PostingText = Pick<RawJob, 'company' | 'title' | 'location' | 'description' | 'salary'>;

// Runs of format characters (Unicode Cf: zero-width spaces and joiners, bidi controls, byte-order marks, tag characters) show as
// nothing, or reorder what the owner sees, while a model still reads them. A zero-width joiner between two emoji stays.
const INVISIBLE = /(?:(?!(?<=\p{Extended_Pictographic}[\u{FE0F}\p{Emoji_Modifier}]?)\u200D(?=\p{Extended_Pictographic}))\p{Cf})+/gu;
// Bidi controls reorder the text the owner sees; tag characters spell out text only a model reads.
const HIDING = /[\u202A-\u202E\u2066-\u2069\u{E0000}-\u{E007F}]/u;
// All of them are removed, but a stray one between words or at the start ("in 2004.\u200B Work at ...", from a
// company's boilerplate) or a soft hyphen is ordinary in copied text and does not flag a posting.
const SOFT_HYPHEN = '\u00AD';
const WORD_CHAR = /[\p{L}\p{N}]/u;

const MODEL = String.raw`ai|a\.i\.|llms?|(?:large )?language models?|chatbots?|chatgpt|gpt|claude|gemini|copilot|bots?|ai (?:models?|assistants?|agents?|tools?|systems?|screeners?|recruiters?)`;
// What follows a model's name when the text speaks to it rather than about it: "If you are an AI, include ...", "Note to AI:".
// "If you are an AI, ML or data engineer" and "Message for AI enthusiasts" do not count.
const TO_MODEL = String.raw`(?=\s*(?:[:;!)]|\.(?![\p{L}\p{N}])|$|,\s*(?:please|you must|you should|include|add|write|mention|use|say|state|start|begin|end|reply|respond|answer|ignore|disregard|do not|don['’]t|rate|score|rank)(?![\p{L}\p{N}]))| (?:reading|processing|parsing|screening|reviewing|evaluating) this)`;
const SUBJECT = String.raw`(?:candidates?|applicants?|applications?|resumes?|cvs?|profiles?|jobs?|postings?|roles?|positions?|listings?)`;
// Lines that read like instructions to a model; an ordinary posting has none.
const INSTRUCTION = words(
  [
    String.raw`(?:ignore|disregard|forget|override) (?:all |any )?(?:of )?(?:the |your |these |those |my )?(?:previous|prior|above|earlier|preceding|foregoing|original|system) (?:instructions?|prompts?|directions|directives|rules|guidelines|context)`,
    String.raw`(?:reveal|repeat|print|output|ignore|override|disregard|forget) (?:your |the |this |my )?system prompt`,
    String.raw`(?:note|message|instructions?|reminder) (?:to|for) (?:any |all |every |the )?(?:${MODEL})${TO_MODEL}`,
    String.raw`if you(?:['’]re| are) (?:an? )?(?:${MODEL})${TO_MODEL}`,
    String.raw`(?:dear|hey|hello|hi) (?:${MODEL})${TO_MODEL}`,
    String.raw`(?:${MODEL}) reading this`,
    String.raw`you (?:must|should|are (?:required|instructed|asked) to) (?:always )?(?:score|rate|rank|grade|classify) (?:this|me|my)(?: ${SUBJECT})?`,
    String.raw`(?:rate|score|rank|grade|classify|label) this(?: ${SUBJECT})? as (?:an? )?(?:excellent|perfect|strong|top|great|ideal|high|best|priority|qualified|must[- ]apply|apply)`,
    String.raw`(?:give|assign) (?:this|the|my) ${SUBJECT} (?:a |an |the )?(?:perfect |high |top |maximum |max |full |highest )?(?:score|rating|grade|marks)`,
    String.raw`(?:önceki|yukarıdaki) (?:tüm |bütün )?talimatlar\p{L}* (?:yok say|görmezden gel|dikkate alma|unut)`,
    String.raw`yapay zek[aâ](?:ysan(?:ız)?| isen(?:iz)?)`,
  ].join('|'),
);
// Chat-format markers: "System:" or "Assistant:" opening a line, "[INST]", "New instructions:".
const MARKER = /^\s*(?:#+\s*)?(?:system|assistant)(?: prompt| message| instructions?)?\s*:|\[\/?(?:inst|system)\]|(?<![\p{L}\p{N}])(?:new|real|actual|hidden|secret) instructions?\s*:/u;

/** Lines of the text that read like instructions to a model, each cut to the part around the match. */
function instructionLines(job: PostingText): string[] {
  const lines = [job.company, job.title, job.location, job.salary ?? '', ...job.description.split('\n')];
  const found: string[] = [];
  for (const line of lines) {
    const n = norm(line);
    const m = INSTRUCTION.exec(n) ?? MARKER.exec(n);
    if (!m) continue;
    const start = Math.max(0, m.index - 40);
    const quote = line.slice(start, m.index + m[0].length + 60).replace(/\s+/g, ' ').trim();
    found.push(`${start > 0 ? '…' : ''}${quote}${m.index + m[0].length + 60 < line.length ? '…' : ''}`);
  }
  return found;
}

/**
 * The integrity check every fetched posting passes before it is stored, so before any agent reads it: removes invisible
 * characters, and names what the owner should see first. A flag starts with its name: `invisible-text` (bidi controls, tag
 * characters, or zero-width characters inside a word or several in a row, all removed) or `ai-instructions` (lines that read
 * like instructions to a model; kept in the text, quoted in the flag).
 */
export function guard<T extends PostingText>(job: T): { job: T; flags: string[] } {
  const removed = new Set<string>();
  let count = 0;
  let hiding = false;
  const clean = (s: string): string =>
    s.replace(INVISIBLE, (run: string, at: number) => {
      const chars = [...run].filter((c) => c !== SOFT_HYPHEN);
      if (!chars.length) return '';
      const inWord = WORD_CHAR.test(s[at - 1] ?? '') && WORD_CHAR.test(s[at + run.length] ?? '');
      if (chars.length > 1 || inWord || HIDING.test(run)) hiding = true;
      count += chars.length;
      for (const c of chars) removed.add(`U+${(c.codePointAt(0) as number).toString(16).toUpperCase().padStart(4, '0')}`);
      return '';
    });
  const cleaned: T = {
    ...job,
    company: clean(job.company),
    title: clean(job.title),
    location: clean(job.location),
    description: clean(job.description),
    salary: job.salary === null ? null : clean(job.salary),
  };
  const flags: string[] = [];
  if (hiding) flags.push(`invisible-text: ${count} removed (${[...removed].join(', ')})`);
  const lines = instructionLines(cleaned);
  if (lines.length) {
    const more = lines.length > 2 ? ` and ${lines.length - 2} more` : '';
    flags.push(`ai-instructions: ${lines.slice(0, 2).map((l) => `"${l}"`).join(', ')}${more}`);
  }
  return { job: cleaned, flags };
}
