# Marketplace Favorites

Star cards in Spicetify Marketplace and sort the starred ones first. Favorites
are saved locally and, only if you agree once, backed up to private playlists in
your Spotify account so they survive a reinstall or a new PC.

## Features

- **Star any card.** A star button sits in the top-right corner of every
  Marketplace card: Extensions, Themes, Snippets, Apps and Installed.
- **Favorites first.** Adds a `★ Favorites first` option to Marketplace's own
  sort dropdown. Starred cards move to the front using a scoped CSS `order`
  rule, so Marketplace's React tree is never reordered or rewritten.
- **Local first.** Favorites are stored in `localStorage` and work with no
  account and no network.
- **Optional account backup.** After you confirm once, favorites are stored as
  short hash codes in the description of private playlists named
  `Marketplace Favorites backup 1`, `... 2`, and so on. The playlists contain no
  tracks and live in a folder named **z Marketplace Favorites**, which sorts to
  the bottom of your library. Restoring matches those codes against the cards
  you see, so a restored favorite lights up when its card appears.
- **JSON backup.** The panel can download a JSON file with favorite names and
  hashes, and import it later. It works with account backup on or off and does
  not touch the network.
- **Three-way merge.** Local favorites and backups are merged against the last
  synced state, so removing a favorite on one machine is not undone by a stale
  copy on another.
- **Lazy and scoped.** Nothing observes the page outside the Marketplace route.
  One MutationObserver processes only new or changed cards in small
  animation-frame batches. The sort menu is only polled for 1.5 s after a click
  on the sort control.
- **No Marketplace edits.** It does not modify Marketplace's files or hook its
  React state. It only adds a star button and a CSS order rule.

## Install

### Spicetify Marketplace (recommended)

1. Open **Marketplace → Extensions**.
2. Search for **Marketplace Favorites** and install it.
3. Restart Spotify when prompted.

### Manually

1. Download
   [`marketplace-favorites.js`](https://github.com/10k-Reaper/spicetify-extensions/releases/latest/download/marketplace-favorites.js)
   from the [latest release](https://github.com/10k-Reaper/spicetify-extensions/releases/latest),
   or take the file from this repository.
2. Copy it into your Spicetify extensions folder:
   - Windows: `%APPDATA%\spicetify\Extensions\`
   - Linux/macOS: `~/.config/spicetify/Extensions/`
3. Add it to the extensions list and apply:

   ```
   spicetify config extensions marketplace-favorites.js
   spicetify apply
   ```

4. Restart Spotify.

> Marketplace only lists extensions **it** installed. A manual install runs
> normally but does not appear under **Installed**, and Marketplace will not
> offer to remove or update it.

## Usage

1. Open **Marketplace** and click the star on any card. The star fills in and
   the favorite is saved immediately.
2. Open Marketplace's sort dropdown and choose **★ Favorites first**. Choose
   any other sort to return to normal.
3. To change backup or run diagnostics, open the profile menu (your avatar, top
   right) and choose **Marketplace Favorites**.

The panel shows the installed version, the favorite count, whether account
backup is on, which backup method is active, the last sync result, the number of
cards currently on screen and the last error.

### Account backup

The first time you star a card, a dialog asks whether to back up favorites to
your Spotify account. Choose **Create private backup** to allow it, or **Keep
local only** to stay offline. You can change this later in the panel.

When backup is on:

- The extension creates a folder named **z Marketplace Favorites** and puts
  private playlists named **Marketplace Favorites backup 1**, **... 2**, and so
  on inside it. Existing backup playlists are moved into the folder on the next
  sync. The `z` keeps the folder at the bottom of the library list.
- Each playlist stores 29 short codes in its description.
- The playlists stay empty (no tracks). Deleting them or the folder removes the
  cloud copy.
- Nothing is uploaded until you star or unstar a card, or open the panel and run
  a sync.
- The panel's **Backup method** row shows `Spotify internal API` on current
  clients. `Web API` means an older client where the internal API was not
  available; backup may be rate-limited on those builds.

To restore on a new install, sign in to the same Spotify account, install the
extension and open Marketplace. A read-only lookup runs once and fills in the
favorites from your backup.

### JSON backup

The panel's **Download JSON** button saves a file named
`marketplace-favorites-YYYY-MM-DD.json` with every favorite's hash, name and
date. **Import JSON** merges a saved file into the local list; existing
favorites are kept. JSON backups are stored wherever you save the file and are
never uploaded.

You can also use the console:

```js
copy(JSON.stringify(__mpFav.exportJSON(), null, 2)); // copy to the clipboard
__mpFav.importJSON(text);                            // merge a saved file
```

### Commands

Open DevTools (`Ctrl+Shift+I`) and use:

| Command | What it does |
| --- | --- |
| `__mpFav.report()` | Version, route, favorite count, backup state and last error. Good for a bug report. |
| `__mpFav.sync()` | Runs a backup sync now. |
| `__mpFav.exportJSON()` | Returns the JSON backup as an object. |
| `__mpFav.downloadJSON()` | Downloads the JSON backup file. |
| `__mpFav.importJSON(text)` | Merges a JSON backup (string or object) into the local list. |
| `__mpFav.diagnose()` | What matched on the current Marketplace page (cards, title, author, stars, sort box). |
| `__mpFav.diagnoseBackup()` | Backup method and the backup playlists it can read. |
| `__mpFav.openSettings()` | Opens the panel. |
| `__mpFav.sortFirst(true)` | Turns **Favorites first** on or off. |

## What it stores

- `localStorage["marketplace-favorites:v1"]`: favorites, the last synced set and
  backup preference. It never leaves your machine unless backup is on.
- Private playlists named **Marketplace Favorites backup N** inside the
  **z Marketplace Favorites** folder: up to 29 short hash codes per playlist in
  the description. No titles, authors or URLs are uploaded; the hash codes are
  matched against the cards you see.
- JSON backups, only when you press **Download JSON**. The file stays wherever
  you save it.

Favorite names are shown only in the panel. The backup stores no names.

## Troubleshooting

- **Stars do not appear.** Reload Spotify. If Marketplace changed its card
  markup, run `__mpFav.diagnose()` on the Marketplace page and compare
  `cards`, `headingFound` and `authorFound`.
- **Favorites first does not move cards.** Make sure the option is selected in
  Marketplace's own dropdown. The sort is visual: cards are ordered with CSS,
  not rewritten.
- **Backup says "failed (nothing changed)".** Run `__mpFav.diagnoseBackup()`.
  The last error is also shown in the panel. Nothing is changed in local state
  when a write fails.
- **Backup method says `Web API`.** The internal Spotify API was not available,
  so the extension used the public Web API, which some client builds rate-limit.
  Update Spotify and Spicetify, then reload.
- **Backup playlist exists but its description cannot be read.** The extension
  refuses to treat an unreadable backup as empty, so it does not wipe favorites.
  Inspect or delete that playlist, then run `__mpFav.sync()`.

## Uninstall

1. Remove the extension in **Marketplace → Installed**, or run:

   ```
   spicetify config extensions marketplace-favorites.js-
   spicetify apply -n
   ```

2. Restart Spotify.
3. Optionally delete the **z Marketplace Favorites** folder (and the backup
   playlists inside it) in your Spotify library to remove the cloud copy. Local
   favorites stay in `localStorage` until you clear site data; deleting the
   extension does not remove them.

## License

MIT. See the repository [LICENSE](../LICENSE).
