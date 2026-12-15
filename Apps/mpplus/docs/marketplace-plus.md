# Marketplace+

A Spotify-inspired Spicetify custom app with a GitHub-backed catalog, local and remote search, shared favorites, installed-item management, a multi-theme library, Discover, collections, and versioned backup/restore. It keeps the README-based custom-app install flow and adapts to the active Spotify theme.

## What it does

### Live GitHub data
- Fetches extensions, themes, and apps from the GitHub Search API using the `spicetify-extensions`, `spicetify-themes`, and `spicetify-apps` topics.
- Loads snippets from the official Marketplace `snippets.json` and honors the official Marketplace blacklist.
- Paginates automatically near the end of the list when filters are inactive, and provides a manual **Load more** button.
- Sorts stars, favorites, names, and authors client-side, so low-star repositories are not excluded by GitHub's 1,000-result search window.
- Caches GitHub responses across Spotify restarts (search pages for 30 minutes; manifests and snippets for 12 hours by default), revalidates with ETags/Last-Modified when available, and deduplicates concurrent requests for the same URL.
- Serializes GitHub REST API requests and spaces Search API requests by at least 8 seconds to stay below the unauthenticated search quota. Favorites-first paging stops after five catalog pages and makes at most three additional direct favorite lookups per tab/sort session.
- Persists GitHub rate-limit cooldowns across Spotify restarts, honors `Retry-After` and `x-ratelimit-reset`, and applies exponential backoff for secondary rate limits.
- Falls back to stale cached catalog data when GitHub is rate-limiting, returns a server error, or is unreachable. Normal browsing does not keep polling GitHub during a cooldown.

### Search, filter, and sort
- The search box filters the loaded catalog locally as you type, matching repository title, author, tags, and description. It makes no GitHub request per keystroke.
- Press Enter or choose **Search GitHub** to run a user-triggered GitHub Repository Search API query. By default it stays within the current category's Spicetify topic and matches repository names, descriptions, topics, and README text.
- **Include unlisted Spicetify projects** widens the query beyond repositories carrying the Marketplace category topic. It looks for `spicetify` together with your query in repository metadata or README, then keeps only manifests classified for the selected tab.
- GitHub owner qualifiers work in remote searches: use `user:OWNER` or `org:ORG` to narrow results to one account. Local filtering also searches author names already loaded in the catalog.
- Remote search supports pagination, caches identical queries, shares in-flight requests, and skips Favorites-first automatic page-chasing while a direct query is active. The local catalog remains available when no remote query is active.
- If a remote search has no matching manifests on its first page but more GitHub results exist, **Load more GitHub results** stays available.
- Search results include sorting, a searchable tag menu with counts and AND/OR matching, an archived-item toggle, removable filter chips, and a clear-filters action.
- Sort options: Favorites first (your own favorites), Marketplace+ Favorites (community count, marked **New**), GitHub Stars, Recently Added, Oldest, Most Recently Updated, Name, and Author. The two popularity sorts are independent.
- Per-tab sort, tag filters, tag match mode (AND/OR), and search scope are remembered in Marketplace+ preferences.

### Popularity metrics
- Three concepts stay separate in the code, labels, and data model:
  - **GitHub Stars** — public repository popularity reported by GitHub.
  - **Marketplace+ Favorites** — how many Marketplace+ users favorited the same customization, served by the optional community service in `server/`.
  - **My Favorites** — your local record, shared with the Marketplace Favorites extension.
- Cards label both counts explicitly as `<count> Stars` and `<count> Marketplace+`, with tooltips explaining each metric. The community count is never presented as GitHub stars.
- Community counts are requested in batches, cached for 10 minutes, and deduplicated per stable item id. No request is made per card, and no extra GitHub API traffic is generated. While the service is unconfigured or unreachable, cards hide the community count, the **Marketplace+ Favorites** sort falls back to GitHub-star order with a visible note, and no fake zero is shown.
- Favorite and unfavorite actions update your favorites immediately, then sync in the background. Offline events are queued and retried. Each event carries a random id plus an anonymous install id, so retries cannot double-count and unfavoriting reverses an earlier favorite.
- Only stable item ids, favorite/unfavorite actions, and random event ids are sent. No GitHub credentials, personal information, or browsing history is transmitted. Aggregate counts and the sync queue are temporary cache state and are excluded from backups.

