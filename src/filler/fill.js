/**
 * Fills the application form of the page it runs in, and never sends it. background.js injects it when the owner clicks the button.
 *
 * It types into empty, visible fields only, picks options that match an answer word for word, and attaches the PDFs. It clicks radio
 * buttons, checkboxes, list options and pressed-state option buttons, nothing else: Lever's "Submit application" is a plain
 * type="button", so a button's type alone proves nothing. It sends no key events, and any submit while it runs is stopped.
 */
async function isbulFill({ contact, answers, files }) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const text = (el) => (el?.innerText || el?.textContent || '').replace(/\s+/g, ' ').trim();
  const norm = (s) =>
    (s ?? '')
      .toLowerCase()
      .replace(/ı/g, 'i')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\((?:required|optional|erforderlich)[^)]*\)/g, ' ')
      .replace(/[^\p{L}\p{N}+]+/gu, ' ')
      .trim();

  // Every element of the page, open shadow roots included: some forms (SmartRecruiters) keep all their fields in them.
  const deep = (root) => [...root.querySelectorAll('*')].flatMap((el) => [el, ...(el.shadowRoot ? deep(el.shadowRoot) : [])]);
  const all = (selector) => deep(document).filter((el) => el.matches(selector));

  // Statements only the owner can make, private data, and fields that are a trap for bots.
  const NEVER =
    /password|passport|\bnational id|identity (?:number|card)|social security|\bssn\b|date of birth|birth ?da(?:y|te)|\biban\b|bank account|\bgender\b|\brace\b(?! condition)|ethnic|veteran|disabilit|sexual|\bpronouns?\b|\bi (?:agree|consent|certify|confirm|acknowledge|accept|understand)\b|privacy (?:policy|notice)|terms (?:and conditions|of (?:use|service))|\bconsent\b|signature|kvkk|aydinlatma metni|acik riza|kisisel veriler(?:im|iniz)|onayliyorum|kabul ediyorum|dogum tarih|kimlik n(?:o|umara)|cinsiyet|datenschutz|einwillig|geburtsdatum|geschlecht|privacy acknowledg|leave (?:this )?(?:field )?(?:blank|empty)/;
  // Another person's details, and a name in its local script.
  const NOT_OWN = /\b(?:refer\w*|manager|recruiter|supervisor|emergency|friend|colleague|local)\b/;
  // The usual fields, by label or by the field's own name ("candidate.name", "_systemfield_email", "first_name").
  const own = '(?:(?:your|legal|current|candidate|systemfield|complete|full) )*';
  const CONTACT = [
    [new RegExp(`^${own}(?:first ?name|given name|vorname|adiniz)$`), contact.first],
    [new RegExp(`^${own}(?:last ?name|surname|family name|nachname|soyadiniz)$`), contact.last],
    [new RegExp(`^${own}(?:name|name and surname|first and last name|vor und nachname|ad soyad|adiniz soyadiniz)$`), contact.name],
    [new RegExp(`^${own}e ?mail(?: address| adresse| adresi)?$`), contact.email],
    [new RegExp(`^${own}(?:mobile )?(?:tele)?(?:phone|fon|fonnummer)(?: number)?$`), contact.phone],
    [/^.{0,40}\blinked ?in\b.{0,30}$/, contact.linkedin],
    [/^.{0,40}\bgithub\b.{0,30}$/, contact.github],
    [new RegExp(`^${own}(?:personal )?(?:website|portfolio|blog)(?: url| link)?$`), contact.website],
    [new RegExp(`^${own}(?:location|city|location city|address city region country)$`), contact.location],
    [new RegExp(`^${own}country(?: of residence)?$`), contact.country],
  ];

  /** The text around controls that no label names: the smallest ancestor that says more than its options, unless it holds another field. */
  const around = (els, own = '') => {
    for (let box = els[0].parentElement; box && box !== document.body && box.tagName !== 'FORM'; box = box.parentElement) {
      if (!els.every((el) => box.contains(el))) continue;
      if ([...box.querySelectorAll('input:not([type=hidden]), textarea, select')].some((el) => !els.includes(el) && !(el.type === 'checkbox' && els[0].tagName === 'BUTTON'))) return '';
      if (norm(text(box)).length > norm(own).length) return text(box);
    }
    return '';
  };
  // A question the form has redrawn meanwhile is off the page, and its root has no getElementById.
  const named = (el) => (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).map((id) => text(id && el.getRootNode().getElementById?.(id))).join(' ').trim();
  const labelOf = (el) => [...(el.labels ?? [])].map(text).find(Boolean) || named(el) || el.getAttribute('aria-label') || around([el]) || el.placeholder || '';
  const groupLabel = (els, options) => {
    const box = els[0].closest('fieldset, [role=radiogroup], [role=group]');
    return text(box?.querySelector('legend')) || (box && named(box)) || around(els, options.join(' '));
  };

  /** The short text around an upload whose own label says only "choose a file", up through shadow hosts. */
  const section = (el) => {
    for (let x = el; (x = x.parentElement ?? x.getRootNode().host) && x !== document.body; ) {
      const s = norm(text(x));
      if (s.length > 200) break;
      if (/autofill|autocomplete|\bimport\b|resume|\bcv\b|lebenslauf|curriculum|ozgecmis|cover|anschreiben|on yazi/.test(s)) return s;
    }
    return '';
  };

  const questions = answers.map(([q, a]) => [norm(q), a]).sort((a, b) => b[0].length - a[0].length);
  /** The prepared answer to a question: the same words, or one the start of the other (help text after a question, a shortened heading). */
  const answerTo = (label) => {
    const l = norm(label);
    if (!l || NEVER.test(l)) return null;
    const starts = (long, short) => short.length >= 12 && long.startsWith(`${short} `);
    const answer = (questions.find(([q]) => q === l) ?? questions.find(([q]) => starts(l, q) || starts(q, l)))?.[1] ?? null;
    // A list may spell the home city's country another way.
    return answer === contact.location[0] ? contact.location : answer;
  };
  const contactFor = (el, label) => {
    if (NEVER.test(norm(label)) || NOT_OWN.test(norm(label))) return null;
    if (el.type === 'email') return contact.email;
    if (el.type === 'tel') return contact.phone;
    const keys = [label, el.name, el.id].map(norm);
    return CONTACT.find(([re]) => keys.some((k) => re.test(k)))?.[1] ?? null;
  };

  /** The index of the one option an answer names, or -1: the same text, "Yes" for "Yes, as a contractor", or "Turkey (+90)" for "Turkey". */
  const pick = (answer, options) => {
    for (const a of [answer].flat()) {
      const line = a.trim().split('\n')[0];
      const tests = [
        (o) => o.trim().toLowerCase() === line.toLowerCase(),
        (o) => norm(o) === norm(line),
        (o) => o && line.toLowerCase().startsWith(o.toLowerCase()) && /^\s*[.,;:(–-]/.test(line.slice(o.length)),
        (o) => norm(line).length > 3 && norm(o).startsWith(`${norm(line)} `),
      ];
      for (const test of tests) {
        const hits = options.flatMap((o, i) => (test(o) ? [i] : []));
        if (hits.length === 1) return hits[0];
        if (hits.length) break;
      }
    }
    return -1;
  };

  const say = (el, ...types) => types.forEach((type) => el.dispatchEvent(new Event(type, { bubbles: true, composed: type === 'input' })));
  const set = (el, value) => {
    const proto = { TEXTAREA: HTMLTextAreaElement, SELECT: HTMLSelectElement }[el.tagName] ?? HTMLInputElement;
    // The prototype's own setter, so that a form built with React sees the change.
    Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(el, value);
    say(el, 'input', 'change');
  };
  const mouse = (el, ...types) => types.forEach((type) => el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window })));

  // A field the reader cannot see is a trap for bots, or a list's own helper.
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    return el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && r.width > 1 && r.height > 1 && r.right + scrollX > 0 && r.bottom + scrollY > 0 && !el.closest('[aria-hidden=true]');
  };
  const isList = (el) => el.getAttribute('role') === 'combobox' || el.getAttribute('aria-autocomplete') === 'list';

  /** A searchable list: open it, type the start of the answer, take the one matching option. */
  const choose = async (el, answer) => {
    const options = () => all('[role=option]').filter((o) => visible(o) && !o.closest('button, a[href]'));
    for (const start of new Set([answer].flat().map((a) => a.split(/[.,;:(\n]/)[0].trim()))) {
      el.focus();
      mouse(el, 'mousedown', 'mouseup');
      set(el, start);
      for (let i = 0; i < 10; i++) {
        await sleep(250);
        const found = options();
        const at = pick(answer, found.map(text));
        if (at < 0) continue;
        mouse(found[at], 'mousedown', 'mouseup', 'click');
        await sleep(100);
        return true;
      }
    }
    set(el, '');
    el.blur();
    return false;
  };

  const stop = (e) => {
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  // Each with its field, and whether that still holds the answer: two questions may have the same label.
  const filled = [];
  const left = [];
  const leave = (label, el) => {
    left.push(label.slice(0, 60) || 'a field without a label');
    el.style.outline = '2px solid orange';
  };
  const mustFill = (el, label) => el.required || el.getAttribute('aria-required') === 'true' || /[*✱]/.test(label);

  // A submit event does not leave its shadow root, so each root gets its own guard.
  const roots = [window, ...deep(document).flatMap((el) => el.shadowRoot ?? [])];
  for (const r of roots) r.addEventListener('submit', stop, true);
  try {
    // Asked again at each step: a form may redraw its fields once it has the CV or an answer, and the old ones are off the page then.
    const fields = () => all('input, textarea, select').filter((el) => !el.disabled && !el.readOnly);

    // Files first: some boards read the CV and fill in fields from it.
    const uploads = fields().filter((el) => el.type === 'file');
    // Attached at an earlier click: some boards empty the input once they have the file.
    const attached = (f) => [document.body.innerText, ...roots.slice(1).map((r) => r.textContent)].some((s) => s.includes(f.name));
    const kept = (f) => attached(f) || all('input[type=file]').some((el) => [...el.files].some((x) => x.name === f.name));
    let cvBox = false;
    let skipped;
    for (const el of uploads) {
      const label = labelOf(el);
      const kindOf = (s) => (/resume|\bcv\b|lebenslauf|curriculum|ozgecmis/.test(s) ? 'cv' : /cover|letter|anschreiben|on yazi/.test(s) ? 'letter' : null);
      const own = kindOf(norm(`${el.name} ${el.id}`)) ?? kindOf(norm(label));
      const around = own ? '' : section(el);
      if (/autofill|\bimport\b/i.test(label) || /autofill|autocomplete|\bimport\b/.test(around)) {
        if (el.files.length) cvBox = true;
        else skipped ??= el;
        continue;
      }
      const kind = own ?? kindOf(around) ?? (uploads.length === 1 ? 'cv' : null);
      if (kind === 'cv') cvBox = true;
      if (el.files.length) continue;
      const f = files[kind];
      if (f && attached(f)) continue;
      const name = kind === 'cv' ? 'CV' : kind === 'letter' ? 'Cover letter' : label;
      if (f) {
        const list = new DataTransfer();
        list.items.add(new File([Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))], f.name, { type: 'application/pdf' }));
        el.files = list.files;
        say(el, 'input', 'change');
        filled.push({ label: name, el, holds: () => kept(f) });
      } else if (el.required || kind === 'cv') leave(name, el);
    }
    // The only box for the CV may be the one that also fills in the form: the owner decides.
    if (skipped && !cvBox && !attached(files.cv)) leave('CV', skipped);
    if (filled.length) await sleep(3000);

    // The first option of a select is usually "Please select". A list shows its choice beside its input, which stays empty.
    const empty = (el) =>
      el.tagName === 'SELECT' ? el.selectedIndex <= 0 : !el.value && !(isList(el) && el.closest('[class*=control]')?.querySelector('[class*=single-value], [class*=singleValue]'));
    const open = (el) =>
      !['file', 'radio', 'checkbox', 'hidden', 'submit', 'button', 'image', 'reset'].includes(el.type) && el.isConnected && visible(el) && empty(el);
    // Answered, though the field may not show it: a list, or a select whose first option is the answer.
    const answered = new Set();
    for (const el of fields()) {
      if (!open(el) || el.type === 'password') continue;
      const label = labelOf(el);
      const holds = () => el.isConnected && (answered.has(el) || !empty(el));
      if (el.tagName === 'SELECT') {
        const answer = answerTo(label) ?? contactFor(el, label);
        const at = answer ? pick(answer, [...el.options].map(text)) : -1;
        if (at === 0) answered.add(el);
        if (at >= 0) {
          set(el, el.options[at].value);
          filled.push({ label, el, holds });
        }
        continue;
      }
      const list = isList(el);
      const answer = answerTo(label) ?? contactFor(el, label);
      let ok = false;
      if (answer && list) ok = await choose(el, answer);
      else if (answer) {
        // "70,000", "70.000" and "70 000" are the same number.
        const value = el.type === 'number' ? (String(answer).replace(/(\d)[.,\s](?=\d{3}(?!\d))/g, '$1').match(/^\d+(?:\.\d+)?/)?.[0] ?? '') : [answer].flat()[0];
        // Never a cut answer: one too long for the field is left to the owner.
        if (value && !(el.maxLength > 0 && value.length > el.maxLength)) {
          el.focus();
          set(el, value);
          el.blur();
          ok = el.value !== '';
        }
      }
      if (ok && list) answered.add(el);
      if (ok) filled.push({ label, el, holds });
    }

    // Radio buttons and checkboxes that share a name are one question; a checkbox alone is a statement, for the owner.
    const groups = () => [...Map.groupBy(fields().filter((el) => ['radio', 'checkbox'].includes(el.type)), (el) => (el.name ? `${el.type} ${el.name}` : el)).values()];
    const chosen = (els) => els.some((el) => el.checked || el.getAttribute('aria-pressed') === 'true');
    const optionsOf = (els) => els.map((el) => (el.tagName === 'BUTTON' ? text(el) : text(el.labels?.[0]) || el.value));
    for (const els of groups()) {
      if (els.length < 2 || chosen(els)) continue;
      const options = optionsOf(els);
      const label = groupLabel(els, options);
      const answer = answerTo(label);
      // Several boxes: one answer per line, or commas between them.
      const ways = !answer ? [] : els[0].type === 'radio' ? [[answer]] : [/\n|,\s*/, /\n/].map((by) => [answer].flat()[0].split(by));
      const wanted = ways.map((way) => way.map((a) => pick(a, options))).find((way) => way.every((i) => i >= 0));
      if (!wanted) continue;
      for (const i of new Set(wanted)) els[i].click();
      filled.push({ label, el: els[0], holds: () => els[0].isConnected && chosen(els) });
    }

    // Ashby's Yes and No: buttons that carry a pressed state.
    const rows = () => [...Map.groupBy(all('button[type=button][aria-pressed]'), (b) => b.parentElement).values()];
    for (const buttons of rows()) {
      if (buttons.length < 2 || chosen(buttons)) continue;
      const options = optionsOf(buttons);
      const label = groupLabel(buttons, options);
      const answer = answerTo(label);
      const at = answer ? pick(answer, options) : -1;
      if (at < 0) continue;
      buttons[at].click();
      filled.push({ label, el: buttons[0], holds: () => buttons[0].isConnected && chosen(buttons) });
    }
    await sleep(300);

    // What is still empty on the page as it is now: an answer may have redrawn or added a field after its turn.
    const lost = filled.filter((x) => !x.holds());
    const check = (label, el, box) => {
      if (mustFill(el, label) || lost.some((x) => x.el === el)) leave(label, box);
    };
    for (const { label, el } of lost) if (el.type === 'file') leave(label, el.isConnected ? el : (all('input[type=file]')[0] ?? el));
    for (const el of fields()) {
      if (open(el) && !answered.has(el)) check(labelOf(el), el, el);
    }
    for (const els of [...groups(), ...rows()]) {
      if (chosen(els)) continue;
      if (els.length > 1) check(groupLabel(els, optionsOf(els)), els[0], els[0].closest('fieldset') ?? els[0].parentElement);
      // A consent is only counted, never ticked. Its box may be hidden behind a drawn one.
      else if (els[0].type === 'checkbox' && [els[0], ...els[0].labels].some(visible)) check(labelOf(els[0]), els[0], els[0].parentElement);
    }
    return { filled: filled.filter((x) => !lost.includes(x)).map((x) => x.label.slice(0, 60)), left };
  } finally {
    for (const r of roots) r.removeEventListener('submit', stop, true);
  }
}
