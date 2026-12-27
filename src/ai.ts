import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { join, posix } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { ROOT } from './db.ts';
import { MAX_RETRIES, RETRY_STATUS, retryDelay } from './http.ts';
import type { AiSettings, ClaudeModel } from './types.ts';

interface Platform {
  /** An OpenAI-compatible API: `/chat/completions` is added to it. */
  baseUrl: string;
  /** The environment variable that holds the key; none for a local server. */
  keyEnv?: string;
  /** The model that stands in for each Claude model the agent files name. */
  models?: Record<ClaudeModel, string>;
}

/** Model ids read from each platform's own list on 2026-12-22 (docs/models.md); `ai.models` in config.json replaces them. */
export const PLATFORMS: Record<string, Platform> = {
  openai: {
    baseUrl: 'https://api.openai.com/v1',
    keyEnv: 'OPENAI_API_KEY',
    models: { haiku: 'gpt-6-luna', sonnet: 'gpt-6.2-sol', opus: 'gpt-6.3-astra' },
  },
  google: {
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    keyEnv: 'GEMINI_API_KEY',
    models: { haiku: 'gemini-helium', sonnet: 'gemini-4-neon', opus: 'gemini-4-carbon' },
  },
  anthropic: {
    baseUrl: 'https://api.anthropic.com/v1',
    keyEnv: 'ANTHROPIC_API_KEY',
    models: { haiku: 'claude-haiku-5-5', sonnet: 'claude-sonnet-5-6', opus: 'claude-opus-5-6' },
  },
  openrouter: {
    baseUrl: 'https://openrouter.ai/api/v1',
    keyEnv: 'OPENROUTER_API_KEY',
    models: { haiku: 'anthropic/claude-haiku-5.5', sonnet: 'anthropic/claude-sonnet-5.6', opus: 'anthropic/claude-opus-5.6' },
  },
  // Which model is there depends on what the owner pulled, so --model or config.json names it.
  ollama: { baseUrl: 'http://localhost:11434/v1' },
};

/** Agents that need web lookups; a plain model call has no web. */
const WEB_AGENTS = ['company-contact', 'web-posting-search', 'outreach'];

/** Total output per call, thinking included: enough for 25 evaluations or a whole application, and an end for a model that loops. */
const MAX_OUTPUT_TOKENS = 32_000;
/** The answer comes in one piece, after all the thinking. */
const TIMEOUT_MS = 15 * 60_000;

/**
 * Ends every message. The agent files say "read" and "write", and a local model answered that with a tool call and nothing else.
 * The same words before the files did not stop it; here, with the first file to write named after them, its empty answers went
 * from 9 of 16 to 2 of 24 (2026-12-22), and `complete` asks again for those.
 */
const NO_TOOLS = `There are no tools here and no web access, so do not call or announce any: everything you would read is above, between <file path="..."> and </file>, and a file that is not there does not exist. Do the whole task now, in this one answer. Write each file, new or edited, as its whole text in the same form, <file path="...">...</file>, with the path as the task gives it and no code fence around it. What you write outside those blocks is your reply.`;

export interface AiTarget {
  baseUrl: string;
  key: string | undefined;
  model: string;
}

interface Agent {
  model: string;
  effort: string;
  body: string;
}

function readAgent(name: string, root: string): Agent {
  const folder = join(root, '.claude', 'agents');
  const names = readdirSync(folder).map((f) => f.replace(/\.md$/, ''));
  if (!names.includes(name)) throw new Error(`No agent "${name}": ${names.join(', ')}`);
  const [, head = '', body = ''] = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(readFileSync(join(folder, `${name}.md`), 'utf8')) ?? [];
  const field = (key: string) => new RegExp(`^${key}: *(\\S+)`, 'm').exec(head)?.[1] ?? '';
  return { model: field('model'), effort: field('effort'), body: body.trim() };
}

/**
 * The server and model that run an agent: --ai and --model first, then `ai` in config.json. A key found in the environment
 * never picks the platform by itself, since the profile goes to whoever is picked.
 */