### Discover
- A dedicated Discover tab has one header row with the Discover title, type filters (All, Extensions, Themes, Apps, Snippets), and a Refresh button. Type filters apply to the catalog shelves only; Collections, Recently viewed, and Recent searches are unaffected.
- Discover shelves reuse the loaded GitHub metadata: Trending (measured star growth), Recently Updated (activity fallback), New repositories, Most starred, and recommendations from your collections and favorites. Catalog shelf headers show a badge with a tooltip and left/right buttons that scroll the row.
- **Trending** with the **Star Growth** badge uses only star counts recorded on this device, with at least two observations in the last 30 days. It never estimates or extrapolates growth. When there is not enough history, the shelf explains that instead of inventing numbers.
- **Recently Updated** with the **Last Pushed** badge is an activity-based fallback sorted by `pushed_at`, not a star-growth shelf.
- Shelf cards show the avatar and, when installed, an Installed pill at the top, followed by the title and a footer with the author and a metric pill (for example measured star growth for Trending or relative time for Recently Updated). Opening a card still opens its detail view.
- Discover opens lazily and refreshes through the existing search cache, request queue, and in-flight deduplication. Selecting **Themes** or **Apps** loads that type's catalog through the same queue and cache when no items of that type are loaded yet; **Snippets** reuses the built-in snippets data. Its catalog merges into the normal catalog, so browsing Discover does not duplicate API traffic.
- Shelf rows hide their horizontal scrollbars; use the shelf arrows, trackpad, or Shift+wheel to scroll.
- Recommendations use tags from collections and local favorites. No behavioral tracking leaves the device.

### Collections and history
- Add any catalog, installed, or saved item to a named collection from its card or detail view. Collections are stored locally and survive reinstall and restore.
- Collection and history entries use stable identifiers (`repo:owner/repo:type:entryPath`, `app:owner/repo`, `snippet:<normalized-key>`) instead of favorite hashes, so renaming a title or changing the favorites file does not break them.
- Recently viewed items are recorded when a detail view opens. Recently viewed items and recent searches can be removed individually or cleared from Discover and Settings.
- Opening a saved or recent item checks the loaded catalog first, then the repository cache, and falls back to a read-only snapshot only when the repository can no longer be resolved. Snapshot-only items cannot be installed.

### Bulk actions
- The Installed tab has a selection mode with per-card checkboxes, **Select all**, and a bulk bar for enable, disable, update, and remove.
- Bulk actions reuse the same install/remove/enable paths as individual actions and suppress per-item reload prompts. A single reload is requested at the end only when an extension or a theme with included scripts actually changed.
- Bulk update includes only selected items whose stored update status says an update is available.

### Shared favorites
- Uses the same `localStorage["marketplace-favorites:v1"]` record and FNV-1a hash convention as Marketplace Favorites.
- Toggle favorites from cards; Favorites first sorts them to the front.
- When needed, favorite repositories are looked up directly by name after the regular GitHub search window is exhausted.

### Installed-item management
- The Installed tab groups themes, snippets, extensions, and recognized custom apps separately.
- Extensions and snippets can be disabled without deleting their saved records, then re-enabled without reinstalling.
- Repository-based extensions and themes support forced update checks, individual updates, and sequential **Update all**.
- Update matching checks the original manifest entry. If the entry cannot be identified unambiguously, Marketplace+ stops rather than updating a different item from the same repository.
- New installs and updates are pinned to exact Git commit SHAs. After an update from a pinned version, the Installed tab offers rollback to the exact previous revision. A legacy install without a saved commit SHA creates a trustworthy rollback point after its first successful update.
- Custom apps keep their author-published README instructions and use explicit Spicetify CLI enable/disable commands. Marketplace+ does not invent a universal custom-app installer or updater.

