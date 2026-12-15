# Marketplace Favorites

Star cards in Spicetify Marketplace and sort the starred ones first. Favorites are saved locally. If you agree once, they're also backed up to private playlists in your Spotify account, so they survive a reinstall or a new PC.

## What it does

- **Stars on every card.** A star button sits in the top-right corner of each Marketplace card: Extensions, Themes, Snippets, Apps and Installed.
- **Favorites first.** Adds a `★ Favorites first` option to Marketplace's own sort dropdown. Starred cards move to the front with a scoped CSS `order` rule, so Marketplace's React tree is never reordered or rewritten.
- **Local by default.** Favorites live in `localStorage` and work with no account and no network.
- **Optional account backup.** After you confirm once, favorites are stored as short hash codes in the description of private playlists named `Marketplace Favorites backup 1`, `... 2`, and so on. The playlists contain no tracks and sit in a folder called **z Marketplace Favorites**, which sorts to the bottom of your library. Restoring matches those codes against the cards you see, so a restored favorite lights up when its card appears.
- **JSON backup.** The panel can download a JSON file with favorite names and hashes and import it later. It works whether or not account backup is on, and it never touches the network.
- **Three-way merge.** Local favorites and backups are merged against the last synced state, so removing a favorite on one machine isn't undone by a stale copy on another.

It's built to stay out of the way. Nothing observes the page outside the Marketplace route. One `MutationObserver` handles only new or changed cards, in small animation-frame batches, and the sort menu is polled for 1.5 s after a click on the sort control and not otherwise. It doesn't modify Marketplace's files or hook its React state; it only adds a star button and a CSS order rule.

## Install

### Spicetify Marketplace (recommended)

1. Open **Marketplace → Extensions**.
2. Search for **Marketplace Favorites** and install it.
3. Restart Spotify when prompted.

### Manually

1. Download [`marketplace-favorites.js`](https://github.com/10k-Reaper/spicetify-extensions/releases/latest/download/marketplace-favorites.js) from the [latest release](https://github.com/10k-Reaper/spicetify-extensions/releases/latest), or take the file from this repository.
2. Copy it into your Spicetify extensions folder:
   - Windows: `%APPDATA%\spicetify\Extensions\`
   - Linux/macOS: `~/.config/spicetify/Extensions/`
3. Add it to the extensions list and apply:

   ```
   spicetify config extensions marketplace-favorites.js
   spicetify apply
   ```

4. Restart Spotify.

Marketplace only lists extensions it installed itself. A manual install works the same but won't appear under **Installed**, and Marketplace won't offer to update or remove it.

## Using it

1. Open **Marketplace** and click the star on any card. It fills in and the favorite is saved immediately.
2. Open Marketplace's sort dropdown and pick **★ Favorites first**. Pick any other sort to go back to normal.
3. For backup settings and diagnostics, open the profile menu (your avatar, top right) and choose **Marketplace Favorites**.

The panel shows the installed version, the favorite count, whether account backup is on, which backup method is active, the last sync result, how many cards are on screen and the last error.

### Account backup

The first time you star a card, a dialog asks whether to back up favorites to your Spotify account. **Create private backup** turns it on; **Keep local only** keeps everything offline. You can change your mind in the panel.

With backup on:

- The extension creates a folder called **z Marketplace Favorites** and puts the private backup playlists inside it. Any existing backup playlists are moved into the folder on the next sync. The `z` keeps it at the bottom of the library list.
- Each playlist stores 29 short codes in its description and has no tracks. Deleting the playlists or the folder removes the cloud copy.
- Nothing is uploaded until you star or unstar a card, or open the panel and run a sync.
- The panel's **Backup method** row says `Spotify internal API` on current clients. `Web API` means an older client without the internal API, and backup may be rate-limited there.

To restore on a new install, sign in to the same Spotify account, install the extension and open Marketplace. A read-only lookup runs once and fills in your favorites from the backup.

### JSON backup

**Download JSON** in the panel saves `marketplace-favorites-YYYY-MM-DD.json` with each favorite's hash, name and date. **Import JSON** merges a saved file into the local list and keeps existing favorites. The file stays wherever you save it and is never uploaded.

From the console:

```js
copy(JSON.stringify(__mpFav.exportJSON(), null, 2)); // copy to the clipboard
__mpFav.importJSON(text);                            // merge a saved file
```

### Console commands

Open DevTools (`Ctrl+Shift+I`) and try:

| Command | What it does |
| --- | --- |
| `__mpFav.report()` | Version, route, favorite count, backup state and last error. Good for a bug report. |
| `__mpFav.sync()` | Runs a backup sync now. |
| `__mpFav.exportJSON()` | Returns the JSON backup as an object. |
| `__mpFav.downloadJSON()` | Downloads the JSON backup file. |
| `__mpFav.importJSON(text)` | Merges a JSON backup (string or object) into the local list. |
| `__mpFav.diagnose()` | What matched on the current Marketplace page (cards, title, author, stars, sort box). |
| `__mpFav.diagnoseBackup()` | The backup method and the backup playlists it can read. |
| `__mpFav.openSettings()` | Opens the panel. |
| `__mpFav.sortFirst(true)` | Turns **Favorites first** on or off. |

## What it stores

- `localStorage["marketplace-favorites:v1"]` holds your favorites, the last synced set and your backup preference. It only leaves your machine if backup is on.
- With backup on, private playlists named **Marketplace Favorites backup N** inside the **z Marketplace Favorites** folder hold up to 29 hash codes each in their descriptions. No titles, authors or URLs are uploaded; the codes are matched against the cards you see.
- A JSON file exists only if you press **Download JSON**.

Favorite names appear only in the panel. The backup stores no names.

## Troubleshooting

- **Stars don't appear.** Reload Spotify. If Marketplace changed its card markup, run `__mpFav.diagnose()` on the Marketplace page and compare `cards`, `headingFound` and `authorFound`.
- **Favorites first doesn't move cards.** Check that the option is selected in Marketplace's own dropdown. The sort is visual: cards are ordered with CSS, not rewritten.
- **Backup says "failed (nothing changed)".** Run `__mpFav.diagnoseBackup()`. The last error is also in the panel. Local state isn't changed when a write fails.
- **Backup method says `Web API`.** The internal Spotify API wasn't available, so it fell back to the public Web API, which some client builds rate-limit. Update Spotify and Spicetify, then reload.
- **A backup playlist exists but its description can't be read.** The extension won't treat an unreadable backup as empty, so it won't wipe your favorites. Inspect or delete that playlist, then run `__mpFav.sync()`.

## Uninstall

1. Remove the extension in **Marketplace → Installed**, or run:

   ```
   spicetify config extensions marketplace-favorites.js-
   spicetify apply -n
   ```

2. Restart Spotify.
3. Optionally, delete the **z Marketplace Favorites** folder and the playlists in it to remove the cloud copy. Local favorites stay in `localStorage` until you clear site data, and removing the extension doesn't clear them.

## License

MIT. See the repository [LICENSE](../LICENSE).
