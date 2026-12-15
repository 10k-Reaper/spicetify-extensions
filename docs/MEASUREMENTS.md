# Measurements

Everything here was measured on one machine with the extension loaded in my normal Spicetify setup. Figures are medians of paired or interleaved runs, not promises: your hardware, theme and snippets will change them. The panel measures your own client.

Unless a section says otherwise: Windows 11, Spotify 1.3.8.620 (Chromium 151), Spicetify 2.46.4, Lucid theme, 1922 x 1080 viewport, an 8 s synthetic scroll of Home with the pointer parked on a card play button (tooltip mounted), three interleaved rounds in one session.

## Scroll performance

| Active fixes | Median FPS | p95 frame | Slow frames (>33 ms) | Tooltip style writes / 8 s | Long tasks / 8 s |
|---|---|---|---|---|---|
| None | 27.7 | 138.9 ms | 23.9 % | 1,331 | 47 |
| Header blur only | 29.2 | 138.9 ms | 21.8 % | 1,252 | 45 |
| Card button only | 66.2 | 20.9 ms | 3.4 % | 386 | 12 |
| Rotating cover only | 33.5 | 131.9 ms | 18.3 % | 1,345 | 45 |
| Header + card | 72.0 | 20.9 ms | 3.3 % | 387 | 13 |
| Header + card + cover pause (opt-in) | 104.8 | 14.0 ms | 2.1 % | 388 | 12 |

In this scenario (pointer resting on a Home card, a rotating-cover snippet installed) the recommended preset's header + card row is +44.3 fps, or 2.6x, over no fixes.

Reading the table:

- The card-button fix is the biggest single win. It cuts tooltip style writes from about 1,331 to 386 per 8 s and long tasks from 47 to 12.
- The cover pause gains most **after** the card fix (+32.8 fps on top of header + card), because the tooltip churn otherwise masks it. On its own it was only +5.8 fps.
- The header fix is small alone (+1.5 fps, within noise) but adds +5.8 fps on top of the card fix. It stays in the preset because it's low risk and it removes the visible ghosting of content scrolling through the header.
- In this test the rotation came from the Rotating Cover Art snippet, not from Spotify. Disabling that snippet removes the same cost without any override, so the toggle is a fallback.

A separate paired test with the card fix already on measured +37.1 fps (median) when the rotating cover was paused.

## Offscreen animations (opt-in)

Infinite CSS animations keep costing style and layout work even when their element is nowhere near the viewport, and keyframes that move `top`, `left` or `width` can't be composited at all. The ivLyrics app mounts a lyrics section with six background blobs. On Home it sits at y = 1687-2081 in a 900 px viewport, so none of it is visible, yet all six animations were `running` and animating `top`, `left` and `transform` on a 388 x 388 element that also has `backdrop-filter: blur(20px) saturate(1.8)`.

Protocol: Home open, pointer parked in the top-left corner, the existing 5 s Home benchmark, alternating the fix on and off. I threw away one full pair after the reload as warm-up (57.3 vs 91.7 fps; the first benchmark after a reload is always slower), then counted six pairs:

| Pair | Fix on | Fix off | Delta |
|---|---|---|---|
| 1 | 122.0 | 115.7 | +6.3 |
| 2 | 119.7 | 107.2 | +12.5 |
| 3 | 119.3 | 110.2 | +9.1 |
| 4 | 114.8 | 115.0 | -0.2 |
| 5 | 114.9 | 110.2 | +4.7 |
| 6 | 114.9 | 108.5 | +6.4 |
| **Median** | **117.1** | **110.2** | **+6.4** |

p95 frame time was 14.0 ms with the fix and 14.1 ms without, and five of six pairs were positive. An earlier exploratory probe that paused the same six blobs with a raw injected rule measured 108.7 → 119.1 fps (+10.4, three pairs). The implemented toggle gives the smaller +6.4, which is the figure quoted in the panel and docs.

How it works: an `IntersectionObserver` with an 80 px margin adds one class to every element that currently runs an infinite CSS animation, and the class sets `animation-play-state: paused`. Elements resume when they enter the viewport. The list is collected when you turn the switch on, 1.5 s and 5 s later, after each route change (one `History.listen` subscription) and when the panel opens. There's no `MutationObserver` and no polling, so an animation created later in the same view is only noticed at one of those moments. With the switch off there's no observer, timer or style element. Targets are capped at 500, and every class is removed on disable or on **Pause all fixes**.

## Theme tweaks: why the purple border used to lose