### Detail modal
- Shows the preview image, description, tags, repository metadata (stars, forks, issues, language, license, creation date, branch), commit/archived status, author links, and README content. The relative Updated date appears on catalog cards only and is not repeated in the modal.
- Includes install/remove controls for supported extensions, themes, and snippets, plus a color-scheme selector for any installed theme.
- Custom apps use their repository-published installation instructions. Marketplace+ extracts platform-specific commands from the README, provides copy buttons, and links directly to GitHub when no supported command is documented. It does not generate or execute replacement installers.
- Uses a body-level portal, keyboard focus handling, Escape-to-close, and a scrollable README area.

## Theme installation and runtime

Marketplace+ follows the official Marketplace storage contract:

| Key | Contents |
|---|---|
| `marketplace:installed-extensions` | Installed extension storage keys |
| `marketplace:installed-snippets` | Snippet storage keys |
| `marketplace:installed-themes` | Installed theme storage keys |
| `mpplus:disabled-items` | Installed extension/snippet keys intentionally disabled by Marketplace+ |
| `marketplace:theme-installed` | Storage key of the currently active theme |
| `mpplus:local-theme` | Private snapshot of the theme that was active before Marketplace+ took control |
| `mpplus:local-color-scheme` | Color scheme to restore when the Marketplace+ theme is removed |
| `marketplace:local-theme` | Official Marketplace-owned key; Marketplace+ reads it only as a one-time migration source and does not overwrite it |
| `mpplus:prepared-apps` | Custom-app metadata observed from enablement and README hints |
| `mpplus:update-backups` | Previous pinned records for rollback after an update |
| `mpplus:data:v1:preferences` | Per-tab sort, tags, tag mode, search scope, tab, compact mode, shortcuts, and update-notification settings |
| `mpplus:data:v1:collections` | Named collections of stable item snapshots |
| `mpplus:data:v1:recently-viewed` | Recently opened items |
| `mpplus:data:v1:search-history` | Recent GitHub searches |
| `mpplus:data:v1:trend-snapshots` | Local daily star observations used by measured growth |
| `mpplus:popularity-cache:v1` | Cached Marketplace+ community favorite counts (cache state, never backed up) |
| `mpplus:popularity-queue:v1` | Unsent favorite/unfavorite events for offline sync (cache state, never backed up) |
| `mpplus:popularity-client:v1` | Random anonymous install id used to make community counting idempotent |

User data is wrapped in a schema-versioned envelope (`{v, updatedAt, data}`) and validated and sanitized on read and restore. Installed-item registries remain in the official Marketplace keys; the `mpplus:data:v1:*` keys are additive.

Theme records preserve their manifest, repository, branch, CSS URL, `color.ini` URL, parsed schemes, selected scheme, and optional manifest `include` scripts. Multiple themes remain installed in the theme library while only one Marketplace+ theme is active at a time. Switching themes changes the active reference without deleting the previously installed theme. Each installed theme can retain its own selected color scheme. Legacy Marketplace+ extension, theme, and snippet records are migrated into the correct category lists. Legacy custom-app records that were incorrectly treated as extensions are moved to `mpplus:prepared-apps` and removed from the extension registry.

When a theme is activated, Marketplace+:

1. Parses `color.ini` and selects the requested scheme, or the first available scheme by default.
2. Injects both `--spice-*` and `--spice-rgb-*` variables so themes and components that use either variable format receive the selected colors.
3. Fetches the complete `user.css` without the README/text preview size limit.
4. Rewrites relative `url(...)` and quoted `@import` references relative to the theme stylesheet, using the repository's jsDelivr CDN URL when possible.
5. Loads manifest `include` scripts in their declared order, preserves module scripts, and marks them so Marketplace+ can remove scripts belonging to a replaced theme.
6. Updates `Spicetify.Config.current_theme` and `Spicetify.Config.color_scheme`.

