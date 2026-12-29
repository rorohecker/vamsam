// "How to use Vamsam": a short, plain-language guide in large type, one idea per page.
// Shown once after someone starts their first tree, and any time from ⋯ → How to use Vamsam.
// Written for people who don't use computers much, so it names every button by what it says
// on screen, and uses Mac words (⌘ Command, trackpad) on a Mac.

const IS_MAC = /Mac|iPhone|iPad/.test(`${navigator.platform || ''} ${navigator.userAgent || ''}`);
const MOD = IS_MAC ? '⌘ Command' : 'Ctrl';
const CLICK = IS_MAC ? 'click (press the trackpad or mouse once)' : 'click';

/* little pictures of the real buttons, so people know what to look for */
const art = {
  menu: `<div class="tut-mock tut-menu">
      <span class="tut-dots" aria-hidden="true">⋯</span>
      <ul><li>Your family trees…</li><li>Share with family…</li><li>Family password…</li><li class="on">How to use Vamsam</li></ul>
    </div>`,
  move: `<div class="tut-mock tut-row">
      <span class="tut-sq">+</span><span class="tut-sq">−</span>
      <span class="tut-cap">${IS_MAC ? 'Pinch two fingers on the trackpad, or use these buttons' : 'Turn the mouse wheel, or use these buttons'}</span>
    </div>`,
  add: `<div class="tut-mock">
      <p class="tut-small">Add a relative to Priya</p>
      <div class="tut-grid"><span class="tut-btn">Parent</span><span class="tut-btn">Child</span><span class="tut-btn">Sibling</span><span class="tut-btn">Partner</span></div>
    </div>`,
  edit: `<div class="tut-mock">
      <p class="tut-small">Details</p>
      <div class="tut-field"><span>Given name</span><b>Priya</b></div>
      <div class="tut-field"><span>Lives in</span><b>Chennai<i class="tut-caret"></i></b></div>
      <p class="tut-small">General notes · for everyone</p>
    </div>`,
  save: `<div class="tut-mock tut-row">
      <span class="tut-sq" title="Undo">↶</span><span class="tut-sq" title="Redo">↷</span>
      <span class="tut-status">Saved on this computer</span>
    </div>`,
  filter: `<div class="tut-mock">
      <div class="tut-search">🔍 Search anyone</div>
      <div class="tut-pills"><span class="on">Both sides</span><span>Dad’s side</span><span>Mum’s side</span></div>
      <div class="tut-tabs"><span class="on">Everyone</span><span>Ancestors</span><span>Descendants</span></div>
    </div>`,
  share: `<div class="tut-mock tut-flow">
      <span class="tut-file">📄 Family file</span><span class="tut-arrow">→ email / WhatsApp / USB stick</span>
      <span class="tut-file">🔒 Password</span><span class="tut-arrow">→ phone call or a separate message</span>
    </div>`,
  open: `<div class="tut-mock">
      <p class="tut-big">This family file is locked</p>
      <div class="tut-field"><span>Family password</span><b>••••••••••</b></div>
      <p class="tut-small">☑ Remember on this computer</p>
    </div>`,
  merge: `<div class="tut-mock">
      <p class="tut-small">☑ <b>Lakshmi Raman</b> · Changed details</p>
      <table class="tut-table"><tr><th></th><th>Yours</th><th>Theirs</th></tr>
        <tr><td>Born</td><td>○ 1950</td><td>● 12 March 1951</td></tr>
        <tr><td>Phone</td><td>○ (empty)</td><td>● 98400 12345</td></tr></table>
      <div class="tut-row end"><span class="tut-btn">Cancel</span><span class="tut-btn dark">Merge 2 changes</span></div>
    </div>`,
  done: `<div class="tut-mock tut-checks">
      <p>✓ Click someone, then add their relatives from the right</p>
      <p>✓ It saves by itself. The curved arrow undoes a mistake</p>
      <p>✓ Share with family makes a locked file to send</p>
      <p>✓ Opening a copy sent back lets you review it before merging</p>
    </div>`,
};

/**
 * Each page: a heading, a few short steps, a picture, and optionally `show`: something on the
 * real screen that "Show me where" points to.
 */