The optional cosmetic bundle is injected by `applyInjectedFixes()` into `<style id="perf-adviser-fixes">`, which runs early. Marketplace injects `spicetify-routes-marketplace.css` after it, declaring this at the same specificity:

```css
.marketplace-card--installed { flex: 0 1 0%; border: 1px solid var(--spice-button); }
```

The later stylesheet won, so the computed card border stayed `1px solid rgb(29, 185, 84)`. The root variable had the same problem: `colors.css` loads later and redeclares `:root { --spice-button-active: #1ed760 }`, so the computed value stayed `#1ed760`.

The fix is in the injected block: `border: 2px solid #814fff !important` and `:root:root { --spice-button-active: #7b3bff }`. On the live client:

| Check | Before | After |
|---|---|---|
| Installed card border | `1px solid rgb(29, 185, 84)` | `2px solid rgb(129, 79, 255)` |
| `--spice-button-active` | `#1ed760` | `#7b3bff` |
| Player bar height | 72 px | 72 px |

`tests/theme-tweaks.mjs` reproduces the ordering. With the toggle on it appends a Marketplace-style rule and a `colors.css`-style rule later in the document and asserts that the purple border, the `#7b3bff` variable and the 72 px bar still win. With the toggle off, the later stylesheet's values come back.

## Bisect: opening Marketplace at the right tab

A round only helps if you can find the cards it names. The candidate list now comes from Marketplace's installed-extension list when it's available (card titles such as `Volume Percentage` or `adblockify`) and falls back to the stems in `Spicetify.Config.extensions` when it isn't. Names are matched ignoring case and punctuation, so either form finds the card.

**Open Marketplace → Installed** hides the panel, pushes `/marketplace`, clicks the Installed tab if it isn't active, and marks the cards for the round with a 3 px outline and a badge (`Remove for this round`, or `Turn back ON for this round` for an enable round). A fixed banner repeats the instruction, names anything it couldn't find, and has a **Dismiss** button.

Marketplace removes a disabled extension from Installed and puts its card on the Extensions tab with an Install button. So an enable round checks Installed first, then switches to Extensions for anything it didn't find, marks those cards with `Install again for this round`, and says so in the banner, the panel instruction and the panel button (**Open Marketplace → Extensions**). This was the bug behind the outlines doing nothing on a re-install step.

Marketplace can also collapse its whole tab bar into a single **More** dropdown when its width measurement comes back as zero at mount. The round handles that too: it opens the dropdown and picks Installed or Extensions from it, so a slow or crowded top bar no longer ends in a `no-tabbar` result.

The extension never clicks Remove or Install and never writes Marketplace storage. Marks, badges and the banner are removed on dismiss, when the round is measured, when the bisect is reset, and on the next route change away from `/marketplace`.

Live check (Spotify 1.3.8.620, 21 installed cards): the push landed on `/marketplace` with Installed active, the two requested cards were outlined and badged, a third name was reported as not found, Dismiss cleared everything, and a synthetic route change to `/` cleared a fresh set. The panel also showed the new button for a pending disable round. `tests/bisect-open.mjs` covers the route push, the tab click, matching, the missing-name report, banner wording, the disable path, the enable path through the Extensions tab with the Install badge, dismiss and route cleanup.

## Hover cost and idle `:has()` rules

Hover numbers are easy to misattribute. If the pointer enters a control from another region (the player bar, a different shelf), Chromium first clears that region's hover state and restyles the page, so the result describes the region change rather than the control. In this protocol the pointer is parked at a nearby non-interactive point outside the target, left to settle, then moved in. Each row is the median of three rounds in one session, runtime patch on vs off, with the **Made for you** shelf in view.

| Target | Runtime patch on | Runtime patch off |
|---|---|---|
| **Made for you** card title | 378 elements, ~80 ms | 951 elements, ~195 ms |
| Player bar play/pause | 381 elements, ~80 ms | 938 elements, ~162 ms |
| Top-bar icon | 7 elements, ~49 ms | 7 elements, ~68 ms |
| Home filter chip | 4 elements, ~63 ms | 4 elements, ~64 ms |
| Shelf heading | 3 elements, ~60 ms | 3 elements, ~61 ms |
| "Show all" | 3 elements, ~49 ms | 3 elements, ~65 ms |

"Elements" is the largest style recalculation in the hover trace, and it's the stable column. The millisecond figure is all style time in the same window and moves with Spotify's cover animations, so only compare it within a row. The whole table is one page in one session, so a quieter or busier Home shifts the counts a little.

