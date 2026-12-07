import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fillContact, leftovers, pdfName } from '../src/pdf.ts';

test('fillContact fills the placeholders it has values for and takes out the rest with their separators', () => {
  const md = 'City, Turkey · [email] · [phone] · [LinkedIn] · [GitHub] · [website]\n\nMail me at [email].';
  const { text, missing } = fillContact(md, { email: 'a@b.c', github: 'github.com/x' });
  assert.equal(text, 'City, Turkey · a@b.c · github.com/x\n\nMail me at a@b.c.');
  assert.deepEqual(missing, ['[phone]', '[LinkedIn]', '[website]']);
});

test('fillContact takes out a leading placeholder with the separator after it', () => {
  const { text, missing } = fillContact('[email] · [GitHub]\nNext line', { github: 'github.com/x' });
  assert.equal(text, 'github.com/x\nNext line');
  assert.deepEqual(missing, ['[email]']);
});

test('fillContact takes out a field given as an empty string without listing it', () => {
  const { text, missing } = fillContact('[email] · [website]', { email: 'a@b.c', website: '' });
  assert.equal(text, 'a@b.c');
  assert.deepEqual(missing, []);
});

test('fillContact without contact details lists only placeholders present', () => {
  const { text, missing } = fillContact('No separators, just [GitHub].');
  assert.equal(text, 'No separators, just .');
  assert.deepEqual(missing, ['[GitHub]']);
});

test('leftovers finds brackets and TODOs but not Markdown links or ordinary words', () => {
  const md = 'See [my repo](https://x.y). Led [...] work. TODO: metric. [Company Name] rocks. XX users. Tuned insert batches; todo app.';
  assert.deepEqual(leftovers(md), ['[...]', 'TODO', '[Company Name]', 'XX']);
});

test('pdfName uses an ASCII form of the name, or the plain kind without one', () => {
  assert.equal(pdfName('Çağrı Işık Öztürk', 'cv'), 'Cagri-Isik-Ozturk-CV.pdf');
  assert.equal(pdfName('Ada Lovelace', 'cover-letter'), 'Ada-Lovelace-Cover-Letter.pdf');
  assert.equal(pdfName(undefined, 'cv'), 'cv.pdf');
});
