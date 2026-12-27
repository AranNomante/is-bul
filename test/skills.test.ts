import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from '../src/db.ts';

const read = (...path: string[]) => readFileSync(join(ROOT, ...path), 'utf8').replaceAll('\r\n', '\n');
const names = readdirSync(join(ROOT, '.claude', 'skills')).sort();

// Other agent apps load skills from .agents/skills; Claude Code's copy stays the only one with the procedure.
test('every command has a pointer in .agents/skills with the same name and description', () => {
  assert.deepEqual(readdirSync(join(ROOT, '.agents', 'skills')).sort(), names);
  for (const name of names) {
    const description = /^description: .+$/m.exec(read('.claude', 'skills', name, 'SKILL.md'))?.[0];
    assert.equal(
      read('.agents', 'skills', name, 'SKILL.md'),
      `---\nname: ${name}\n${description}\n---\n\nRead \`AGENTS.md\` at the repository root, then \`.claude/skills/${name}/SKILL.md\`, and follow that procedure.\n`,
    );
  }
});

test('AGENTS.md names every command', () => {
  assert.ok(read('AGENTS.md').includes(`${names.map((n) => `\`${n}\``).join(', ')}.`));
});

// Two sessions at once would read each other's posting.
test('/tailor, /check and /interview name their temporary files after the posting', () => {
  for (const name of ['tailor', 'check', 'interview']) {
    const files = read('.claude', 'skills', name, 'SKILL.md').match(/data\/tmp\/(?!cv\.txt)[^\s`"]+/g) ?? [];
    assert.ok(files.length, name);
    for (const file of files) assert.match(file, /<fid>|\{id\}/, name);
  }
});

test('/scan names its batch files after the lane, so scans of two lanes at once keep apart', () => {
  const files = read('.claude', 'skills', 'scan', 'SKILL.md').match(/data\/tmp\/(?:batch|evals)-[^\s`"]+/g) ?? [];
  assert.ok(files.length);
  for (const file of files) assert.match(file, /-<fl>-/);
});