What this tells me:

- A top-bar icon, a filter chip, a shelf heading and **Show all** were never the problem. Their hovers restyle 3-7 elements.
- The expensive hovers are the wide card box and the player bar. Parking idle `:has()` rules cuts their restyle scope by about 2.5x (951 → 378 and 938 → 381). It does **not** remove the hitch: entering a card still runs one main-thread task over 40 ms (~50 ms in the profile) and a ~40 ms layout pass, patch on or off. The extension's own script time in these traces is 0.2-2 ms.
- The trigger is the card box, not the title text. Entering the title and entering a blank part of the same card give the same ~377-element restyle and the same task, so moving the hover effect to a narrower target wouldn't help.

A more realistic sweep across three card titles and the shelf heading (two rounds per sweep, ~206 frames) still shows the leftover cost:

| Runtime patch | p95 frame | Worst frame | Frames >33 ms | Frames >50 ms |
|---|---|---|---|---|
| On | 27.7-34.7 ms | 76-90 ms | 6-13 | 6 |
| Off | 55.5 ms | 118 ms | 17-20 | 8-10 |

The patch roughly halves the slow frames, but it can't make a card enter smoothly, because what's left is Spotify's own card-hover re-render. I measured and rejected nine CSS-only alternatives: rewriting `:hover > *` (five variants), parking all 141 hover-combinator rules, containment on the shelf/grid/card/tippy roots, `content-visibility` on cards, blocking the cover videos, and pausing the rotating-cover animation. None changed the frames or the task.

With the patch on, 160-162 idle `:has()` rules are parked and 11-12 stay live because they currently match, including the empty-search-field rule. The engine's scans settle at 11-12 in the first ~10 s and then stay flat. The track-peek mirror rewrites its two global anchors to classes. I verified that by selector inspection rather than end to end, because track-peek itself was failing in that session.

### Interaction-state rules must never be parked

A rule that only applies while the pointer is over something can't be parked: it has to be live before the hover happens, and a rescan can't react in time. Live testing the Library sidebar showed exactly that. Spotify reveals "Collapse Your Library" with:

```css
.YourLibraryX:hover .L88ActoNrC2uznn2sjPF .nHeUNlsOGyG1JTdaaX2K,
.YourLibraryX:has(:focus-visible) .L88ActoNrC2uznn2sjPF .nHeUNlsOGyG1JTdaaX2K {
  opacity: 1;
}
```

The selector contains `:has()`, so an earlier build could park it as idle. After that the icon stayed at `opacity: 0` and the header's "Go back" control replayed its slide animation on every scan. The exclusion list is now `:hover`, `:focus`, `:focus-visible`, `:focus-within`, `:active`, `:target` and `:visited`, matched anywhere in the selector. `tests/park-hover.mjs` checks that a hover rule and a focus-visible rule stay live while an idle `:has()` rule in the same sheet is parked (parked: 1, active: true). Live, hovering the Library header ends with the icon at `opacity 1` and `transform: none`, and "Go back" keeps `x = 76` before, during and after the hover.

**Retraction.** Earlier versions of this page reported 118-160 ms of style recalc for one top-bar hover (83-93 ms with the patch), a 1,050-1,100-element restyle, and a 4 s top-bar sweep of 563-649 ms. Those figures came from starting the pointer on the player bar, so they measured the region change and not the icon. I've withdrawn them. The earlier claim that the card hover's worst frame went from ~49 ms to 7 ms with the patch is withdrawn too: with the corrected protocol the card hitch is still there with the patch on.

## Idle overhead

Extension loaded with every fix off (kill switch on) versus a reload with the extension file blocked at the network layer. 45 s idle windows, three alternating pairs:

| State | Script time / 45 s | Task time / 45 s | Style time / 45 s | Heap |
|---|---|---|---|---|
| Extension loaded, fixes off | 0.117 s | 40.7 s | 16.4 s | 124.5 MB |
| Stock (extension blocked) | 0.015 s | 41.4 s | 18.7 s | 124.9-200.7 MB |

Task time is high in both rows because of how Chromium's CDP `Performance` counters work: `TaskDuration` counts every main-thread task the renderer ran in the window, and Spotify's own playback UI, animations and timers keep the main thread busy. Around 40 s of work in a 45 s window is normal with or without the extension. The extension's own share is `ScriptDuration`: about 0.1 s per 45 s (~2.5 ms/s). The ~0.7 s gap between the two task-time cells is within reload-to-reload noise.

