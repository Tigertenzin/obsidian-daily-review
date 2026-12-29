# Periodic Note Review

An Obsidian plugin for working through a backlog of periodic notes (daily, weekly, monthly,
yearly). It shows one note at a time, lists that note's **open items** grouped by type, and
marks the note reviewed once you've dealt with them.

> **Status:** early development (0.x). Expect rough edges, and please report what breaks.

## What it does

- **A review queue.** Finds every periodic note in your notes folder that still needs
  review, sorted oldest first, with filters for weekdays, weekends, weekly, monthly and
  yearly notes, and notes 7+ days old.
- **One note per page.** Renders the note the way Obsidian does, with query blocks
  (`tasks`, `dataview`) and navigation lines stripped out so you see only that day's
  content.
- **Or one continuous list.** The view options button (the eye at the top) switches to
  every periodic note in a single list, newest first. Each note has a heading that sticks
  while you scroll: its date (a link to the note), its emblem, and its own Mark reviewed
  button. Under it are only its open items, or all of its list items, by section. A note with
  nothing left open, or reviewed, is faded and says so. Item type filters pick the items as
  well as the notes. The Daily, Weekly and other
  filters narrow it to one kind, and an extra folder's button shows that folder's notes in
  the list instead, a card each: whole, or only their open items. A queue row, or `←`/`→`, scrolls to a note.
- **Open items, colour-coded.** Unchecked items are highlighted by *item type*, each with
  its own colour. An item's type comes from the section heading it sits under, so for
  example everything under a "Work" heading counts as Work.
- **A queue at a glance.** The notes still to review are listed beside the page, each
  showing how many open items it has left, and of which types. Notes for days that
  haven't come yet fold away under "Upcoming" (a setting decides whether they start open).
  In panes narrower than a width you set (900 px by default), the queue opens from a
  Queue button instead. To keep it beside the page anyway, for example on a phone in
  landscape, pin it with the pin at the top of the queue (works in panes 560 px wide or more).
- **Mark reviewed.** Sets the note's status field in its frontmatter, changing only that
  one line, and moves on to the next note. Press it twice (or Enter twice) to confirm:
  the first press starts a short countdown on the button. An Undo button appears for a
  few seconds afterwards.
- **Scraps from other folders.** Notes elsewhere with a date in their file name (quick
  notes, call notes, clippings) can be pulled in from "extra folders". Each shows up as a
  scrap with the daily note for its date: either on cards below the daily note, or as
  pages of their own right after it. A day with scraps but no daily note still gets a
  page. Scraps have their own review state, and their open items count toward the day.
  Below the daily note, each scrap has its own Mark reviewed button by default (the page's
  button marks the daily note), and a reviewed daily note steps aside while its day still
  has scraps to review. Both are settings. In the queue, a day's scraps show as one icon
  with a count, or (a setting) one icon per scrap in its folder's colour; a reviewed scrap's icon folds down to a faded bar. Reviewed scraps fold
  down to their title bar (a setting). A scrap's title is its file name without the date,
  or (per folder) the note's first H1, which then isn't repeated on the page.
  A folder can also show each scrap's "garden status": the emoji of its tag under a prefix
  you choose, such as 🌱 for `#garden/Sapling🌱`.
- **Filters that stay put.** Filter by kind and by item type, show or hide each extra
  folder's scraps, and hide the daily notes to look over the scraps on their own (chips beside the kind filters, or the Filter panel on small screens).
  In wide panes the filters can be hidden behind a Filter button (view options).
  The filters, sort, "Show reviewed" and whether Upcoming is open are saved with the
  plugin's settings, so they're remembered after a restart and, with Obsidian Sync
  syncing plugin settings, carried to your other devices.
- **Check items off in place.** Click a checkbox on the page to check or uncheck it in
  the note.
- **Keyboard and touch.** `←`/`→` move through the queue on desktop, `u` undoes the last Mark reviewed; swipe left and right
  on mobile. An "Open note" button opens the note in the normal editor. Every action is
  also a command, so it can be given a hotkey.