const PAGES = [
  {
    title: 'Welcome to Vamsam',
    art: art.menu,
    body: `
      <p>Vamsam keeps your family tree on this computer. This guide shows the basics in a few minutes.</p>
      <p>You can’t break anything by trying things out: there is always a way back.</p>
      <p>To see this guide again later, ${CLICK} the <b>⋯</b> button at the top right of the window, then <b>How to use Vamsam</b>.</p>`,
    show: '#menu-btn',
  },
  {
    title: 'Looking around the tree',
    art: art.move,
    body: `
      <ol>
        <li><b>Move the tree:</b> press and hold on the paper, then drag.${IS_MAC ? ' On a trackpad you can also slide two fingers.' : ''} The arrow keys move it too: hold one down.</li>
        <li><b>Make it bigger or smaller:</b> ${IS_MAC ? 'pinch or spread two fingers on the trackpad' : 'turn the mouse wheel'}, or use the <b>+</b> and <b>−</b> buttons at the bottom right.</li>
        <li><b>Pick a person:</b> ${CLICK} their circle. A red seal marks them, and their details open on the right.</li>
        <li><b>Lost?</b> The ⌖ button at the bottom right brings you back to yourself.</li>
        <li><b>More room:</b> the <b>✕</b> at the top of the details on the right hides them, so the tree fills the window. <b>‹ Details</b> on the right edge brings them back.</li>
      </ol>`,
    show: '.zoom',
  },
  {
    title: 'Adding a family member',
    art: art.add,
    body: `
      <ol>
        <li>${CLICK[0].toUpperCase() + CLICK.slice(1)} the person they are related to.</li>
        <li>On the right, under <b>Add a relative</b>, press <b>Parent</b>, <b>Child</b>, <b>Sibling</b> (brother or sister) or <b>Partner</b> (husband or wife).</li>
        <li>Type their name. Only the first name is needed; leave anything you don’t know empty.</li>
        <li>Not sure of a date? Put just the year and tick <b>about</b>.</li>
        <li>Press <b>Add to the tree</b>. They appear joined to the right person.</li>
        <li>Are both people here already? Use <b>Connect to someone already in the tree</b> instead, so nobody is added twice.</li>
      </ol>`,
    show: '#panel .add',
  },
  {
    title: 'Changing someone’s details',
    art: art.edit,
    body: `
      <ol>
        <li>${CLICK[0].toUpperCase() + CLICK.slice(1)} the person in the tree.</li>
        <li>On the right, ${CLICK} into any box (name, birthday, where they live…) and type.</li>
        <li>There is <b>no Save button to press</b>: it keeps what you type straight away.</li>
        <li>Headings such as <b>Contact</b> or <b>Stars &amp; signs</b> open when you ${CLICK.split(' (')[0]} them.</li>
      </ol>
      <p class="tut-note"><b>General notes</b> are for everyone: they go along when you share the tree. 🔒 <b>My private notes</b> never leave this computer.</p>`,
    show: '#panel',
  },
  {
    title: 'Saving, and undoing mistakes',
    art: art.save,
    body: `
      <ol>
        <li><b>Vamsam saves by itself</b> every time you change something. At the top it says <b>Saved on this computer</b>.</li>
        <li><b>Made a mistake?</b> Press the curved arrow ↶ at the top (or ${MOD} + Z). Press it again to go further back.</li>
        <li><b>Saved versions:</b> Vamsam also keeps full copies of your tree from earlier. Find them in <b>⋯ → Saved versions</b> and press <b>Restore</b> to go back to one.</li>
        <li><b>A spare copy:</b> <b>⋯ → Save a backup file</b> makes one file you can keep on a USB stick, in case this computer is lost.</li>
      </ol>`,
    show: '#undo',
  },
  {
    title: 'Finding people and showing part of the tree',
    art: art.filter,
    body: `
      <ol>
        <li><b>Search anyone</b> (top left of the tree): type a name, a place or a word like “aunt”, then press Return${IS_MAC ? '' : ' (Enter)'}.</li>
        <li><b>Dad’s side / Mum’s side</b> shows only that half of the family of whoever is picked, with their partner, brothers, sisters and children. Pick someone else to see theirs.</li>
        <li><b>Ancestors</b> (at the top) shows only the people before them, <b>Descendants</b> only the people after them. <b>Everyone</b> shows the whole tree again.</li>
        <li>Whichever you use, <b>the line that joins them to you</b> stays, without the brothers, sisters, husbands and wives along the way. An <b>open lotus</b> marks parents or children left out: click it to show them until you change the filter.</li>
        <li><b>To see everyone again</b>, ${CLICK.split(' (')[0]} an empty part of the paper or press <b>Esc</b> to turn off Dad’s or Mum’s side, and pick <b>Everyone</b> at the top.</li>
        <li>The box at the top, <b>How is … related to you?</b>, tells you what you call anyone, in English and Tamil.</li>
      </ol>`,
    show: '#side-pills',
  },
  {
    title: 'Sharing the tree with family',
    art: art.share,
    body: `
      <ol>
        <li>Press <b>⋯ → Share with family</b>. Choose the whole tree or just one side.</li>
        <li>The first time, you choose a <b>family password</b>. A few words you can say out loud work well, like <i>mango tree on the terrace</i>.</li>
        <li>Press <b>Save family file</b> and choose where to keep it, for example the Desktop.</li>
        <li>Send that file by email, WhatsApp or a USB stick.</li>
        <li><b>Tell them the password separately</b>, by phone or in another message, not with the file.</li>
      </ol>
      <p class="tut-note">Forgotten the password? Anyone who has opened a family file can see it in <b>⋯ → Family password</b> and pass it on.</p>`,
    show: '#menu-btn',
  },
  {
    title: 'Opening a file someone sent you',
    art: art.open,
    body: `
      <ol>
        <li>Save the file from the email or message${IS_MAC ? ' (it usually lands in <b>Downloads</b>)' : ''}.</li>
        <li>Double-click it, or in Vamsam press <b>⋯ → Open a family file</b> and pick it.</li>
        <li>Type the family password you were told. Leave <b>Remember on this computer</b> ticked, so you only type it once.</li>
        <li>If it’s a new tree to you, it opens. Vamsam then asks <b>which person is you</b>, so it can tell you what you call everyone.</li>
      </ol>`,
  },
  {
    title: 'Merging: bringing in someone’s changes',
    art: art.merge,
    body: `
      <p>When a relative adds people or fixes details and sends their copy back, you don’t need to type it all again.</p>
      <ol>
        <li>Open their file as on the last page. Vamsam sees it’s a copy of your tree and asks: press <b>Review their changes</b>.</li>
        <li>You see a list, person by person. A tick means <b>take their change</b>; no tick means <b>keep yours</b>.</li>
        <li>Where you both wrote something different, pick <b>Yours</b> or <b>Theirs</b> for each line.</li>
        <li><b>Nothing changes until you press Merge.</b> Afterwards, the ↶ arrow undoes the whole merge in one go.</li>
      </ol>`,
  },
  {
    title: 'You’re ready',
    art: art.done,
    body: `
      <p>That’s everything you need to start. Take your time: the tree saves as you go, and the ↶ arrow undoes any slip.</p>
      <p>This guide is always in <b>⋯ → How to use Vamsam</b>, and the text can be made bigger in <b>⋯ → Text size</b> (A+).</p>`,
  },
];

