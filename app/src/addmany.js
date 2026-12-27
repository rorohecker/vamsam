// "Add several at once": a list of brothers & sisters or children, one name per line, as they
// are written on an old family chart. Each name gets a likely "man / woman", which can be changed.

import { S, P, mutate, shortName, fullName, parentLinks, unionsOf, linksOfUnion, newPerson, newUnion, newLink } from './model.js';
import { siblingFamily } from './add.js';
import { esc } from './tree.js';

const words = (s) => new Set(s.split(/\s+/));
// names whose ending would mislead the rules below
const MEN = words(`ambi mani hari ravi murthy murthi moorthy moorthi swamy swami samy sami balaji kutty chamu chamukutty chidambara sai avi
  krishna rama siva shiva surya raja aditya narayana harihara subbarama venkata chandra datta arya bala
  subramania viswanatha sattanatha gopalakrishna ramakrishna sivaramakrishna karthi bharathi sastri sastry shastri
  ayyadorai dorai durai thambi vanchi pazhani palani gandhi appa ganapathi ganapathy pasupathi pasupathy
  venkatachalapathy dhandapani chakrapani veerapandi sabapathy sabapathi umapathy umapathi kasi babu`);
const WOMEN = words(`lakshmi laxmi sitalakshmi sitalaxmi seethalakshmi janaki gnanam visalam karpakam kalpakam kamalam
  alamelu ponnammal rajam pankajam kanakam thangam mangalam nagalakshmi meenakshi kamakshi visalakshi
  parvathy parvati saraswathi saraswathy saraswati savitri savithri gayathri gayatri sharadambal
  abhirami ananthi mythili maithili vaidehi rukmini lali lalli paru parukutty parukutti ammukutty kunju
  chellam sornam swarnam thaiyal kothai andal padma uma hema rema roopa jaya vijaya girija`);

/** The likely gender of a Tamil / South Indian given name: 'male', 'female', or '' when unsure. */
export function guessGender(name) {
  const all = String(name || '').toLowerCase().replace(/[^a-z\s]/g, ' ').trim().split(/\s+/).filter((w) => w.length > 1);
  if (!all.length) return '';
  if (all.some((w) => /^(ammal|amma|devi|bai|begum|kumari)$/.test(w))) return 'female';
  if (all.length > 1 && all.slice(1).some((w) => /^(pattar|sastri|sastrigal)$/.test(w)) && !WOMEN.has(all[0])) {
    // a title only men used (Iyer is left out: it is a family name for women too); a clearly feminine first name still wins
    if (!/(ammal|lakshmi|laxmi|mathi|vathi|valli)$/.test(all[0])) return 'male';
  }
  const w = all[0];
  if (WOMEN.has(w)) return 'female';
  if (MEN.has(w)) return 'male';
  if (/(ammal|ambal|lakshmi|laxmi|lakshmy|valli|mathi|vathi|vathy|devi|kumari|priya|latha|lata|akshi|eswari|mol|tal|chal|veni)$/.test(w)) return 'female';
  if (/(ram|raam|ratnam|rathnam|sundaram|shanmugam|arumugam|manickam|selvam|chidambaram|lingam|sivam|prakasam|chalam|nayagam)$/.test(w)) return 'male';
  if (/(krishna|rama|natha|narayana|dharana|swamy|swami|samy|murthy|murthi|moorthy|dorai|durai|appa|ayya|pathy|pathi)$/.test(w)) return 'male';
  if (/(an|ar|en|er|on|sh|th|dh|raj|nath|esh|iv|av|ev|it|in|un|jit|deep|dev|kumar|hul|hil|nil|pal|ay|k|n|r|t|d|j)$/.test(w) && !/(lin|rin|leen|reen)$/.test(w)) return 'male';
  if (/(a|i|ee|am|y|ie)$/.test(w)) return 'female';
  return '';
}

/** One name per line; bullets, numbers and commas from a pasted list are tidied away. */
export function readNames(text) {
  return String(text || '')
    .split(/[\n,;]+/)
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+\s*[.)])\s*/, '').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