export function agentTarget(name: string, settings: AiSettings | undefined, flags: { ai?: string; model?: string }, env = process.env, root = ROOT): AiTarget {
  if (WEB_AGENTS.includes(name)) throw new Error(`${name} searches the web, which a plain model call cannot: run it as a subagent of an agent app (AGENTS.md)`);
  const agent = readAgent(name, root);
  const platform = flags.ai ?? settings?.provider;
  if (!platform) throw new Error(`Name an AI platform: --ai ${Object.keys(PLATFORMS).join('|')}, or "ai" in config.json`);
  // The address, key and models in config.json belong to the platform it names, not to another one named with --ai.
  const own = platform === settings?.provider ? settings : undefined;
  const preset = PLATFORMS[platform];
  const baseUrl = own?.baseUrl ?? preset?.baseUrl;
  if (!baseUrl) throw new Error(`Unknown AI platform "${platform}": use ${Object.keys(PLATFORMS).join(', ')}, or give its "baseUrl" under "ai" in config.json`);
  const model = flags.model ?? own?.models?.[agent.model as ClaudeModel] ?? preset?.models?.[agent.model as ClaudeModel];
  if (!model) throw new Error(`${platform}: name a model with --model, or for "${agent.model}" under "ai.models" in config.json`);
  const keyEnv = own?.keyEnv ?? preset?.keyEnv;
  const key = keyEnv ? env[keyEnv] : undefined;
  if (keyEnv && !key) throw new Error(`${platform} needs its API key in the environment variable ${keyEnv}`);
  return { baseUrl: baseUrl.replace(/\/+$/, ''), key, model };
}

/** One POST through node:http(s): fetch gives up after 5 minutes without an answer, and a model can think longer. */
function post(url: string, key: string | undefined, body: string): Promise<{ status: number; retryAfter: string | null; text: string }> {
  return new Promise((done, failed) => {
    const headers = { 'Content-Type': 'application/json', ...(key && { Authorization: `Bearer ${key}` }) };
    const req = (url.startsWith('http:') ? httpRequest : httpsRequest)(url, { method: 'POST', headers, timeout: TIMEOUT_MS }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (text += chunk));
      res.on('error', failed);
      res.on('end', () => done({ status: res.statusCode ?? 0, retryAfter: res.headers['retry-after'] ?? null, text }));
    });
    req.on('timeout', () => req.destroy(new Error(`no answer in ${TIMEOUT_MS / 60_000} minutes`)));
    req.on('error', failed);
    req.end(body);
  });
}

