# Family tree app: plan

Working name: **Vamsam** (வம்சம், "lineage"). It can change.
Design canvas: https://claude.ai/artifact/DkYL8QXPzLtmRJB1Pwabjj (source in `design/project/`)

## Decisions so far

| Topic | Decision |
|---|---|
| Platform | Desktop app first, for **Windows and Mac**. Mobile (iOS + Android) later, reusing the same web-based interface. |
| Stack | **Tauri 2** (small native desktop app, Rust) + **SQLite** + a plain HTML/CSS/JavaScript UI with no build step (Node isn't needed). The UI carries over to mobile later. |
| Users | Mainly one person builds the tree; relatives install the app easily and exchange **family files**. |
| Sharing | A family file holds the people, relationships, contact info and **one profile photo per person**. Other photos and **notes stay private** on the computer that made them. |
| Merging | Each imported file opens a review screen ("Kavitha added 3 people, changed 2 birthdays"), with side-by-side previews and **Accept / Skip per change**. It should feel like git but be easy enough for older relatives. |
| Scale | About 50 people at first; the design must handle hundreds. |
| Kinship terms | English plus South Indian (Tamil) terms. **Tamil script shown by default, with a switch to hide it.** |
| Saving | Every change is saved to local SQLite automatically, with an undo history. Optional Google Drive backup, encrypted with a passphrase. |
| Art direction | **Sumi ink calligraphy** (Round 2, board 5): rice paper, brush circles around each person, a red seal for the selected person, ink tone for each family side. |
| Installers | **Unsigned** (no paid certificates). Relatives will see a one-time security warning; an illustrated install guide will walk them through it. |

## Approved ideas to build in

- **Permanent hidden IDs** for every person, relationship and change from day one. Merging, undo and "what changed" all depend on them.
- **Change log** (append-only) behind autosave: unlimited undo, "show the tree as of last week", and the source of merge previews.
- **Install guide for relatives**: unsigned apps show a warning. Windows: SmartScreen → "More info" → "Run anyway". Mac: open once, then System Settings → Privacy & Security → "Open Anyway". Tauri's updater uses its own free signing key, so updates still work.
- **Custom term per person**: Tamil terms vary by region and family, so any person's term can be overridden by hand.
- **Visible privacy labels** in the person panel: "Notes · private, never shared", "Only the profile photo is shared".

## Data model

- **Person**: id, names (given, middle, family, birth/maiden, nicknames, native script), gender (optional), birth/death (approximate dates allowed), places lived over time, contact, profile photo, other photos, private notes, tags, birth order.
- **Union**: two people, a status (married, partnered, engaged, separated, divorced, widowed) and dates.
- **Parent-child link**: from a union or a single parent to a child, with a type: biological, adoptive, step, foster, guardian, unknown.
- **Siblings are worked out from shared parents**, not stored. "Add sibling" defaults to the same parents and can be overridden for half/step siblings or adoption.

## Phases

1. **MVP** ✅ (2026-12-18): data model, sumi tree canvas, add parent/child/sibling/partner, person panel, autosave to SQLite, undo/redo, relationship finder with Tamil terms, profile photos.
2. **Make it yours**: final sumi-ink styling, color legend, relationship finder (English + Tamil terms), photos.
3. **Share**: family file export/import, merge review screen, installers and the install guide.
4. **Connect**: Google Photos picker import, Google Drive backup, GEDCOM import/export, contacts import.
5. **Delight**: timeline slider, map of places lived, voice stories, printable poster.

## Known limits

- Google Photos only allows **picking** photos, not browsing the whole library. Picked photos are copied into the app.

## Done in 0.2.0 (2026-12-18)

- Several trees: new, duplicate, rename, delete (to trash); backup file, share-with-family file, open a family file
- "Who am I" stored per computer; 3 restorable versions per tree
- Exact birthdays (day / month / year, or partial, or "about"); age shown
- Relationship status per person, including Single (otherwise worked out from partners)
- Upcoming birthdays and wedding anniversaries (topbar badge for the next two weeks)
- Bundled fonts, text size, window-size layouts, fuzzy search, arrow-key navigation
- Windows installer; GitHub Actions workflow for Windows + Mac installers; INSTALL.md for relatives

## Done in 0.3.0

- Stars & signs (optional): Western sign from the birthday; nakshatra, rasi, Tamil birth month, birth time;
  "work out from the birthday" (IST, flagged when near a star change); next star birthday, also in the coming-up list
- More about them (optional): work, education, native place, languages, gothram, kula deivam, blood group, website, resting place
- MIT licence; the page itself can no longer scroll out of place

## Done in 0.4.0

- Version number in ⋯ → About & updates; auto-updater (signed with a free key, published by the Installers workflow)

## Done in 0.5.0

- Merge review (phase 3): opening a copy of a tree you have offers "Review their changes" or "Open as a
  separate tree". New people (with how they connect), new links, changed details side by side with
  per-field Yours/Theirs, changed photos, removals in their copy, and things you removed earlier.
  Defaults come from per-field edit times (`_ft`); removals from each tree's removed list (meta `removed`).
  A "Before a merge" version is saved and the merge is one undo step. Menu: Merge changes from a family file…
- Version tolerance: files carry meta `format` (FORMAT = 2) and `shared` (who, when, app version).
  Unknown fields and values from newer apps are kept, shown read-only, and carried through merges;
  newer files open with a notice to update. Older files (no edit times / removed list) still merge.
  The SQLite schema is unchanged, so older apps keep reading newer files.

## Done in 0.5.1

- Middle names (welcome, add, panel, search, merge); name heading updates while typing
- Tamil toggle redrawn as a proper on/off switch

## Done in 0.5.2

- Stars: pada (quarter), which sets the rasi; split stars explained (e.g. Karthigai spans Mesham and Rishabam)
- Born on a cusp: second star and second rasi; "work out" fills them in when a change is near; both star birthdays shown
- Name in Tamil moved into Details and shown under the name; on-screen Tamil keyboard (consonant + vowel join) with Paste

## Done in 0.6.0

- Photos & recordings per person: add many photos (resized to 2000 px), viewer with caption/date,
  arrows, "use as profile photo", remove; voice files (mp3, m4a, wav, opus…) and in-app recording
- Stored as `media` rows (details: merge/undo like everything else) + `media_data` blobs fetched on demand;
  unused blobs are tidied when a tree opens
- Everyday family files leave them out; "Share with photos & recordings" makes the bigger file;
  merge review lists new photos/recordings with previews, caption changes and removals

## Done in 0.7.0

- Window fits the screen on laptops with 125–150 % scaling, and remembers its size and place
- Children hang from the middle of the couple: sibling groups share one branch; "Check family links"
  repairs children linked to only one parent (and adding a partner asks which children are theirs)
- Picking someone colours their parents (green), brothers & sisters (gold), children (purple) and the
  path to you (red); families in the same row are spaced apart
- "How is X related to Y": Y is you by default but can be anyone; Dad's side / Mum's side filter for
  you or whoever is being compared; Esc picks you again

## Done in 0.7.1

- Dad's/Mum's side filter follows whoever is selected; a side whose parent isn't in the tree is dimmed
- Tree name keeps its room in the top bar; the search boxes shrink instead
- Switching trees clears the comparison and filter

## Done in 0.7.2

- Search box shows given + family name (full name on hover), smaller font or initial + family name
  when space is short, so the family name is never cut off

## Done in 0.7.3

- Tree name no longer clips letters that hang below the line (y, g, p)
- Mum's/Dad's side also shows each ancestor's brothers and sisters and their families (great-uncles, great-aunts, their children), even when their parents aren't in the tree

## Done in 0.7.4

- Aunts & uncles (parents' brothers and sisters) highlighted in teal when someone is selected
- Great-uncles/aunts and their families get their side's colour instead of grey
- Birthday badge counts only occasions you haven't seen; clears when the list is opened
- A note on opening the app when it's someone's birthday or anniversary today; refreshes at midnight
- Approximate birthdays say 'date not exact' instead of an age

## Done in 0.8.0

- Layout built outward from you: dad's side left, mum's side right; in each family the sibling on your own line sits nearest the middle, so parents and siblings are closest, then aunts and uncles, then cousins
- Two candidate layouts (closeness-first, crossing-first); the one with fewer crossing lines wins, closeness on a tie; a swap pass removes remaining crossings; family lookups cached (about 13x faster)
- Relationships: brothers and sisters linked without their parents count as blood relatives (no more 'Related by marriage' for a dad's sister); step-siblings named; other in-laws described by the chain, e.g. 'Brother's wife's sister'

## Done in 0.8.1

- Bug sweep: a third birth parent can no longer be added by mistake (step, adoptive, foster or guardian offered instead)
- Fit to view keeps the top of the tree clear of the filter buttons and colour key
- Search boxes no longer slide under the undo button in small windows
- New empty tree shows its own name in the title bar; welcome form no longer pre-selects 'Other'
- Deleting the tree you're in can't leave a save landing in the deleted tree
- Undo/redo selects and centres whoever comes back

## Done in 0.8.2
- Brothers and sisters whose parents aren't in the tree hang from a solid branch (was a dashed tie), with a small add-parents mark that opens Add a parent; the new parent links to all of them.

## Done in 0.8.3
- Oldest-to-youngest list under Siblings in the person panel, with arrows to set the order when birth years aren't known (saved as birthOrder, 1 = eldest; it wins over birth years). It sets the left-to-right order in the tree (top row too) and the older/younger words (Anna/Thambi, Akka/Thangai, Periyappa/Chithappa).

## Done in 0.8.4
- Add-a-relative form: Known as (everyday name), birthplace, star and rasi (a star that sits in one rasi fills it in), and a date of death when "No longer living" is ticked. Adding a parent of someone who has died ticks it by default.
- "Search anyone" box over the tree (Ctrl+F): name, everyday name, Tamil name, relationship or place; Enter jumps to them.
- Faster editing: the layout is kept until the structure, birthdays or age order change, and typing redraws once per frame.
- Wire jumps: unrelated branches in the same row get their own level, and where a line still crosses a branch, the branch hops over it.
- Layout: brothers & sisters of someone on your line whose parents aren't in the tree sit right beside them (away from the in-laws); the partner with parents shown places a couple; dad's side always left and mum's side right of your parents; partner sides re-checked after spacing. On the real tree: crossings 18 -> 2.

## Done in 0.8.5
- Dad's/Mum's side filter stays on the person it was turned on for while others are picked or added; a click on empty space (or Esc) turns it off.
- Merge review "By person": one tick per person takes or skips everything the other copy has about them (partly ticked when only some is taken); each change can still be picked alone. "By kind" keeps the old layout; the choice is remembered.
- Add-a-relative form: "Lives in" next to Birthplace.
- Adding a sibling fills in the family name of the parents they share (the father's when both), not the person's own, which may be a married name; it follows the parents picked until typed over.

## Done in 0.8.6
- Profile photos: picking one (or "Use as profile photo" from someone's album) opens a crop & zoom step in the round frame: drag to place it, zoom with the slider, wheel, pinch or +/-; saved as a square.
- Layout: each partner in a couple sits on the side nearer their own family, and for someone whose parents aren't in the tree that's where their brothers & sisters stand, so a married-in partner no longer lands between siblings.
- Lines: the drop and "add their parents" mark over parentless brothers & sisters slide clear of another family's line, so the crossing gets a proper hop; bends tighten when a line crosses right beside them.

## Done in 0.8.7
- Windows: no system title bar. The app's top bar drags the window (double-click maximises) and has its own minimise / maximise / close at the top right, like a browser; the welcome page has a drag strip. The Mac keeps its title bar.
- Opens maximised (taskbar still shown) the first time after updating; after that the size and place it was left at are kept.
- Larger text by default: the biggest size that leaves a maximised window room (125% on a 1920-wide screen, 140% on very large ones, less on small laptops). A size picked in the menu still wins; "100%" in the menu now resets to that default.
- Narrower windows: the top bar tightens (Tamil label hidden, smaller gaps; birthdays button moves to the ⋯ menu only) so nothing slides under the window buttons.

## Done in 0.9.0 (screens in design/branches-and-passwords.html)

**Side copies (branches)**
- With Dad's/Mum's side on, the ⋯ menu offers "Make a copy of this side…": a new tree with only the people
  the filter shows. Same family id, so it merges both ways; meta `branch` records whose side it is
  (person id + side) and which main tree it came from.
- Branch → main: opening the main tree shows "Your copy … has N changes to bring in" (or merge a family
  file from it as usual). People simply not in the branch are never treated as removed
  (removals come only from the `removed` list).
- Main → branch: opening a branch checks the main tree on this computer (same family id, not a branch);
  if it has changes for that side, a bar offers "Review N updates from <main tree>". The review only
  offers people on that side, including people added there since. Nothing updates without a review.
- Share dialog: "Whole tree / Dad's side / Mum's side" of whoever the filter is on (you by default), so a
  one-side family file can be sent without keeping a branch.
- Tree list marks branches ("Dad's side of …") and the main tree they follow.

**Family password**
- Every family file (everyday and photos & recordings) is encrypted: Argon2id key from the password,
  XChaCha20-Poly1305 in chunks (big media files stream). File header: magic, format, key id, salt, KDF cost;
  the family id isn't readable without the password.
- The tree that set the password (the owner's) can change it and "Show password"; imported copies use the
  password they were opened with and can't change it (an app rule, not proof of ownership: there are no accounts).
- Sharing for the first time asks the owner to choose a password (at least 8 characters, typed twice,
  with a reminder to send it separately from the file: by message or in person).
- A relative enters the password once; it is kept per key id in the computer's own safe store (Windows
  Credential Manager / macOS Keychain), so later files open without asking. A changed password asks once more.
- Each branch may have its own password (key id per tree), so one side can't open the other side's files.
- The locked-file prompt doesn't say who sent it: that is inside the lock (the mockup showed a name).
- Unlocked copies of opened files live in the app's `unlocked/` folder for the session and are deleted at the next start.
- Merging a file locked with a newer password moves a relative's copy onto it (`adopt_file_lock`).
- "Copy" next to the shown password; unlocked copies are also deleted when the app closes.
- Fixed: Enter in a dialog's text box (Rename tree, New tree, passwords) pressed Cancel; it now presses the main button.
- Older unencrypted files still open. Older apps opening an encrypted file are told to update.
- The tree on each computer stays unencrypted (protected by the computer login); backups as today.

## Done in 0.9.1
- "How to use Vamsam": a 10-step guide in large type for less practised users (moving around, adding people,
  editing, saving & undo, finding & filtering, sharing, opening a file, merging). Opens once after the first
  tree is started; always in ⋯ → How to use Vamsam and on the welcome page. "Show me where" flashes the real
  button. Mac wording (⌘ Command, trackpad) on a Mac. People who already have a tree get a one-time offer.
- "Known as" in the add form starts as what you call them (Periyappa, Akka…, or Uncle with Tamil hidden),
  worked out on a copy of the tree and following gender, birthday and parents until typed over; when the
  age is unknown ("Periyappa or Chithappa?") it's a hint instead.
- Search: an index worked out once per change (relationships were redone on every key); names in any
  order, initials ("kr"), Tamil script (vowel signs were being stripped), everyday words (mum, grandma,
  cousin), other spellings (Laxmi/Lakshmi, Sendhil/Senthil), small typos; says why someone was found
  ("Lives in: Toronto").
- The details panel has a ✕ so the tree fills the window; "‹ Details" brings it back; remembered.
- Family password: the dialog says plainly that anyone who has opened a family file can see it and pass it on.
- Mac: double-clicking a family file now opens it (Finder sends an "opened" event, not a command line);
  two-finger slide moves the tree and pinch zooms (Safari gesture events); undo hints say ⌘ not Ctrl.
- Windows: only one Vamsam runs; a family file double-clicked while it's open goes to the open window.
- Narrow windows (small laptop, 150 % scaling, large text): the ⋯ menu can no longer be pushed off screen.
- PLAN.md: repaired garbled characters.
- Names under circles that would run into each other drop a line (up to two) where there's room.
- Zooming glides: wheel notches and + / − ease to the new size; moves draw once per frame; the ink-brush
  filters rest while the tree moves (they made zooming judder) and return when it stops.
- Long names in the panel heading break between words, not mid-word.

## Done in 0.9.2
- Merge fix: a one-side family file could cut someone loose. Brothers & sisters whose parents aren't in
  the tree hang from a parentless couple; a copy holding only one of them tidied that couple away and
  listed it as removed, and merging back removed it for everyone (e.g. dad's sister, on a Mum's-side file).
  Now such removals aren't offered when your tree has people under that couple their copy never had, and
  one-side files and side copies leave out branches the copy would only tidy away (JS filterRows, Rust keep_only).
- Merge review, new person → "Already in your tree?": for two families who married into each other more
  than once and each have the same people. Likely matches (same names, birth year) are suggested and
  starred, never chosen for you. Their marriages, parents and children join your person; a couple of theirs
  between two people you already have as a couple is that couple.

## Done in 0.9.3
- Tree: crowded rows no longer overlap. The spacing step could stop before every circle was clear
  (about 25 pairs on top of each other in a 210-person tree); a final left/right sweep now guarantees the gap.
- The view no longer jumps or zooms out when someone is picked, empty space is clicked, a side filter or
  Everyone/Ancestors/Descendants is switched: the person being looked at stays on the same spot at the same
  size. Window resizes and opening/closing the panel keep the middle in the middle. A tree too big to frame
  readably opens on you at a readable size.
- Panel: long names (and relationship words) step down in size until every word fits, two lines at most.
- Merge: a family file only removes or unlinks someone it had. People its copy never had are never removed,
  dropped from a couple, moved to other parents or detached; removals of couples, links and photos need
  everyone they touch to be in their copy. A child moved to parents whose couple was skipped stays put.
- Merge: a file from a different family tree gets a red warning first (both trees side by side, names in
  common). A file locked with another password than the open tree's says so in the password prompt.
- Merge review: people to be removed are counted in red, and named in a last question before merging.
- Sharing or copying one side of the family that is someone else's, not yours: a red "Not your side" note.
- ⋯ → Easier to see: bigger names in the tree, darker text, nobody faded out (kept per computer).

## Done in 0.10.0
- Amavasai: every new moon in Coming up (Thai, Aadi and Mahalaya marked special), named in the month's
  Tamil name, with your departed ancestors listed for tharpanam; a note on the day. Can be turned off there.
- Thithi: for anyone who has passed with a full date, the thithi and Tamil month (panel) and the yearly
  remembrance day (Coming up). Worked out like stars (sunrise on this computer's clock, India time for the
  date of passing); flagged "check with a panchangam" when the thithi changes near sunrise.
- Big trees: fold someone's branch away (panel button; "+N" under them shows it again; per tree, per
  computer). Overview map in the corner when part of the family is off screen: click or drag to move.
- People picked under the zoom buttons, map or bars are brought into view; "Show the whole family" keeps
  the family left of the zoom buttons.
- Long names: the search box shortens step by step; the side buttons show whose sides in their own label.
- ⋯ → People without a name: everyone named "?" with how to find them (relationship, parents, partner);
  picking one opens their name field. They also go last in Who am I.
- ⋯ → Automatic backups: a folder you choose (Google Drive, OneDrive, USB…); a full backup of each tree you
  open once a day, last 10 kept; a reminder once a month for trees without backups (Rust backup_to_folder).
- Updates install by themselves when Vamsam opens (tree saved first), so the family stays on one version.

## Done in 0.10.1
- "How you're related" goes through brothers and sisters: Me → Mum → Aunt, not up to Grandma and down.
- Overview map drawn as a small tree: family lines, circles in each side's colour, you and the picked
  person in red, the off-screen part misted; shaped like the family.
- Quiet ink details behind the tree (moon and birds, plum branch, far ridge); softer in Easier to see.
- Departed people's panel: next yearly thithi date and the next Amavasai.
- Automatic updates wait until no dialog is open.

## Done in 0.10.2
- Map redrawn like a game map: parchment with a border, each side of the family a coloured land with a
  coastline, generations as named rows, family lines as roads, pins for you and the picked person, a
  compass and the tree's name. For a family much wider than the screen it follows you (about two and a
  half screens around the view) with a bar below for where that is in the whole family. ⤢ makes it bigger.
- More quiet ink details behind the tree: a temple tower on the far ridge, clouds, a second flock,
  reeds with ripples, petals.
- Smaller windows: the bars over the tree stay on one line and the colour key gives way; the tree's name
  shortens before anything else in the top bar; the birthdays button stays (Redo goes first).
- Coming up fits any window: one scrolling list, the heading and Done always in view.

## Done in 0.10.3
- Map writing is readable: larger plain lettering with a paper halo, darker colours, a slightly bigger map.
- More ink details: a pine leaning in at the top left, a small boat on the water, far hills across the middle.
- Dad's / Mum's side: someone whose parents are in the tree but hidden by the filter (a partner's
  parents, say) no longer gets an "add their parents" button.

## Done in 0.10.4
- Mac: family connecting lines stay visible while the tree pans or zooms. Ink filters still rest for
  smoothness, but by lifting the SVG filter attribute (a CSS `filter: none` made the lines vanish on
  Safari/WebKit).
- Overview map: no more "Dad's side" / "Mum's side" labels on the lands (the Key already covers that);
  softer land fills, clearer family roads and dots.
- Side filter frames the people who remain, so elders aren't tucked under the filter buttons.
- Finder shortcut title uses ⌘ on a Mac; dragging the tree no longer selects names as text.
- Pointer cancel clears a drag on the tree and the map (trackpad interruptions).

## Done in 0.10.5
- Clicking a family line no longer clears Dad's / Mum's side (empty parchment still does).
- Mac: a trackpad pinch no longer zooms twice (gesture events own the pinch; trailing ctrl+wheel ignored).
- On-tree tip uses Mac wording (two-finger slide / pinch) on a Mac.
- Fold button count matches the tree's "+N" under a side filter.
- Short windows: overview map sits above the horizontal zoom row instead of on top of it.
- "Show the whole family" keeps clear of the overview map; search for someone off the current side says so.

## Done in 0.10.6
- Mac: the lines between people stay drawn while the tree is still. WebKit never paints strokes
  that sit under the ink-brush filter, and it also drops a stroke that says stroke-dasharray="none".
  Those lines are plain strokes on a Mac (the brush filter stays on Windows, where it draws).
- Mac: updating no longer leaves a second Vamsam in the Dock. The restart waits until this copy
  has exited, then opens the installed app the ordinary way, without `open -n`.
- Installers: the GitHub release is created before either machine uploads, so the Mac build
  doesn't lose the race and fail to attach the disk image.

## Done in 0.10.7
- Mac: the ink circles around people stay drawn while the tree is still. Same WebKit brush-filter
  bug as the lines; the person rings leave the filter off on a Mac (Windows still brushes them).

## Done in 0.10.8
- Mac: after an update, Vamsam starts again reliably. The restart waits until LaunchServices has
  forgotten this copy before opening the installed app (opening too early left nothing running).
  A rejected restart invoke no longer kicks off a second relaunch that could cancel the first.

## Done in 0.11.0
- "Don't show X's ancestors" (panel): their parents, grandparents and everyone who only belongs through
  those ancestors leave the drawing, and a lotus bud over the person brings them back. Kept in this
  computer's settings (`noAncestorsByTree`), never in the tree, so it isn't shared or merged. Brothers and
  sisters stay. Not offered for someone you are an ancestor of. Searching for a hidden person opens the bud.
- "Add several at once": a list of names (brothers & sisters, or children) in one go and one undo, with
  man / woman guessed from common Tamil names, changeable per name; flags names already in that family.
- Layout: brothers and sisters whose parents are hidden (lotus bud, side filter) stay in one row; one could
  drop a generation before.
- "Don't show X's ancestors" is a checkbox, and folding a branch away says that it's temporary and deletes
  nobody.

## Done in 0.15.1
- "People without a name" and "Needs checking" froze on big trees: each row read every link again. They now use
  `lookup`, like search (3,400 people in about 0.1 s). Birthdays and opening a hidden person's lotus do too.
- After "This is me" the guide opens and can't be closed before its last page, once per computer (`tutorialDone`;
  `tutorialDue` brings it back if Vamsam is closed halfway).
- The Word guide is in the repo (Vamsam-guide.docx), with more about download warnings. GUIDE.md says the same:
  change both together.

## Done in 0.15.0
- Updating works again: 0.14.x downloaded an update but never installed it (`install()` was missing), and would have
  restarted over and over. 0.15 reads updates.json; latest.json stays at 0.14.1 so those copies keep still, and
  copies on 0.14.1 need installing by hand once. The same update is tried by itself once a day at most.
- Layout (layout.js): the order of each row weighs crossings, families kept together, age, closeness and line length;
  rows are spaced exactly (least squares); about half the crossing lines. Branches over a row get their own levels
  (`lanes`), and jumps are wide bridges with a break in the line underneath.
- Filters keep the line to you, without siblings and spouses along it. An open lotus marks parents or children a
  filter left out and shows them until the filter changes. Married-in people get no "add parents" lotus.
- Generation bands and names, washes behind brothers and sisters, more scenery; brush texture without SVG filters, so
  it stays while moving. Arrow keys glide. Adding someone to a big tree is quicker.
- WebView2's own autofill is off (it could paste into the search box or open an Edge pop-up).
- Data: edits made while another tree opens are refused instead of landing in it (saves name their tree); merged
  details keep the time they were edited; photos are copied before a merge; copies aren't made from unsaved trees.
- Fixed: two intermarried grandparents' families could stop the tree drawing; birth time being cut short while typing;
  Enter on a choice cancelling a dialog; Esc doing two things at once; stepchildren linked without a marriage.

## Done in 0.14.1 (getting ready for 1.0.0; 0.14.0 was never published)
- Lotuses to add parents only stand over the family itself, not over people who married in or their own
  families (model.js marriedIn). Parents can still be added from their details.
- Merging matches people by their permanent id only. The name-based "Maybe the same as…" suggestions are gone;
  joining two people is always picked by hand, and the review says who each person is (birth, parents, partner).
- Backups carry the tree's key in the file name, so trees with the same name can't overwrite each other.
  Backups from before 0.14 keep their old names and are not tidied away.
- Versions have room per kind (store.rs versions_kept): 10 by hand, 5 before a merge, 5 before a restore, 3 automatic.
- flush() says whether saving worked and tries again by itself; updating, merging, restoring and switching
  trees wait for it. An update is downloaded first, then everything is saved, then it installs.
- A damaged tree is noticed on opening (store.rs examine) and the newest undamaged version offered. Damaged trees
  still show in the list, automatic versions of them aren't made, and damaged files are set aside, not deleted.
- Deleted trees can be brought back (Your family trees → Deleted trees).
- Print or save as PDF (poster.js). "Needs checking" flag with a note, shared and merged.
- Tests for relationships, merging, layout and saving (app/tests); releases are only published if all tests pass.

Before 1.0.0 (needs people, not code): a full round trip with a relative's Mac; one or two older relatives using
only the README; a Tamil speaker checking the terms, and thithis against a panchangam; the updater key kept in a
second place; then a week or two of fixes only.

## Done in 0.13.0
- Layout around you: on each side, from the middle out, parents, then aunts, uncles and cousins, then great-uncles'
  families and so on. A couple stands with the family of whoever is closer to you, and a partner's family never
  comes between you and your own. The closeness layout wins unless the other keeps them just as near.
- Pale lotus (tree.js lotusToAdd) wherever family isn't added yet: above anyone without parents, under a couple
  without children (not divorced or separated). Click to add. The pink lotus still means hidden ancestors.
- Clicking someone reopens the details panel if it was closed.
- General notes (familyNotes) are shared and merged; private notes stay as they were.
- Your own name for a tree (nameByTree in local settings). Rename only ever changes that; the name inside the tree
  is what files carry, and nothing in the app changes it.
- Search froze on big trees (over 40 s for 494 people): model.js `lookup` indexes who is linked to whom while
  searching, drawing and showing details. Everything read inside it must be synchronous and change nothing.
- More scenery: lotus pond, kolam, cranes, banyan with a swing, village, mist.
- Fixed: an adopted relative was listed twice in "Also…".

## Done in 0.12.1
- Dad's / Mum's side filter (sideView): of the picked person's own generation down, only themself, their partner,
  brothers and sisters, and their children. No nephews, nieces, siblings' partners or grandchildren. Sharing or
  copying one side (familySide) still takes everyone, and says so.

## Done in 0.12.0
- "Connect to someone already in the tree" (connect.js): marriage, parent, child or sibling between two people
  who are both here, also from "They're already in the tree" in the add form. Links they had stay. Refuses
  loops (nobody their own ancestor), duplicates, and a third birth parent. Brothers and sisters recorded
  without that parent can come along.
- Related in more than one way: a husband or wife who is also a cousin is husband or wife first, and the panel
  lists the other ways ("Also Athai magan", kinship.js alsoRelated).
- Merging: when both copies connected the same couple, parent or siblings, that is one link, not two; siblings
  connected without parents are no longer dropped.
- Layout: children always below both parents, and couples share a row (uncle and niece, repeated marriages).

## Done in 0.11.1
- Arrow keys glide the tree while held (diagonal with two keys, stops at the family's edge). Jumping to
  the nearest person, which they did before, is Shift + arrow.
- Dad's / Mum's side follows whoever is picked again, as before 0.8.5; adding people leaves it where it is.
- A view animation cut short by a drag or a zoom no longer leaves the overview map in the wrong place.

Ideas not started: chart photo kept with the people it lists (source for each person);
timeline of births and deaths by generation; same-name helper (eight Subbaramans) showing "son of ..." in search and lists.

Next: Google Drive backup option, contacts import, photo albums per person, timeline/map views.