/** Opens the dialog; resolves with the ids of the people added (empty if cancelled). */
export function openAddMany(dialog, personId) {
  const p = P(personId);
  const name = esc(shortName(p));
  const families = parentLinks(personId).filter((x) => x.link.type !== 'step');
  const couples = unionsOf(personId).filter((u) => u.partners.length === 2);
  const solo = unionsOf(personId).find((u) => u.partners.length === 1);
  const label = (u) => u.partners.map((x) => esc(shortName(P(x)))).join(' & ');
  // where the new people hang: under someone's parents, or under them and a partner
  const places = [
    ...(families.length
      ? families.map(({ union }) => [`s:${union.id}`, `Brothers & sisters of ${name}${union.partners.length ? ` (children of ${label(union)})` : ''}`])
      : [['s:new', `Brothers & sisters of ${name}`]]),
    ...couples.map((u) => [`c:${u.id}`, `Children of ${label(u)}`]),
    [solo ? `c:${solo.id}` : 'c:new', `Children of ${name}${couples.length ? ', other parent not in the tree' : ''}`],
  ];
  dialog.innerHTML = `
    <form method="dialog" class="add-form many-form">
      <h2>Add several at once <span>for ${name}</span></h2>
      <div class="fld"><label for="m-place">They are</label>
        <select id="m-place" name="place">${places.map(([v, l]) => `<option value="${esc(v)}">${l}</option>`).join('')}</select></div>
      <div class="fld"><label for="m-names">Given names, one per line</label>
        <textarea id="m-names" name="names" rows="6" placeholder="Sita&#10;Ramachandran&#10;Kaveri"></textarea></div>
      <div class="grid2">
        <div class="fld"><label for="m-family">Family name for all of them</label><input id="m-family" name="family" autocomplete="off" placeholder="Optional"></div>
        <div class="fld check many-gone"><label><input type="checkbox" name="deceased"> No longer living</label></div>
      </div>
      <div class="many-list" data-list hidden></div>
      <div class="actions">
        <button type="button" class="btn" data-cancel>Cancel</button>
        <button type="submit" class="btn primary" value="ok" disabled>Add to the tree</button>
      </div>
    </form>`;
  const form = dialog.querySelector('form');
  const list = form.querySelector('[data-list]');
  const ok = form.querySelector('[type=submit]');
  const chosen = new Map(); // genders changed by hand, kept while the list is edited
  let rows = [];

  const membersOf = (place) => {
    const [kind, uid] = [place[0], place.slice(2)];
    const have = uid === 'new' ? [] : linksOfUnion(uid).map((l) => l.child);
    return kind === 's' ? [...new Set([personId, ...have])] : have;
  };
  const draw = () => {
    const here = new Set(membersOf(form.place.value).map((id) => (P(id)?.given || '').trim().toLowerCase()).filter(Boolean));
    const seen = new Map();
    rows = readNames(form.names.value).map((given) => {
      const n = (seen.get(given) || 0) + 1;
      seen.set(given, n);
      const key = `${given}|${n}`;
      return { given, key, gender: chosen.get(key) ?? guessGender(given), dup: here.has(given.toLowerCase()) };
    });
    list.hidden = !rows.length;
    list.innerHTML = rows.length
      ? `<p class="fine">Man or woman is guessed from the name. Change any that are wrong.</p>` +
        rows
          .map(
            (r, i) => `<div class="many-row"><span>${esc(r.given)}${r.dup ? ' <small>already there?</small>' : ''}</span>
              <select data-i="${i}" aria-label="${esc(r.given)}: man or woman">${[['male', 'Man'], ['female', 'Woman'], ['', 'Not sure']]
                .map(([v, l]) => `<option value="${v}"${v === r.gender ? ' selected' : ''}>${l}</option>`)
                .join('')}</select></div>`,
          )
          .join('')
      : '';
    ok.disabled = !rows.length;
    ok.textContent = rows.length ? `Add ${rows.length} ${rows.length === 1 ? 'person' : 'people'}` : 'Add to the tree';
  };
  let typedFamily = false;
  const fillFamily = () => {
    if (typedFamily) return;
    const place = form.place.value;
    form.family.value = place[0] === 's' ? siblingFamily(p, place === 's:new' ? 'none' : `u:${place.slice(2)}`) : p.family || '';
  };
  form.names.addEventListener('input', draw);
  form.place.addEventListener('change', () => (fillFamily(), draw()));
  form.family.addEventListener('input', () => (typedFamily = true));
  list.addEventListener('change', (e) => {
    const r = rows[+e.target.dataset.i];
    if (r) chosen.set(r.key, (r.gender = e.target.value));
  });
  form.querySelector('[data-cancel]').addEventListener('click', () => dialog.close('cancel'));
  fillFamily();

  return new Promise((resolve) => {
    dialog.addEventListener(
      'close',
      () => {
        if (dialog.returnValue !== 'ok' || !rows.length) return resolve([]);
        const place = form.place.value;
        const family = form.family.value.trim();
        const living = !form.deceased.checked;
        // one step to undo, however many were added
        resolve(mutate(() => buildMany(place, personId, rows, { family, living })));
      },
      { once: true },
    );
    dialog.returnValue = '';
    dialog.showModal();
    form.names.focus();
  });
}

/** Adds `rows` ([{ given, gender }]) at `place` ('s:' or 'c:' + a couple's id, or 'new'). Call inside mutate. */
export function buildMany(place, personId, rows, { family = '', living = true } = {}) {
  let uid = place.slice(2);
  if (uid === 'new' || !S.unions[uid]) {
    uid = newUnion(place[0] === 'c' ? [personId] : []);
    if (place[0] === 's') newLink(personId, uid, 'birth');
  }
  return rows.map(({ given, gender }) => {
    const id = newPerson({ given, family, gender: gender || '', living });
    newLink(id, uid, 'birth');
    return id;
  });
}
