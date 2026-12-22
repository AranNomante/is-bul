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
