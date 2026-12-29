# Installing Vamsam

Vamsam is free and isn't registered with Microsoft or Apple (that costs money every year),
so your computer will warn you the first time. That is expected. These steps get past it once;
after that it opens like any other app.

## Windows

1. Download **Vamsam_x64-setup.exe** and double-click it.
2. A blue box may say **"Windows protected your PC"**. Click **More info**, then **Run anyway**.
3. The installer finishes by itself in a few seconds. No administrator password is needed.
4. Open **Vamsam** from the Start menu.

## Mac

1. Download **Vamsam.dmg** and double-click it.
2. Drag the **Vamsam** icon onto the **Applications** folder.
3. Open Applications and double-click **Vamsam**. The Mac will say it **can't check the app** — click **Done** (or **Cancel**).
4. Open **System Settings → Privacy & Security**, scroll down, and click **Open Anyway** next to "Vamsam was blocked".
5. Click **Open Anyway** once more and type your Mac password if asked.

## Opening a family file someone sent you

- **Windows:** double-click the `.vamsam` file.
- **Mac / anywhere:** open Vamsam, click the **⋯** button (top right), then **Open a family file…**.

Family files are locked with a **family password**. Whoever sent you the file sends the
password separately (by message or in person). Type it once: with **Remember on this computer**
ticked, later files from the same family open without asking. Spaces and capital letters count.
You need Vamsam 0.9 or newer to open a locked file; older copies update themselves
(⋯ → **About & updates**).

Vamsam will ask **"Who are you in this tree?"** Pick yourself, and it will show what *you* call
everyone. This choice stays on your computer, so the same file works for everyone in the family.

## When someone sends their copy back

If the file is a copy of a tree you already have (for example, you shared it and a cousin added
their children), Vamsam asks what to do:

- **Review their changes** (recommended): you see each new person, each changed detail (yours and
  theirs side by side) and anything they removed. Tick what to keep, then press **Merge**.
  People are matched by a hidden key each person has, never by name, so a change to one
  Subbaraman never touches another.
  Nothing changes until you do, a copy of your tree is saved first (⋯ → **Versions**), and
  **Ctrl+Z** (⌘Z on Mac) undoes the whole merge.
- **Open as a separate tree**: keeps their copy apart from yours.

You can also use ⋯ → **Merge changes from a family file…** at any time.

When you share your copy back, it is locked with the same family password, so you don't
choose one. Only the person who first shared the tree can change the password (⋯ → **Family
password…**); if they do, you're asked for the new one the next time you open a file from them.

## Sharing just one side of the family

Turn on **Dad's side** or **Mum's side**, then:

- ⋯ → **Share with family…** lets you pick **Whole tree / Dad's side / Mum's side**, so your
  mum's relatives can get a file with just their side.
- ⋯ → **Make a copy of Dad's side…** makes a separate tree with only that side, optionally with
  its own password. When you open either tree, a bar over the tree offers any changes the other
  one has (**Review**), and you tick what to bring across. Merging a one-side copy back never
  removes anyone from the other side.

**Different versions of Vamsam are fine.** Files work both ways between older and newer copies
of the app (locked files need 0.9 or newer). If a file was made with a newer version, Vamsam opens it, keeps every detail, and
suggests updating so you can see them all. From 0.10 on, Vamsam installs updates by itself
when it opens, so everyone stays on the same version. (Version 0.14.1 can’t: install the newest one
over it once.)

## Comparing people and filtering

The search at the top reads **How is [someone] related to [you]?**. Click **you** and pick
anyone else to see how two other people are related (✕ goes back to you). The **Both sides /
Dad's side / Mum's side** buttons over the tree show just one side of the family of whoever is
selected (you, until you pick someone else). Esc goes back to you.

## Photos and voice recordings

Open a person and use **Photos & recordings**: **Add photos** (pick several at once),
**Add a voice file…** (MP3, M4A, WAV, WhatsApp voice notes) or **Record a voice note**.
Click a photo to see it large, add a caption and year, or make it their profile photo.

They stay on your computer and in full backups. The normal family file only carries each
person's profile photo; to send albums and recordings too, use **Share with family → Share with
photos & recordings…** (a bigger file: use Google Drive, email links or a USB stick).

iPhone photos in HEIC format may need sharing as JPEG first (Photos → Share → Options → Most Compatible).

## Where your tree is kept

Everything stays on your computer and saves as you go. Vamsam also keeps full
copies of each tree (**⋯ → Saved versions…**): the last 10 you save yourself, the last 5 from before
a merge and before a restore, and the last 3 automatic ones. To keep copies somewhere else, turn on
**⋯ → Automatic backups…** and pick a Google Drive, OneDrive or Dropbox folder, or a USB drive:
each tree you open is backed up there once a day, and the last 10 are kept. To restore one, open it
with **⋯ → Open a family file…**. **⋯ → Save a backup file…** makes a single copy by hand.

If a tree's file is ever damaged, Vamsam says so when you open it and offers the last undamaged
copy. A tree deleted by mistake is under **⋯ → Your family trees… → Deleted trees**.

## Printing the tree

**⋯ → Print or save as PDF…** puts everyone, what the tree is showing now, or one person's
descendants on a single page, from A4 to A0. It says whether the names will be big enough to read.
For a large poster, choose **Save as PDF** in the print window and take the file to a print shop.

## Removing Vamsam

- **Windows:** Settings → Apps → Installed apps → Vamsam → Uninstall. Your trees are kept in
  `%APPDATA%\app.vamsam.familytree` unless you delete that folder too.
- **Mac:** drag Vamsam from Applications to the Bin. Your trees are in
  `~/Library/Application Support/app.vamsam.familytree`.
