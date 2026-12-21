// An on-screen Tamil keyboard for typing names without a Tamil keyboard installed.
//
// Letters join the way Tamil is written: tap a consonant, then a vowel, and they combine into one
// letter (க + ஆ = கா). The ் key makes a pure consonant (க்). The keyboard sits at the bottom of
// the window and types into whichever box opened it; the box keeps its cursor, and every key
// saves like normal typing.

const VOWELS = ['அ', 'ஆ', 'இ', 'ஈ', 'உ', 'ஊ', 'எ', 'ஏ', 'ஐ', 'ஒ', 'ஓ', 'ஔ'];
// vowel → the sign it becomes after a consonant (அ is already part of the consonant)
const SIGN = { அ: '', ஆ: 'ா', இ: 'ி', ஈ: 'ீ', உ: 'ு', ஊ: 'ூ', எ: 'ெ', ஏ: 'ே', ஐ: 'ை', ஒ: 'ொ', ஓ: 'ோ', ஔ: 'ௌ' };
const CONSONANTS = ['க', 'ங', 'ச', 'ஞ', 'ட', 'ண', 'த', 'ந', 'ப', 'ம', 'ய', 'ர', 'ல', 'வ', 'ழ', 'ள', 'ற', 'ன'];
const GRANTHA = ['ஜ', 'ஷ', 'ஸ', 'ஹ', 'க்ஷ', 'ஸ்ரீ'];
const PULLI = '்';
const BASE = new Set([...CONSONANTS, ...GRANTHA.filter((g) => g.length === 1), 'ஷ']);

let kb = null;
let target = null;

function build() {
  kb = document.createElement('div');
  kb.className = 'tamil-kb';
  kb.setAttribute('role', 'group');
  kb.setAttribute('aria-label', 'Tamil keyboard');
  kb.hidden = true;
  const key = (ch, cls = '', label = ch, title = '') =>
    `<button type="button" class="tk ${cls}" data-k="${ch}"${title ? ` title="${title}"` : ''} lang="ta">${label}</button>`;
  kb.innerHTML = `
    <div class="tk-head">
      <span class="tk-title">தமிழ் keyboard</span>
      <span class="tk-tip">Tap a letter, then a vowel: <b lang="ta">க</b> + <b lang="ta">ஆ</b> = <b lang="ta">கா</b>. Use <b lang="ta">்</b> for <b lang="ta">க்</b>.</span>
      <span class="tk-preview" aria-live="polite" lang="ta"></span>
    </div>
    <div class="tk-row">${VOWELS.map((v) => key(v, 'vowel')).join('')}${key('ஃ', 'vowel')}</div>
    <div class="tk-row">${CONSONANTS.slice(0, 9).map((c) => key(c)).join('')}${key(PULLI, 'pulli', 'க்', 'Pure consonant (pulli)')}</div>
    <div class="tk-row">${CONSONANTS.slice(9).map((c) => key(c)).join('')}</div>
    <div class="tk-row">${GRANTHA.map((c) => key(c, 'grantha')).join('')}${key('.', '', '.')}${key('-', '', '-')}</div>
    <div class="tk-row tk-actions">
      <button type="button" class="tk wide" data-act="paste">Paste</button>
      <button type="button" class="tk space" data-k=" ">space</button>
      <button type="button" class="tk wide" data-act="back" aria-label="Delete">⌫</button>
      <button type="button" class="tk wide done" data-act="done">Done</button>
    </div>`;
  document.body.append(kb);
  // keep the cursor in the box: buttons must not take focus
  kb.addEventListener('mousedown', (e) => e.preventDefault());
  kb.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || !target) return;
    if (b.dataset.k !== undefined) type(b.dataset.k);
    else if (b.dataset.act === 'back') backspace();
    else if (b.dataset.act === 'paste') paste();
    else if (b.dataset.act === 'done') closeTamilKeyboard();
  });
}

function edit(fn) {
  const t = target;
  const start = t.selectionStart ?? t.value.length;
  const end = t.selectionEnd ?? t.value.length;
  const { text, caret } = fn(t.value.slice(0, start), t.value.slice(end));
  t.value = text;
  t.setSelectionRange(caret, caret);
  t.dispatchEvent(new Event('input', { bubbles: true })); // saves like typing
  preview();
}

function type(ch) {
  edit((before, after) => {
    const last = before.slice(-1);
    // consonant + vowel → one letter
    if (ch in SIGN && BASE.has(last)) {
      const out = before + SIGN[ch];
      return { text: out + after, caret: out.length };
    }
    const out = before + ch;
    return { text: out + after, caret: out.length };
  });
}

function backspace() {
  edit((before, after) => {
    // remove one Tamil letter: a vowel sign or pulli goes first, leaving the consonant
    const out = before.slice(0, -1);
    return { text: out + after, caret: out.length };
  });
}

async function paste() {
  let text = '';
  try {
    // the desktop app reads the clipboard itself (no permission pop-up); browsers ask
    const cm = window.__TAURI__?.clipboardManager;
    text = cm ? await cm.readText() : await navigator.clipboard.readText();
  } catch {
    /* empty clipboard, or not allowed here */
  }
  target?.focus();
  if (!text) {
    note(`Copy the name first (from WhatsApp, a message or a website), then press ${/Mac|iPhone|iPad/.test(`${navigator.platform || ''} ${navigator.userAgent || ''}`) ? '⌘' : 'Ctrl'}+V in the box.`);
    return;
  }
  edit((before, after) => {
    const out = before + text.trim();
    return { text: out + after, caret: out.length };
  });
}

function note(msg) {
  const p = kb.querySelector('.tk-preview');
  p.textContent = msg;
  p.classList.add('is-note');
}
function preview() {
  const p = kb.querySelector('.tk-preview');
  p.classList.remove('is-note');
  p.textContent = target?.value || '';
}

/** Opens the keyboard for an input box. */
export function openTamilKeyboard(input) {
  if (!kb) build();
  target = input;
  kb.hidden = false;
  document.body.classList.add('has-tamil-kb');
  input.focus();
  const end = input.value.length;
  input.setSelectionRange(end, end);
  preview();
  input.scrollIntoView({ block: 'nearest' });
}
export function closeTamilKeyboard() {
  if (!kb) return;
  kb.hidden = true;
  target = null;
  document.body.classList.remove('has-tamil-kb');
}
/** The keyboard follows its box: closes when that box goes away (e.g. another person is picked). */
export function tamilKeyboardTarget() {
  return target;
}