With the kill switch on, it registers no repeating timers, observers or animation frames, only three passive scroll/wheel/touchmove listeners. The profiler wrappers exist only during a recording. The CSS and animation inventory is read when you open the panel or start a measurement, never on a timer.

With **Runtime CSS patches** on, it adds two `MutationObserver`s (body and head), `focusin`/`popstate`/history listeners, and a short burst of scans while the page loads and stylesheets arrive. The scans settle: in one measured session the engine ran 11-12 scans in the first ~10 seconds and none afterwards, and parked rules are only rechecked when a mutation or navigation could affect them.

With **Offscreen animations** on, it adds one `IntersectionObserver` and three one-shot collection timers when you enable it (immediately, 1.5 s, 5 s), plus one collection per route change. The observer callback only runs when an element crosses the viewport edge. With the switch off there's no observer, timer or style element. I didn't include this in the idle A/B windows above, which ran with every fix off.

## Diagnostics

These are opt-in debugging aids, not performance fixes. Each has a test driver in `tests/`, run with plain Node (Puppeteer and a local Chrome). The live numbers below were taken on the same machine on 2026-11-14, Spotify 1.3.8.620.

### Slow-frame recorder and route change cost

Both share one `PerformanceObserver` (`long-animation-frame` where available, `longtask` otherwise) and keep a 30-entry ring buffer. With both off the observer is disconnected, and there's no timer or polling.

Navigation cost is defined as:

```
cost = settle + blocking
settle   = route change -> end of the last long frame that started inside the 2 s window
blocking = sum of blockingDuration of those frames
```

It deliberately leaves out download and first-paint time. A route change with no long frames records a cost of 0, which is a result and not a missing sample.

| Check | Observed |
|---|---|
| Recorder support | `long-animation-frame` on this Chromium |
| Buffer | 30 entries; older ones dropped |
| Navigation listener | attached after the retry fix (live `lag.nav.subscribed === true`) |
| Live route push `/` → `/search` → `/` | `/search` cost **347.5 ms**, 3 frames, **39.3 ms** blocking |
| Scripted test `/playlist/*` | cost **370.4 ms** |
| Scripted test `/search` | cost **0** |

I changed the live route with `Spicetify.Platform.History.push`. That's a synthetic route change, but it goes through the same listener a real navigation uses. An earlier live run recorded nothing because the listener was subscribed before `Spicetify.Platform.History.listen` existed. A short retry at load fixes that, and the panel warns if it never attaches.

### Selector health