The active theme is restored at Spotify startup by `marketplace-plus-theme-runtime.js`, registered through `manifest.json`'s `subfiles_extension`. It runs independently of opening the Marketplace+ custom app. The custom app and startup companion share the same style/script markers to avoid duplicate injection. When the official Marketplace companion is available and is eligible to initialize the active theme, Marketplace+ defers to it; otherwise its companion provides the fallback startup restore. This prevents manifest `include` scripts from running twice. Marketplace+ stores its original-theme snapshot under its own `mpplus:` key because the official Marketplace rewrites `marketplace:local-theme` during startup; the fallback startup companion leaves `Spicetify.Config.current_theme` untouched so it does not interfere with the official startup check.

Theme CSS and color schemes are applied immediately. A Spotify reload is requested when a theme contains included JavaScript, because those scripts are startup-level code. Removing the active theme removes Marketplace+'s injected CSS, restores the saved local theme and color scheme, and clears Marketplace+'s private restoration snapshot so later startups do not restore stale settings.

### Storage compatibility

Marketplace+ uses the official `spicetify-marketplace` IndexedDB database and its Dexie-compatible `settings` object store (`{ key, value }` rows). If an older Marketplace+ build created a legacy `keyval`/`keyvaluepairs` store, the storage adapter creates the official `settings` store and copies the existing key/value entries. When IndexedDB is unavailable, it falls back to the same Marketplace-prefixed localStorage storage used by Spicetify Marketplace.

### Marketplace+ appearance

The Marketplace+ interface uses Spotify's active Spicetify color variables (main, sidebar/card, highlight, button, text, accent, and notification colors). Secondary text is blended from the primary theme text and the actual surface color rather than trusting a potentially low-contrast `--spice-subtext` value. Cards, dialogs, dropdowns, and README panels derive their secondary colors from their own backgrounds.

## Extension, custom-app, and snippet installation

