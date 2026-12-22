import { postingFor } from './match.js';

// data.json and the PDFs are read from this folder at each click, so a new round needs no reload of the extension.
const file = async (name) => {
  const res = await fetch(chrome.runtime.getURL(name), { cache: 'no-store' });
  if (!res.ok) throw new Error(`${name} is missing: run node src/cli.ts filler`);
  return res;
};

const base64 = async (name) => {
  let bytes = '';
  for (const b of new Uint8Array(await (await file(name)).arrayBuffer())) bytes += String.fromCharCode(b);
  return btoa(bytes);
};

async function fill(tab) {
  const { contact, postings } = await (await file('data.json')).json();
  const posting = postingFor(tab.url, postings);
  if (!posting) return ['?', 'No prepared posting has this page as its form. Open the link from the sheet, or prepare the posting first.'];
  const files = {};
  for (const [kind, f] of Object.entries(posting.files)) files[kind] = { name: f.name, data: await base64(f.path) };
  const target = { tabId: tab.id };
  await chrome.scripting.executeScript({ target, files: ['fill.js'] });
  const [{ result }] = await chrome.scripting.executeScript({ target, func: (input) => isbulFill(input), args: [{ contact, answers: posting.answers, files }] });
  if (!result) throw new Error('The page did not answer');
  const { filled, left } = result;
  if (!filled.length && !left.length) return ['0', 'No empty field on this page. If the form is inside a frame, open its own page from the sheet.'];
  return [left.length ? String(left.length) : 'ok', `${posting.name}: ${filled.length} filled.${left.length ? ` Left to you: ${left.join('; ')}` : ''} Check everything, then submit it yourself.`];
}

chrome.action.onClicked.addListener(async (tab) => {
  const [text, title] = await fill(tab).catch((e) => ['!', String(e.message ?? e)]);
  await chrome.action.setBadgeText({ tabId: tab.id, text });
  await chrome.action.setTitle({ tabId: tab.id, title });
});
