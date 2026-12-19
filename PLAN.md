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

Next: phase 3 merge review screen (accept / skip each change from a relative's file).