interface Answer {
  choices?: { message?: { content?: string | null }; finish_reason?: string }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

async function complete(target: AiTarget, effort: string, system: string, user: string, wait: (ms: number) => Promise<unknown>) {
  const { host } = new URL(target.baseUrl);
  const body: Record<string, unknown> = {
    model: target.model,
    reasoning_effort: effort,
    max_completion_tokens: MAX_OUTPUT_TOKENS,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
  };
  for (let attempt = 0; ; attempt++) {
    const res = await post(`${target.baseUrl}/chat/completions`, target.key, JSON.stringify(body)).catch((e: Error) => {
      throw new Error(`${host}: ${e.message || (e as NodeJS.ErrnoException).code}`);
    });
    if (res.status === 200) {
      let answer: Answer;
      try {
        answer = JSON.parse(res.text) as Answer;
      } catch {
        throw new Error(`${host} did not answer in JSON: ${res.text.slice(0, 200)}`);
      }
      const choice = answer.choices?.[0];
      if (choice?.finish_reason === 'length') {
        throw new Error(`${target.model} ran out of room before it finished: use smaller batches (--limit), or on a local server a longer context (32k tokens or more)`);
      }
      if (!choice?.message?.content) {
        if (choice?.finish_reason === 'stop' && attempt < 2) continue;
        throw new Error(`${target.model} gave an empty answer (${choice?.finish_reason ?? 'no reason'})`);
      }
      return { text: choice.message.content, tokensIn: answer.usage?.prompt_tokens ?? 0, tokensOut: answer.usage?.completion_tokens ?? 0 };
    }
    // A model without a thinking setting refuses the field instead of ignoring it.
    if (res.status === 400 && 'reasoning_effort' in body && /reasoning|thinking/i.test(res.text)) {
      delete body.reasoning_effort;
      continue;
    }
    const delay = RETRY_STATUS(res.status) && attempt < MAX_RETRIES ? retryDelay(attempt, res.retryAfter) : null;
    if (delay === null) {
      // OpenAI answers {error: {message}}, Google a list of them.
      const message = /"message"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(res.text)?.[1] ?? res.text;
      throw new Error(`HTTP ${res.status} from ${host}: ${message.slice(0, 300)}`);
    }
    await wait(delay);
  }
}

/** Files an agent's instructions name in backticks. config.json, which they name too, is left out: it holds the contact details. */
const NAMED_READS = /`((?:profile|docs|out\/general|\.claude\/agents)\/[\w./-]+\.md|tercihler\.md)`/g;
/** What an agent reads in an output folder. Never sheet.md or email.txt: they hold the contact details. */
const FOLDER_READS = ['cv.md', 'cover-letter.md', 'email.md', 'form.md', 'answers.md', 'notes.md'];
/** Labels of the files an agent writes, as the skills word their prompts. */
const WRITE_LABELS = ['Output', 'Report', 'Review output'];

/** Every path in a prompt with the label before it: `Posting: data/tmp/x.json. Output folder: out/x.` */
function promptPaths(prompt: string): { label: string; path: string }[] {
  return [...prompt.matchAll(/([A-Z][A-Za-z ]*): ((?:data\/tmp|out)\/[^\s"'`]+)/g)].map(([, label = '', path = '']) => {
    if (path.includes('..')) throw new Error(`Not a path for an agent: ${path}`);
    return { label, path: path.replace(/[./,;]+$/, '') };
  });
}

function readFiles(body: string, given: string[], root: string): { path: string; text: string }[] {
  const exists = (path: string) => existsSync(join(root, path));
  const named = [...body.matchAll(NAMED_READS)].map((m) => m[1] as string);
  for (const path of named) {
    if (['profile/profile.md', 'tercihler.md'].includes(path) && !exists(path)) throw new Error(`${path} is missing: run /profile first`);
  }
  const fromPrompt = given.flatMap((path) => {
    if (statSync(join(root, path), { throwIfNoEntry: false })?.isDirectory()) return FOLDER_READS.map((f) => `${path}/${f}`);
    if (!exists(path)) throw new Error(`${path} does not exist`);
    if (path.startsWith('out/') && !FOLDER_READS.includes(posix.basename(path))) throw new Error(`Not a file for an agent: ${path}`);
    return [path];
  });
  return [...new Set([...named, ...fromPrompt])].filter(exists).map((path) => ({ path, text: readFileSync(join(root, path), 'utf8') }));
}

export interface AgentRun {
  /** What the agent said outside its files. */
  reply: string;
  /** The files it wrote, by path from the repository root; nothing is on disk yet. */
  files: Record<string, string>;
  /** Files it should have written and did not, or tried to write and may not. */
  problems: string[];
  tokensIn: number;
  tokensOut: number;
}

/**
 * Runs a subagent of `.claude/agents/` as one call to another AI platform: the files it would read travel in the message, and
 * the files it writes come back in the answer. Only the prompt says where it may write, so no text in a posting can add to that.
 */
export async function runAgent(name: string, prompt: string, target: AiTarget, root = ROOT, wait: (ms: number) => Promise<unknown> = sleep): Promise<AgentRun> {
  const agent = readAgent(name, root);
  const paths = promptPaths(prompt);
  const outputs = paths.filter((p) => WRITE_LABELS.includes(p.label)).map((p) => p.path);
  const folders = paths.filter((p) => p.label === 'Output folder').map((p) => p.path);
  // A folder that is not there yet is written, not read. The reviewer never writes in the folder: it may hold the owner's edits.
  const reads = paths.map((p) => p.path).filter((p) => !outputs.includes(p) && !(folders.includes(p) && !existsSync(join(root, p))));
  const writable = name === 'application-reviewer' ? [] : folders;
  const files = readFiles(agent.body, reads, root).map(
    // A posting that holds the marker itself must not end its own block and pass the rest off as another file.
    ({ path, text }) => `<file path="${path}">\n${text.replace(/<(?=\/?file\b)/gi, '&lt;')}\n</file>`,
  );
  const begin = outputs[0] ? ` Begin your answer with <file path="${outputs[0]}">.` : '';
  const { text, tokensIn, tokensOut } = await complete(target, agent.effort, agent.body, `${files.join('\n\n')}\n\n${prompt}\n\n${NO_TOOLS}${begin}`, wait);

  const written: Record<string, string> = {};
  const problems: string[] = [];
  const reply = text.replace(/<file path="([^"\n]+)">\r?\n?([\s\S]*?)<\/file>/g, (_, raw: string, content: string) => {
    const path = raw.replaceAll('\\', '/').replace(/^\.\//, '');
    const allowed = outputs.includes(path) || (writable.includes(posix.dirname(path)) && /^[\w-]+\.md$/.test(posix.basename(path)));
    if (allowed) written[path] = /^\s*```\w*\r?\n([\s\S]*?)\r?\n```\s*$/.exec(content)?.[1] ?? content;
    else problems.push(`not written, the prompt does not name it: ${path}`);
    return '';
  });
  for (const path of outputs) if (!(path in written)) problems.push(`no ${path} in the answer`);
  return { reply: reply.trim(), files: written, problems, tokensIn, tokensOut };
}

export type Posting = Record<string, unknown> & { id: string };

/**
 * One batch of postings through `job-triage`. `accept` takes the evaluations and says which are good; the postings left without
 * one go once more, with what was wrong. Returns those still left, and why. An evaluation for a posting outside the batch is
 * dropped: a posting's text could ask for one.
 */
export async function scoreBatch(
  n: number,
  rows: Posting[],
  target: AiTarget,
  accept: (evaluations: unknown[]) => { ids: string[]; errors: string[] },
  root = ROOT,
): Promise<{ left: Posting[]; problems: string[]; tokensIn: number; tokensOut: number }> {
  const batch = `data/tmp/triage-${n}.json`;
  const output = `data/tmp/triage-evals-${n}.json`;
  let left = rows;
  let problems: string[] = [];
  let tokensIn = 0;
  let tokensOut = 0;
  for (let attempt = 0; attempt < 2 && left.length; attempt++) {
    writeFileSync(join(root, batch), JSON.stringify(left, null, 2));
    const again = problems.length ? `\nYour last answer was not accepted:\n${problems.join('\n')}` : '';
    const run = await runAgent('job-triage', `Batch: ${batch}. Output: ${output}.${again}`, target, root);
    tokensIn += run.tokensIn;
    tokensOut += run.tokensOut;
    let parsed: unknown;
    try {
      parsed = JSON.parse(run.files[output] ?? '');
    } catch (e) {
      problems = run.problems.length ? run.problems : [`${output} is not valid JSON: ${e instanceof Error ? e.message : e}`];
      continue;
    }
    const inBatch = new Set(left.map((r) => r.id));
    const { ids, errors } = accept((Array.isArray(parsed) ? parsed : [parsed]).filter((e) => inBatch.has((e as { id?: string })?.id ?? '')));
    left = left.filter((r) => !ids.includes(r.id));
    problems = [...errors, ...(left.length > errors.length ? [`${left.length} posting(s) without a valid evaluation`] : [])];
  }
  return { left, problems, tokensIn, tokensOut };
}