Fifteen selectors and variables this extension depends on, checked when the panel opens. Statuses: **OK** (matched on its expected route), **N/A here** (wrong route, or the owning extension isn't installed), **NOT SEEN** (expected here but not matched) and **STALE** (matched on an earlier Spotify version, not this one).

A row can list more than one selector. The sticky-header row accepts `.Root__globalNav` and the older `.main-topBar-background` and shows whichever matched. Spotify 1.3.8.620 mounts `.Root__globalNav` and no longer mounts `.main-topBar-background`, so that row used to sit at NOT SEEN even though the surface was there.

The Spotify version comes from `Spicetify.Platform.version`, with the user agent as a fallback, and the last healthy version is kept in `localStorage["perf-adviser:selector-health"]`. The test covers all four statuses, both top-bar names and version persistence.

### Author check: calibration and thresholds

Author mode installs at load and records registrations only; no callbacks are wrapped until a check runs. Live load on this client: **780 registrations, 64.5 ms of one-off wrapper time**. Inventory per source was readable for every extension that loaded after Perf Adviser, including 34 five-minute intervals from `dwp-now-playing-bar.js`.

Six Home checks (6 s synthetic scroll + 3 s idle, 9.1 s recorded):

| Source | Callback ms/s | Interval/s | Observer check | Overall |
|---|---|---|---|---|
| `where-now-playing.js` | **50.57** (611 calls, 462.5 ms) | 0 | PASS (1 scoped observer) | FAIL (callback) |
| `dwp-now-playing-bar.js` | 0 | 0 (34 x 300,000 ms) | PASS (0 observers) | PASS |
| `syncify.bundle.js` | 0 | 0 | PASS (6 scoped observers) | PASS |
| `quickQueue.js` | 0 | 0 | FAIL (document subtree, `attributes[aria-rowindex]`) | FAIL (observer) |
| `upcomingSong.js` | 0 | 0 | FAIL (body subtree, childList) | FAIL (observer) |
| `playlist-icons.js` | 0 | 0 | FAIL (20 body subtree childList) | FAIL (observer) |

I picked the thresholds from those samples rather than from a target frame budget:

| Rule | Pass | Warn | Fail | Why |
|---|---|---|---|---|
| Callback time | < 8 ms/s | 8-25 ms/s | > 25 ms/s | The only non-zero live source measured 50.6 ms/s (~5 % of wall time during the synthetic scroll); every other source measured 0. 8 and 25 bracket that gap with room for noise, and 8 ms/s is still under 1 % of one core. |
| Interval rate | <= 2/s | <= 10/s | > 10/s | A 20 ms fixture interval measures ~50/s and real 5-minute intervals measure 0. 2/s allows a 500 ms poll; 10/s flags a 100 ms poll. |
| Forced read | - | - | any read > 2 ms | Provisional. The live sources produced none and the fixture proves the detector fires. Recalibrate if real clients show sub-2 ms forced reads that matter. |
| Broad observer | - | attribute observer without filter | any subtree observer on `document`/`body`/`documentElement` | A registration smell rather than proof of cost: `playlist-icons.js` failed this with 0 ms measured. |

These are heuristics from one machine and one theme. They're quoted in the panel and the docs, and they aren't any kind of Spicetify or Marketplace certification. The test fixture (a 20 ms interval that burns 4 ms, plus a broad body observer) measures 200 ms/s and 451 interval calls and fails every check, as intended.

### Guided bisect

The bisect doesn't measure anything new. It drives the existing Home benchmark (3 x 5 s) and halves the extension list. Two identical runs at the start measure reload-to-reload noise:

```
noise = max(2 fps, |run1 - run2|, 1.4826 * max(MAD1, MAD2))
```

A change inside that band is repeated once, then attributed to the half that wasn't toggled; it's never reported as the culprit. A change outside it narrows the candidates to the toggled half. A single extension is only named after toggling it alone moved the metric. A run assumes every listed extension starts enabled, excludes snippets and themes, and needs a reload per Marketplace toggle.

The algorithm test uses supplied FPS values (no reloads). A four-extension run with one real culprit finds `b` in three rounds, and a pair that only hurts together ends **inconclusive** instead of naming `x` or `y`. I haven't run the full live workflow (multiple toggles and reloads).

### Panel scroll and in-place tabs

A refresh, a tab switch or a measurement used to reset the panel to the top. The regression test scrolls Report to 500 px, parks Advanced at its own offset, switches to Bisect (which starts at 0), switches back (500 px restored), checks the Advanced offset, then presses **Measure** and checks Report is still at 500 px.

There were two causes. After `PopupModal.hide()` the old root is detached and reports `scrollTop 0`, and the new content is laid out a frame after `display()`, so assigning `scrollTop` immediately was clamped to 0. The offset is now saved before hiding, ignored for a detached root, and restored immediately and again after layout.

The tab switch itself no longer calls the popup at all. It swaps the content of the mounted `.perf-adviser-root`, so the modal node and its scroll offset stay put. The swap is deferred by one task, because replacing the clicked tab button synchronously makes Spotify treat the detached target as an outside click and close the modal. Live counts before and after Report → Advanced → Bisect → Report: `PopupModal.display` 1 → 1, `PopupModal.hide` 0 → 0, same root, same modal node.

### Measure is an explicit action

Opening the panel runs the scan only. The score card shows `--`, the text "Press Measure to run a 5-second scroll test" and a primary **Measure** button. A live check confirmed one `display()` call and no `hide()` on open. Pressing Measure hides the modal for the run and does one 5 s measurement. Live, the panel reopened after 8 s with a reading, with `display()` going 1 → 2 and `hide()` 0 → 1.

A hidden window stops animation frames, so the FPS loop would never settle and the panel would stay closed. A 1.5 s stall watchdog now ends a run that has no frames, keeps the previous result, reopens the panel and says the window was hidden. `tests/measure-hidden.mjs` replaces `requestAnimationFrame` with a no-op and measures the abort at 2.2 s (limit 15 s), with the panel reopened and the explanation shown.

### Scroll class is scoped to Home

The play-button class used to go on `<html>` from one document-level scroll listener, so scrolling lyrics in Now Playing hid the Home card play button. It now goes on `[data-testid="home-page"]`, and only when the event target is Home, inside Home, or an ancestor of Home.

Live: scrolling a 748 px Now Playing lyrics area left `homeClass: false`, `htmlClass: false` and the play button at `display: block`. Scrolling Home added the class and hid the button for the duration of the scroll (class removed 733 ms after the last event on this busy machine, with no re-add loop). Scrolling the Library added no class anywhere. `tests/scroll-scope.mjs` covers all four states plus pause and resume.

### Idle overhead of the diagnostics

Same build, animations paused, three 10 s `Performance.getMetrics()` windows each, Home open, after a reload:

| State | Script time / 10 s | Task time / 10 s |
|---|---|---|
| All new features off | 0.004-0.008 s | 0.02-0.37 s |
| Slow-frame recorder + navigation timing on | 0.004-0.007 s | 0.12-0.22 s |

The script difference is below the counter's resolution, and task time moves by more than that between windows with no setting changed. With Author mode off nothing is installed. With it on, it pays 64.5 ms once at load and one boolean check per wrapped callback while idle, and nothing is timed until an author check runs.

### Test drivers

| Test | What it checks | Key measured value |
|---|---|---|
| `peek-loop.mjs` | the observer no longer retriggers itself | original fixture: 5,000 callbacks (capped, fail); fixed: 2 callbacks in 300 ms, 4 after removal; CSSOM rewrite 0 records vs 1 control |
| `lag-recorder.mjs` | ring buffer, LoAF entries, clear, report lines | 30-entry cap, entries carry script files |
| `nav-timing.mjs` | 2 s window, normalisation, cost formula | `/playlist/*` 370.4 ms; `/search` 0 |
| `selector-health.mjs` | all four statuses, both top-bar names, version persistence | OK / N/A here / NOT SEEN / STALE |
| `author-check.mjs` | inventory, PASS/WARN/FAIL, startup handlers, wrapper survival | fixture 200.04 ms/s, 451 calls / 1,804.6 ms, observer + interval FAIL |
| `bisect.mjs` | halving, noise rule, combination-only case | finds `b`; pair ends inconclusive |
| `panel-scroll.mjs` | scroll survives tab switches and measurement; tabs don't redisplay | 500 px Report and Advanced offsets preserved; display 1 → 2 only on Measure |
| `scroll-scope.mjs` | Home-only scroll class, no lyrics/library leakage, pause clears it | lyrics: no class, button visible; Home: class + hidden, removed at rest |
| `park-hover.mjs` | hover/focus rules stay live while an idle `:has()` rule is parked | parked 1, active true, both state rules intact |
| `measure-hidden.mjs` | Measure can't hang with no animation frames | abort 2.2 s, panel reopened, previous result kept |
| `theme-tweaks.mjs` | cosmetic tweaks beat later, equal-specificity Marketplace/theme CSS | border `2px solid rgb(129, 79, 255)`, variable `#7b3bff`, bar 72 px |
| `bisect-open.mjs` | a round opens the right Marketplace tab, marks only its cards, cleans up | disable: 3 of 4 cards marked, 1 missing; enable: 1 card found on Extensions with the Install badge; also works through the collapsed **More** dropdown; marks cleared on dismiss and route change |
| `offscreen-anims.mjs` | only endless animations outside the viewport are paused and resumed | 1 paused / 1 running, late mount caught, 0 styles left when off |

## Caveats

- These are `requestAnimationFrame` intervals during a synthetic `scrollTop` sweep, not a real wheel scroll, and the display refreshes above 100 Hz, so absolute FPS can exceed 60. Compare rows, not the raw number.
- Home content is lazy-loaded and differs between sessions, which is why I interleaved every condition on one page instead of reloading between them. Reload-based comparisons on this machine swung by more than 3x on identical CSS.
- One machine, one theme setup. Your numbers will differ, and the panel measures yours.
- The live checks ran with exactly one Perf Adviser script loaded. If a Marketplace install and a hand-installed copy are both present, both script tags run and the first to set `window.__perfAdviser` wins, so the panel won't match the file you edited. Uninstall one before comparing builds.
- Measure needs a visible window. A minimized or fully covered Spotify delivers no animation frames. The 1.5 s watchdog turns that into a message instead of a hang, but it can't produce a number.
- The diagnostics numbers are single-session samples (three metrics windows, or six author checks), not interleaved medians. The author thresholds and the 2 ms forced-read threshold are provisional, and the bisect was tested algorithmically rather than through a full live toggle-and-reload run. The live navigation sample used `Spicetify.Platform.History.push`, a synthetic route change, because clicking Spotify's own nav buttons through CDP didn't change the route in that session.
