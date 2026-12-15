# Performance Adviser

A Spicetify extension that measures how smoothly Spotify scrolls, works out which snippet, theme or extension is costing you frames, and applies reversible CSS fixes for the rest. It's one file and it never touches Spotify's own JavaScript.

![Performance Adviser panel](preview/perf-adviser-preview.png)

![Release downloads](https://img.shields.io/github/downloads/10k-Reaper/spicetify-extensions/total?label=release%20downloads)

On Home, the recommended preset took scrolling from 27.7 to 72.0 fps in my tests (one machine, synthetic scroll, details under [Results](#results)). If Home stutters when you scroll, that is the case this was built for.

## What it does

**Fixes.** Each one is a separate toggle, and the panel shows the before/after it measured for that toggle.

- **Sticky header blur.** Removes the backdrop blur on the sticky header surfaces and gives them a solid theme-coloured background.
- **Home card play button.** Hides the card play button only while Home is scrolling. Spotify repositions that button's tooltip on every scroll frame, and that was the biggest single cost I found.
- **Runtime CSS patches.** Parks `:has()` rules in Spotify's own stylesheets that currently match nothing, and restores each one the moment its target appears. Stylesheets from themes, snippets and other extensions are never modified.

**Opt-in extras.**

- **Rotating cover art.** Pauses a spinning `.cover-art` animation and names the snippet or theme that adds it. Removing that source is the better fix; this is for people who want to keep the look.
- **Offscreen animations.** Pauses endless CSS animations while their element is outside the viewport and resumes them when it scrolls in.
- **Theme tweaks.** A cosmetic bundle (purple border on Marketplace installed cards, a button colour, a 72 px player bar). It isn't a performance fix and it's never part of the recommended preset.

**Diagnostics.**

- A live scan of your setup: Marketplace extensions and snippets, the active theme, blur surfaces, the heaviest CSS sources, infinite animations, page zoom, and any ad or video containers (named only, nothing is hidden or paused).
- A profiler that attributes callback time, forced layout reads, long tasks and long-animation-frame data to the script responsible, including the file, line and column of slow layout reads inside Spotify's own bundle.
- A slow-frame recorder, a route-change cost timer and an author check for extension developers. All three are off by default and install nothing while off.
- Selector health, which tells you when a Spotify update has renamed a class this extension depends on.
- A guided bisect that narrows down a misbehaving extension by halving your list. You do the toggling in Marketplace; the extension never does it for you.

Opening the panel only scans. Nothing scrolls and no popup closes until you press **Measure**. **Pause all fixes** switches every injected rule and patch off at once while remembering your individual choices, so you can compare against stock Spotify.

It makes no network requests and writes no files. What it does change: in-memory CSS, its saved choices and history in `localStorage`, and Spotify's page zoom, but only when you press the zoom reset button.

## Install

### Spicetify Marketplace (recommended)

1. Open **Marketplace → Extensions**.
2. Search for **Performance Adviser** and install it.
3. Restart Spotify when prompted.

### Manually

1. Download [`perf-adviser.js`](https://github.com/10k-Reaper/spicetify-extensions/releases/latest/download/perf-adviser.js) from the [latest release](https://github.com/10k-Reaper/spicetify-extensions/releases/latest), or run `gh release download -R 10k-Reaper/spicetify-extensions --pattern perf-adviser.js`.
2. Copy it into your Spicetify extensions folder:
   - Windows: `%APPDATA%\spicetify\Extensions\`
   - Linux/macOS: `~/.config/spicetify/Extensions/`
3. Add it to the extensions list and apply:

   ```sh
   spicetify config extensions perf-adviser.js
   spicetify apply -n
   ```

   This appends `perf-adviser.js` to the list, or creates the line if there isn't one. Load order doesn't matter for the CSS fixes. It does matter for **Author mode**, which can only inventory extensions loaded *after* Perf Adviser, so put it first if you want to check another extension.
4. Restart Spotify.

Two notes:

- The download badge counts release-asset downloads only. Marketplace installs are served through jsDelivr, so GitHub never sees them. Read it as manual downloads, not installs.
- Marketplace only lists extensions it installed itself. A manual install works the same, but it won't appear under **Installed** and Marketplace won't offer to update or remove it.

## Using it

1. Click the **Perf Adviser** icon in the top bar (the clock badge). This scans your setup but doesn't measure anything yet.
2. Press **Measure**. The first run is 5 seconds; **Measure again** does two 6-second runs. The panel closes while it runs, because an open popup costs frames, and reopens when it's done.
3. Read the findings under the score. They list live evidence: an active header blur, a running animation and the snippet or theme that declares it, CSS blocks with a lot of selectors, or the sources from your last profile.
4. Try the toggles under **Fixes you can try**, or press **Apply recommended** for a starting point. Each toggle applies straight away and has a short explanation plus an expandable **What this changes technically** note.
5. To compare against unmodified Spotify, press **Pause all fixes**. **Resume all fixes** puts back exactly what you had. The icon and panel stay available while paused, including after a reload.
6. If the whole UI looks shrunken after Spotify has been in the background, press **Reset zoom to 100%** under **Page zoom**. That's a display fix, not an FPS one.

If you edit an extension file by hand, the header's **Reload Spotify** button re-runs extensions from disk. It can't pick up changes made by `spicetify apply`; restart Spotify for those.

### Profiling a slow page

Open the **Advanced** tab and press **Start recording**, scroll for about ten seconds, then reopen the panel and press **Stop recording**. The profile names the extension or script that owns the cost.

Under the source table, **Slowest forced layout reads** lists every read over 2 ms with the file, line and column that made it. A second table shows which element each read was made on and which element was under the pointer at the time (captured for reads of 5 ms or more), which is how you tell a card title from a scroll container.

### Bisect

The **Bisect** tab walks you through disabling half of your installed extensions in Marketplace, reloading and measuring. It compares each change against a noise band measured from two identical runs.

**Open Marketplace → Installed** jumps to the right page and outlines the cards for the round. An enable round opens **Extensions** instead, because Marketplace moves a removed extension's card there. While a round is waiting, the extension hides Marketplace's own reload prompt and shows its own note above the player bar, so you only reload once every outlined card is changed. It never turns an extension on or off itself.

### Author mode

For extension developers. Turn it on in **Advanced**, press **Reload Spotify** when the panel says a reload is pending, then press **Author check** on a source. The card walks through the steps and keeps the thresholds and wrapper costs in a **How this works technically** note.

## Settings

| Setting | Default | What it does | Trade-off |
|---|---|---|---|
| Sticky header blur | On | Sets `--header-filters: none` and gives the five sticky header surfaces a solid background in the theme's surface colour. | The header loses its frosted look. Themes that hard-code the filter ignore the variable. |
| Home card play button | On | Adds a class to `[data-testid="home-page"]` while it scrolls, which hides `.main-card-PlayButtonContainer` and stops the tooltip being repositioned every frame. Lyrics, playlists and the Library never get the class. | The button disappears during a Home scroll and comes back when you stop. Marketplace's install/remove buttons share the class but aren't affected. |
| Rotating cover art | Off | Pauses animations on `.cover-art` and the now-playing cover pseudo-elements, keeping the circular crop. Names the snippet or theme that declares the animation when it can. A common source is Marketplace's [Rotating Cover Art](https://github.com/spicetify/marketplace/blob/main/resources/snippets.json) snippet. | Leave it off if you rotate the cover on purpose. |
| Offscreen animations | Off | Uses an `IntersectionObserver` to pause endless CSS animations while offscreen. Measured +6.4 fps median on Home (six paired runs) with six ivLyrics blobs animating 1,700 px below the viewport. | Offscreen motion stops and restarts on scroll-in. The element list refreshes when you enable it, 1.5 s and 5 s later, on route changes and when the panel opens, so an animation started later in the same view is picked up at the next refresh. |
| Theme tweaks | Off | A 2 px purple border on Marketplace installed cards, a `#7b3bff` active-button colour and a 72 px player bar. Uses `!important` and `:root:root` because Marketplace's route CSS and `colors.css` are injected later at equal specificity. | Purely visual and theme-specific. |
| Runtime CSS patches | On | Mirrors track-peek's two global `:has()` anchors with a class and parks other `:has()` rules that match nothing, restoring each when its target appears. Rules that depend on `:hover`, `:focus`, `:focus-visible`, `:focus-within`, `:active`, `:target` or `:visited` are never parked, because they can't wait for a rescan. Only Spotify's own CSS files (`xpui-snapshot.css`, `dwp-*.css`, route CSS) are rewritten. | Hovering a wide Home card restyled 951 elements with the patch off and 378 with it on. It can't remove Spotify's own card re-render, which is the hitch that remains. If a menu or dialog looks wrong, pause all fixes and report the selector. |
| Slow-frame recorder | Off | Keeps the last 30 long-animation frames (or long tasks as a fallback) with their script files, blocking time and route. | A small in-memory buffer. Nothing is sent anywhere. |
| Route change cost | Off | Times each route change over a 2 s window and reports the blocking time of long frames that start inside it, plus settle time. Shares the slow-frame observer. | It measures jank, not download or first-paint time. Needs `Spicetify.Platform.History.listen`; the panel says if that never attached. |
| Author mode | Off | Records which extension registered a `setInterval`, a `MutationObserver` (target and options) or a hot-event listener, times those callbacks during a fixed Home scroll, and reports PASS/WARN/FAIL. | Only sees extensions loaded after Perf Adviser. While idle, each wrapped callback pays one boolean check. |
| Page zoom | 100% | Shows the current zoom and offers **Reset zoom to 100%** when it isn't 100%. | The only Spotify setting this extension can change, and only when you press the button. |
| Pause all fixes | Off | Removes every injected rule, deactivates the runtime patches, stops the Home scroll class and disconnects the offscreen observer, keeping your individual choices. | None. It only removes what this extension added. |

Choices are saved in `localStorage["perf-adviser:state"]`, and a bisect in progress in `localStorage["perf-adviser:bisect"]` so a reload doesn't lose it.

The one-time prompt that points at the repository's Star button is shared with the other extensions in this repo. Whichever are installed register on load, a single card appears about 3.5 s later and names all of them. Dismissing or starring records each extension in its own key (for this one, `localStorage["perf-adviser:star-prompt-v1"]`), so it doesn't come back.

## Results

The preset is tuned for the common case: a blurred theme (Lucid) on Home. With the pointer resting on a Home card and the Rotating Cover Art snippet installed, the recommended preset went from **27.7 to 72.0 fps** (+44.3, 2.6x). The card-button fix accounts for most of that. These are synthetic-scroll numbers from one machine, so yours will differ.

Full tables, the hover and `:has()` results and the idle overhead are in [MEASUREMENTS.md](MEASUREMENTS.md).

## Compatibility

| Component | Tested |
|---|---|
| Spotify | 1.3.9.2055, 1.3.10.2586 (the panel shows your version under **Selector health**) |
| Spicetify | 2.46.4, 2.46.7 |
| OS | Windows 11 |
| Marketplace | Extensions tab, install and remove |

I haven't tested on Linux or macOS. The install paths above should be right, but I haven't measured anything there.

The fixes depend on a handful of Spotify class names and variables: `--header-filters`, `.main-topBar-background`, `.main-home-filterChipsSection`, `[data-testid="home-page"]`, `.main-card-PlayButtonContainer` and `.cover-art`. If an update renames one, the Environment section will report no active blur or no rotating cover and that fix will quietly do nothing.

The runtime patch only knows two selectors by name (track-peek's `:has()` anchors). Everything else it finds generically in Spotify's own stylesheets, so a class rename doesn't break it. At worst a rule stays parked while its target is missing.

## Limitations

- It can't speed up Spotify's own JavaScript. Tracklist re-renders, network work and the React tree are out of reach. For a big playlist, record a profile and try disabling the heavy third-party extensions it names.
- CSS counts (`:has()`, blur, rule count) are signals, not measured fps. Only the profiler attributes real main-thread time.
- The runtime patches depend on how Chromium invalidates `:has()` (measured on Chromium 151). If a future version removes that cost, the patch becomes unnecessary rather than harmful.
- The tooltip fix is Home-only on purpose. Applied globally it would also hide Marketplace's install/remove buttons.
- Measure needs a visible window. A minimized or covered Spotify delivers no animation frames, so the run aborts after about 1.5 s, keeps your previous result and tells you why.
- Ad blocking is your blocker's job. Perf Adviser only names an ad or video container and says whether it's visible or playing. It never hides, removes or pauses one, because that's a policy call and it wasn't a measurable win here.
- Offscreen animations are collected at set moments, not continuously, so one started between two refreshes keeps running until the next. Watching continuously would need a `MutationObserver`, which I left out on purpose.
- The author check thresholds come from a handful of extensions on one machine. They flag a smell, not a proven frame cost. A broad body observer with zero measured callback time still fails the observer check, because the registration itself is the risk.
- The bisect assumes every listed extension starts enabled, needs a reload per Marketplace toggle, finds one culprit per run, and says **inconclusive** when the cost needs a combination of extensions. It doesn't toggle snippets or themes. Hand-installed extensions have no Marketplace card, so the banner lists them as not found.
- Selector health only knows the selectors this build uses. A rename outside that list won't show up.
- A forced-read site is a caller, not a cause. **Slowest forced layout reads** names the function that touched `scrollWidth` or `clientHeight`, which is what a fix would need to change, but it doesn't claim that function invalidated the layout first. Rows aggregate by read and call site, so one row can hide several places; clear the report and record again to separate them.
- The slow-frame recorder isn't a DevTools trace. For anything deeper use the profiler or DevTools.

## Troubleshooting

| Symptom | What to check |
|---|---|
| No Perf Adviser icon in the top bar | Is `perf-adviser.js` in your `extensions` list? Run `spicetify apply -n` and restart Spotify. Without top-bar buttons, use the **Perf Adviser** menu item. |
| Panel opens but a fix does nothing | Look at the Environment section. If it shows no blur or no rotation, there's nothing to remove on this page or theme. |
| Header is still blurred | Another extension or the theme may re-apply `backdrop-filter` with higher specificity. Use **Copy report** and open an issue. |
| FPS looks low right after opening | Press **Measure**. Home lazy-loads shelves, so let the page settle and keep the pointer off the card grid. |
| Measure does nothing or the panel stays closed | Keep the Spotify window visible. The panel reopens with a message instead of a number. |
| The panel doesn't appear at all | Make sure only one copy is installed. A manual copy plus a Marketplace copy loads two instances. Keep one and restart. |
| The cover is frozen and you want it back | Turn off **Rotating cover art**. |
| The purple card border doesn't show | Turn on **Theme tweaks** and reopen Marketplace → Installed. A theme or snippet that sets that border with `!important` still wins. |
| Bisect names something it can't find | Names come from the Marketplace manifest. Toggle hand-installed extensions where they live. An enable round looks in **Installed**, then in **Extensions**. |
| An offscreen animation still runs | The switch only finds animations that exist at its refresh points. Reopen the panel on that page to refresh. |
| A menu or dialog looks wrong | Press **Pause all fixes** and report it with the **Copy report** text. |
| Not sure what to disable | Open the CSS signals table under **(signals)**, then record a profile on the slow page. Any source that used 250 ms or more shows up in the findings at the top of the **Report** tab. |

To uninstall:

```sh
spicetify config extensions perf-adviser.js- && spicetify apply -n
```

Then delete `perf-adviser.js` from your extensions folder if you like.

## Contributing

Issues and pull requests are welcome. A useful bug report has:

- your Spotify and Spicetify versions
- which of the recommended fixes were on, and whether the cover pause was
- the **Copy report** text from the panel
- which page you were scrolling and where the pointer was

The extension should stay self-contained: one `.js` file, no build step, no remote code, no network requests.

## License

MIT. See the root [LICENSE](../LICENSE).