- Extensions are saved to `marketplace:installed-extensions` and request a Spotify reload after enable/disable, installation, or removal. Disabling removes an item from the active registry but keeps its saved record so it can be re-enabled without reinstalling. Toggling from a detail view closes that view before the reload prompt appears, so the prompt is never hidden behind the app's modal.
- Custom apps are not treated as extensions. They must exist as files under Spicetify's `CustomApps` directory and be enabled through `spicetify config custom_apps <folder>` followed by `spicetify apply`.
- Catalog classification prefers a manifest's explicit type and theme-file markers (`usercss`, `schemes`, or equivalent). A JavaScript `main` entrypoint without theme files is not shown in Themes, even if its repository has a misleading `spicetify-themes` topic.
- Marketplace+ reads the app repository README and extracts documented Windows PowerShell, macOS, and Linux install commands from platform-labelled sections or language-labelled code blocks. It displays the original command without rewriting or executing it and provides a copy button. If no recognizable command is present, the modal links directly to the GitHub repository instead of generating a substitute installer. Users should review third-party commands before running them.
- Older Marketplace+ records that falsely marked custom apps as installed extensions are migrated out of the official extension registry. They are retained in `mpplus:prepared-apps` as metadata and are not executed as extensions.
- Snippets are saved to `marketplace:installed-snippets` and injected as individual marked style elements. Disabling a snippet retains its saved record and immediately removes its injected style, including the built-in Marketplace's combined snippet style and any stale marked style nodes; re-enabling it restores the CSS. Uninstalling removes the record. Snippets installed under the built-in Marketplace's display-title keys are matched to Marketplace+'s catalog slugs, so they can be toggled and removed without reinstalling.
- Themes are saved to `marketplace:installed-themes`; the active theme is identified by `marketplace:theme-installed`. Multiple themes can remain installed. The Installed tab provides Apply theme controls, per-theme color-scheme selection through the detail view, and individual removal. Removing or deactivating the active theme restores the saved pre-Marketplace+ Spotify theme. Applying another installed theme does not uninstall or overwrite the others.
- The Installed tab includes **Check for updates**, individual **Update** actions, and **Update all** for repository-based extensions and themes. When an installed record has an exact commit SHA, the check compares it with the repository's latest commit on its branch; otherwise it falls back to comparing `pushed_at`. The update action verifies that it can safely match the original manifest by name or entrypoint before replacing it. If it cannot match the original item, it stops instead of installing a different item from the same repository.
- New extension and theme installations are pinned to the exact Git commit SHA used for their files. Before an update, Marketplace+ preserves the previous record when it has an exact commit pin. A **Rollback** action restores that exact prior commit, and swaps the current version into the backup so rollback can be reversed. Existing installations created before commit pinning do not have a trustworthy old source revision; their first update establishes a pinned version but does not advertise a rollback to an unpinned revision.
- Update availability is tracked per installed manifest entry, even when multiple extensions or themes come from the same repository. Commit compare and `pushed_at` are only signals; each entry is updated independently and is matched against its own name/entrypoint. Update notifications can be limited to extensions, themes, both, or disabled, and an automatic check runs at most once per day.
- Custom apps continue to use their own author-published README commands. Installed app records expose **README commands** for reviewing those instructions. Marketplace+ cannot safely infer a universal update command for custom apps, so follow the project's update guidance. The app management controls provide copyable Spicetify CLI commands to enable or disable the app; both operations leave the app files in `CustomApps`. After a custom app has been observed enabled once, Marketplace+ retains its folder mapping so it remains visible in Installed after it is disabled and can be enabled again.
- The Installed tab lists items genuinely registered through Marketplace+'s supported runtime paths. A custom app prepared by Marketplace+ appears after you run the repository author's installation command, Spicetify enables its folder name in `custom_apps`, and Spotify restarts. Marketplace+ detects that state through `Spicetify.Config.custom_apps`, using repository/title names and folder-name hints extracted from the README where available. Removing a custom app displays a platform-appropriate `spicetify config custom_apps <folder>-` command followed by `spicetify apply`. This disables the app but leaves its files in `CustomApps` for manual removal or recovery.

## Backup and restore

Marketplace+ can export and import its local state as a versioned JSON file from the Settings pop-out.

- The backup format is identified as `marketplace-plus-backup` with schema version `1`. It includes favorites, installed item records, active theme selection, rollback backups, custom-app metadata, collections, recently viewed items, search history, and preferences.
- GitHub response caches, request/cooldown state, failed-request markers, local star observations, community popularity counts, and the offline popularity sync queue are never exported.
- Export creates a JSON file in the browser/Spotify context and can be imported again through the same panel.
- Import validates the file, reports counts and conflicts, and supports **Merge** (default) or **Replace**. Merge keeps destination-only records and adds missing ones; conflicts can favor the destination or the backup. Replace removes current Marketplace+ registry/data entries before applying the backup.
- A failed restore automatically attempts to recover the previous state from a snapshot taken before the import.
- The destination machine's original Spotify theme snapshot (`mpplus:local-theme`, `mpplus:local-color-scheme`) is preserved. A backup never overwrites the rollback theme that belongs to the machine performing the restore; one is created only when the destination has none.
- Restoring installed extensions or a different active theme reports that a Spotify reload is needed, but the restore itself never forces a reload mid-operation.

## Settings

