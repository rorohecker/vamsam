# Vamsam

A family tree app for Tamil families, for Windows and Mac. Free, and everything stays on your own computer.

- Draws the whole family: parents, brothers & sisters, marriages, children, adoptions.
- Says what **you** call everyone, in English and Tamil (Periyappa, Athai, Mama, Paati…).
- Birthdays, star birthdays, wedding anniversaries, **Amavasai** and each departed person's **thithi**.
- Share the tree with relatives as a file locked with a family password; when they send it back,
  you review their changes before anything is merged.
- Photos, voice recordings, and automatic backups to a folder you choose.

**New here? Read the [step-by-step guide](GUIDE.md):** installing, starting a tree, sharing, merging, and common questions.
To print it or send it to a relative, [download it as a Word document](https://github.com/rorohecker/vamsam/raw/main/Vamsam-guide.docx).

## Download

**[Get the latest version](https://github.com/rorohecker/vamsam/releases/latest)**

- **Windows:** `Vamsam_…_x64-setup.exe`
- **Mac:** `Vamsam_…_universal.dmg`

Vamsam isn't registered with Microsoft or Apple, so the first time your computer shows a warning.
That is expected. [INSTALL.md](INSTALL.md) shows how to get past it. Vamsam updates itself after that.

## How to use it

| To… | Do this |
|---|---|
| Start a tree | Fill in your own name on the first screen, then **Parent / Child / Sibling / Partner** to add family. |
| Find someone | Type in **Search anyone** (names, Tamil names, nicknames, "Periyappa", places). |
| See how two people are related | Top bar: **How is [someone] related to [you]?** Click **you** to compare with someone else. |
| Show one side | **Dad's side / Mum's side** over the tree. Click someone else to see that side of *their* family, with their partner, brothers, sisters and children (no nephews, nieces or in-laws). Click empty space or press Esc for everyone. |
| Tidy a big tree | Pick someone, then **Fold away their branch for now**. It's temporary and deletes nobody: click the **+N** under them to show it again. |
| Fill in missing family | Click a pale lotus: above someone to add their parents, under a couple to add a child. (People who married in don't get one: use **Parent** in their details.) |
| Mark something you're not sure of | In someone's details, tick **Needs checking** and say what. A **?** shows by them for the whole family; **⋯ → Needs checking…** lists everyone marked. |
| Print the tree | **⋯ → Print or save as PDF…**, on paper from A4 to A0. |
| Give the tree your own name | Click its name at the top, then **Rename**. Only you see it: files you share keep the original name, and opening or merging a file never changes yours. |
| Leave a note for everyone | In someone's details, open **Notes** and write in **General notes**. It goes along when you share or merge. **My private notes** never leave your computer. |
| Hide someone's ancestors | Pick them, then tick **Don't show their ancestors**. A pink lotus stands there instead; click it, or untick the box, to bring them back. Only your computer changes, not the family tree. |
| Add many people | Pick someone, then **Add several at once** and type a list of names. |
| Link two people already in the tree | Pick one, then **Connect to someone already in the tree**. Use it when cousins marry, or when two families are joined by more than one marriage. |
| Move around | Drag the tree, or hold an arrow key. Mouse wheel zooms. The small map in the corner jumps anywhere. |
| See dates coming up | The cake button at the top: birthdays, anniversaries, Amavasai, thithis. |
| Share with family | **⋯ → Share with family…** (whole tree or one side). Send the password separately. |
| Bring in their changes | Open the file they sent back, then **Review their changes**. Tick what to keep. |
| Keep it safe | **⋯ → Automatic backups…** and pick a Google Drive, OneDrive or USB folder. |
| Undo anything | **Ctrl+Z** (⌘Z on Mac). **⋯ → Saved versions…** goes further back. |
| Bring back a deleted tree | **⋯ → Your family trees…**, then **Deleted trees**. |
| Bigger text | **⋯ → Text size A+**, and **⋯ → Easier to see**. |

More detail: [GUIDE.md](GUIDE.md) and [INSTALL.md](INSTALL.md). The app also has a guide: **⋯ → How to use Vamsam**.

---

## For elder relatives: the simple steps

Someone in the family has sent you a **Vamsam file** and a **password**. Here is all you need.

### 1. Install Vamsam (once)

**On Windows**
1. Open the link above and click **Vamsam_…_x64-setup.exe**. It downloads.
2. Double-click the downloaded file.
3. If a blue box says **"Windows protected your PC"**: click **More info**, then **Run anyway**.
4. Wait a few seconds, then open **Vamsam** from the Start menu.

**On a Mac**
1. Open the link above and click **Vamsam_…_universal.dmg**. Double-click it when it has downloaded.
2. Drag the Vamsam picture onto the **Applications** folder.
3. Open **Applications** and double-click **Vamsam**. If the Mac says it can't check it, click **Done**.
4. Open **System Settings → Privacy & Security**, scroll down, click **Open Anyway**, then **Open Anyway** again.

### 2. Open the family file

- **Windows:** double-click the file that was sent to you (it ends in `.vamsam`).
- **Mac:** open Vamsam, click **⋯** at the top right, then **Open a family file…**, and pick the file.

### 3. Type the family password

Type the password exactly as it was sent to you. Capital letters and spaces count.
Leave **Remember on this computer** ticked, so you only type it once.

### 4. Tell it who you are

Vamsam asks **"Who are you in this tree?"**. Type your name and click it.
Now it shows what *you* call everyone.

### 5. Look around

- **Click a person** to see their details on the right.
- **Search anyone** at the top left finds a person by name.
- **Text too small?** Click **⋯**, then **A+**. **⋯ → Easier to see** makes everything darker and bigger.
- **Made a mistake?** Press **Ctrl** and **Z** together (on a Mac, **⌘** and **Z**). It goes back one step.

You can't break anything by trying. Everything saves by itself.

### 6. Sending your changes back (if asked)

Click **⋯ → Share with family…**, then **Save family file…**. Send that file back on WhatsApp or by email.
The password stays the same. You don't need to send it again.

---

Made with [Tauri](https://tauri.app). MIT licence. Developers: see [app/README.md](app/README.md).