- **Follows your theme's note background.** If the theme draws a pattern behind notes (a
  dot or line grid, for example), the review page's sheets get it too, over their own
  colours; the bars and queue stay plain.

Start it from the command palette with **Periodic Note Review: Open daily review**.

Folders, tags, frontmatter fields, title formats and item types are all settings (in
tabs: Notes, Extra folders, Item types, Checkboxes, Review page), so the
plugin should fit any vault that keeps periodic notes with a review flag.

## Installing with BRAT

Until the plugin is in the community store, install it with
[BRAT](https://github.com/TfTHacker/obsidian42-brat):

1. Install and enable **BRAT** from Community plugins.
2. Run the command **BRAT: Add a beta plugin for testing**.
3. Paste `https://github.com/Tigertenzin/obsidian-daily-review` and confirm.
4. Enable **Periodic Note Review** under Community plugins.

BRAT checks for new releases and updates the plugin for you.

## Settings

Out of the box it looks for notes titled `2026-11-22`, `2026-W47`, `2026-11`, `2026-Q4`
and `2026` anywhere in the vault, and treats a note as unreviewed until its frontmatter
has `reviewed: true`. Every part of that can be changed:

- **Notes:** the folder and tag that mark a note as periodic, and each kind's tag and
  title format (moment.js syntax). Every kind (daily, weekly, monthly, quarterly, yearly)
  can be included in or left out of the review.
- **Review state:** the frontmatter field to read and write, and what a missing field means.
- **Item types:** an ordered list. Each type has a label, a colour and heading patterns.
  A live preview shows which headings in your notes each type matches, and which
  headings count as Other.
- **Extra folders:** any number of folders of dated notes. Each has a folder (with search),
  a label and colour, a date format, and a file name pattern: a regular expression where
  `{date}` stands for the date, so `{date}.*` ignores anything after it and `.* {date}`
  finds a date at the end. The date format can include a time (`YYYY-MM-DD HHmm`), shown
  on the scrap and left out of its name, and can list alternatives separated by `|`. A live preview shows which notes match and how each date is
  read. Scraps use the daily notes' review field unless a folder names its own true/false
  property, and a folder can give items under no matching heading an item type. Whether
  scraps sit below the daily note or get their own pages is a setting, and the command
  **Show extra notes below the daily note or as their own pages** switches it.
- **The page:** how open items are highlighted (tint, bar, checkbox or nothing), which
  code block languages to hide (queries like `tasks` and `dataview`), which callout
  types to hide (say `jump` for a `> [!jump]` block of navigation buttons), and whether
  checkboxes can be ticked from the page. Items carrying the task tag are toggled through
  the [Tasks](https://github.com/obsidian-tasks-group/obsidian-tasks) plugin when it's
  installed, so its done dates and recurrence apply.
- **Banners:** a periodic note's banner image (from its `banner` property: a vault path,
  a `[[link]]`, an `![[embed]]` or a web address) across the top of the page, with its
  height on desktop and on phone and tablet, a faded or straight bottom edge, and which
  kinds of note show one. The banner and emblem can also stay on a day whose daily note
  is reviewed and left off the page while its scraps wait.
- **Emblem:** a shape at the top right of a periodic note's page, taken from a CSS custom
  property that a snippet sets (used as a mask image, with an optional colour property),
  so a note's `cssclasses` can change it. Its size is a multiple of the title's text size.
  Nothing shows when the property isn't set.
- **Status bar (desktop):** whether to show the count of notes to review, and whether it
  reads "18 to review" with an icon, just the icon and number, or text only.

## Development

```sh
npm install
npm test            # unit tests for the parsing core (vitest)
npm run build       # type-check and build main.js
OUT_DIR=/path/to/vault/.obsidian/plugins/periodic-note-review npm run dev   # watch build
```

The parsing logic lives in `src/core/` as pure functions with no Obsidian dependencies
beyond `moment`; the view, store and settings tab are in `src/`.

To release: `npm version patch` (updates `manifest.json` and `versions.json`), push the
tag, and attach `main.js`, `manifest.json` and `styles.css` to a GitHub release named
after the version.

## License

MIT