- Settings is an icon in the top-right of the Marketplace+ header and opens a pop-out dialog; it is not a tab. Backup & Restore and About remain available inside it.
- General preferences: show archived repositories, compact cards, keyboard shortcuts, and update-notification scope (all, extensions only, themes only, or none).
- Local data actions: clear the GitHub response cache, search history, or recently viewed items. Clearing these never deletes favorites, collections, or installed items.
- About shows the Marketplace+ version, data schema version, collection count, the community popularity service status, and a **Check for Marketplace+ updates** action. That check is separate from installed-extension/theme updates: it reads the version from the `Apps/mpplus/manifest.json` file in `10k-Reaper/spicetify-extensions`, reports the installed and latest versions, and offers a copyable CustomApp update command (PowerShell on Windows) when the published version is newer. If the repository has not published that version file yet, the panel says so instead of guessing.
- Keyboard shortcuts (when enabled): `/` or `Ctrl/Cmd+K` focuses the Marketplace+ search bar. `Ctrl/Cmd+K` is intercepted in the capture phase so Spotify's own search does not open. Shortcuts are ignored while typing in an input, textarea, select, or contenteditable element.
- Compact mode reduces card height and hides descriptions while keeping the actions and metadata.

## Card controls

- Cards show the GitHub star count as `<count> Stars` and the relative Updated date. The detail modal keeps the metadata card (including Stars) but does not repeat the relative Updated label.
- The favorite star is always the right-most control in the card's top-right row. The collection (folder) icon sits next to it.
- Install/download and remove share the bottom-right slot: an uninstalled card shows the install action there, and an installed extension, theme, or snippet shows the trash action there. An installed custom app shows its enable/disable action in that slot. The two states cannot overlap.
- Hovering the trash button animates the lid. Clicking it asks for confirmation; Ctrl+click (Cmd+click on macOS) on the trash button skips the dialog.

## Sticky header and scroll

- Scrolling past the search/filter controls reveals a compact sticky header matching the compact Marketplace+ layout: title, tabs, settings, search, tags, item count, and sort in two rows. The search field stays synchronized with the main one. The bar slides in from beneath Spotify's top bar inside the app's content area.
- On the Discover tab, the compact sticky header keeps only the Marketplace+ title, tabs, settings, and a Refresh catalog button; it omits search, tags, count, and sort.
- The Back to top control is an icon-only circular button centered below the sticky header (or at the top of the content when the compact header is hidden), so it never covers the compact header.
- Search placeholders follow the active tab, for example **Search Extensions** or **Search Installed**.

## Accessibility and layout

- Semantic HTML and ARIA labels and roles.
- Keyboard navigation, visible focus indicators, and Escape-to-close for the detail modal and collection picker.
- Selection checkboxes and the bulk-action bar expose accessible labels; collections and history list items have explicit action labels.
- Discover shelves scroll horizontally with arrow controls and remain keyboard-focusable without trapping focus.
- Respects `prefers-reduced-motion` and forced-colors preferences.
- Responsive auto-fill card grid on wider displays, collapsing to one column below 700px.

## Community popularity service (optional)

Marketplace+ works without it. To enable community Marketplace+ Favorites counts, deploy `Apps/mpplus/server` (Cloudflare Worker + Durable Object), then set `POPULARITY_ENDPOINT` in `index.js` to the deployed base URL. See `Apps/mpplus/server/README.md`. The app degrades gracefully to GitHub-star ordering while the service is unconfigured or unreachable, and the About panel shows the current service status and queued offline changes.

## Installation

### From Spicetify Marketplace (once published)
1. Open **Marketplace → Custom Apps**.
2. Search for **Marketplace+**.
3. Install and restart Spotify. The `subfiles_extension` companion will be registered as a startup extension.

### Manual development install
1. Copy the complete `Apps/mpplus` folder from the repository to your Spicetify `CustomApps` directory.
2. Ensure `mpplus` is enabled in your Spicetify custom-app configuration.
3. Run `spicetify apply` and restart Spotify.

Keep `index.js`, `manifest.json`, and `marketplace-plus-theme-runtime.js` together in the `mpplus` directory. The runtime file must remain at the app folder's root because Spicetify does not support nested paths for `subfiles_extension` entries.