/**
 * Opens the guide at `start`. `onShow(selector, page)`: "Show me where" was pressed; the guide
 * closes so the real button can be seen, and `onShow` can offer to come back to `page`.
 * `canShow()`: whether the tree screen (with the real buttons) is showing.
 * `must`: it can't be closed before the last page. `onFinish()`: the last page was reached and closed.
 */
export function openTutorial({ start = 0, must = false, onClose, onFinish, onShow, canShow = () => true } = {}) {
  let i = Math.max(0, Math.min(PAGES.length - 1, start));
  const d = document.createElement('dialog');
  d.className = 'dlg tut';
  d.setAttribute('aria-labelledby', 'tut-title');
  document.body.append(d);
  const draw = () => {
    const p = PAGES[i];
    const last = i === PAGES.length - 1;
    d.innerHTML = `
      <div class="tut-top">
        <span class="tut-step">Step ${i + 1} of ${PAGES.length}</span>
        <div class="tut-dots-bar" aria-hidden="true">${PAGES.map((_, j) => `<i class="${j === i ? 'on' : j < i ? 'done' : ''}"></i>`).join('')}</div>
        ${must && !last ? '' : '<button type="button" class="tut-x" data-t="close" aria-label="Close the guide" title="Close the guide">✕</button>'}
      </div>
      <h2 id="tut-title">${p.title}</h2>
      <div class="tut-body">
        <div class="tut-text">${p.body}</div>
        <div class="tut-art" aria-hidden="true">${p.art}</div>
      </div>
      <div class="tut-actions">
        <button type="button" class="btn" data-t="back"${i ? '' : ' hidden'}>‹ Back</button>
        ${p.show && !must && canShow() ? '<button type="button" class="btn" data-t="show">Show me where</button>' : ''}
        <button type="button" class="btn primary" data-t="${last ? 'close' : 'next'}">${last ? 'Finish' : 'Next ›'}</button>
      </div>`;
    d.querySelector('.btn.primary').focus();
  };
  d.addEventListener('click', (e) => {
    const t = e.target.closest('[data-t]')?.dataset.t;
    if (t === 'next') (i++, draw());
    if (t === 'back') (i--, draw());
    if (t === 'close') d.close();
    if (t === 'show') {
      d.close();
      onShow?.(PAGES[i].show, i);
    }
  });
  const stay = () => must && i < PAGES.length - 1;
  d.addEventListener('cancel', (e) => stay() && e.preventDefault());
  d.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && stay()) e.preventDefault(); // a second Esc would close it whatever 'cancel' says
    if (e.key === 'ArrowRight' && i < PAGES.length - 1) (i++, draw());
    if (e.key === 'ArrowLeft' && i > 0) (i--, draw());
  });
  d.addEventListener('close', () => {
    d.remove();
    if (i === PAGES.length - 1) onFinish?.();
    onClose?.(i);
  });
  draw();
  d.showModal();
}
