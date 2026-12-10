# Adblock Lite

A single-file Spicetify extension that blocks Spotify's ads with less startup work than Adblockify. It hides ad elements with one CSS rule, clears ad slots as Spotify delivers them, and has a settings panel where every feature can be switched off.

> [!WARNING]
> **Spotify's terms.** Parts of this extension change how Spotify's client sees your plan (a local product-state override, a playtime write and feature-flag overrides). That is against Spotify's terms of service and could affect your account. Each part has its own switch in the panel. Use it at your own risk.

## Features

- **CSS hiding.** One injected rule built from stable `data-testid`, id and Spotify class selectors. It is live before the Home feed renders. No `:has()` rules and no hashed class names, so a Spotify build update weakens one selector at most. Skip, like and dislike ad controls are never hidden.
- **Ad manager disable.** Calls Spotify's own `disable()` hook on its ad managers once at startup.
- **Slot clearing and watching.** Reads the slot list from `sp://ads/v1/slots` (static fallback), clears every slot once, then subscribes to each slot so an ad that arrives between tracks is cleared when it is delivered. The handler only clears; it never re-runs the full setup.
- **Premium product-state override.** Writes local overrides once at startup and again after a product-state change. A busy flag ignores the echo of its own write.
- **Playtime write.** Posts a large negative playtime once per launch.
- **Feature-flag overrides.** Writes only the values that differ, once.
- **Ad service clients and slot-settings rewrite.** On idle, 5 s after startup, scans module source text and runs only the modules that mention `spotify.ads.esperanto`, instead of executing every module. Uses the clients it finds for `clearAllAds` and a per-slot settings rewrite.
- **Lazy settings panel.** Profile menu -> **Adblock Lite**. The panel is built only when opened, so it costs nothing at startup. It shows the **installed version**, one switch per feature (all on by default), a **Pause all** switch, a status block and a **Copy report** button.
- **Adblockify check.** The panel warns when it detects Adblockify's style element so you can remove one of the two.
- **No network, no file edits.** It makes no network requests and writes no files. Its only stored data is its settings in `localStorage`.
- **What it changes.** One `<style>` element, Spotify's local product-state overrides, one playtime value, four feature flags, per-slot ad settings (endpoint, intervals, enabled) and `localStorage["adblock-lite:state"]`.

## Install

### Spicetify Marketplace (recommended)

1. Open **Marketplace -> Extensions**.
2. Search for **Adblock Lite** and install it.
3. Remove **Adblockify** if you have it installed (see [Adblockify conflict](#adblockify-conflict)).
4. Restart Spotify when prompted.

### Manually

1. Download [`adblock-lite.js`](https://github.com/10k-Reaper/spicetify-extensions/releases/latest/download/adblock-lite.js) from the [latest release](https://github.com/10k-Reaper/spicetify-extensions/releases/latest), or grab the file from this repository.
2. Copy it into your Spicetify extensions folder:
   - Windows: `%APPDATA%\spicetify\Extensions\`
   - Linux/macOS: `~/.config/spicetify/Extensions/`
3. Add it to the extensions list and apply:

   ```
   spicetify config extensions adblock-lite.js
   spicetify apply
   ```

4. Restart Spotify.

> Marketplace only lists extensions **it** installed. A manual install runs normally but does not appear under **Installed**, and Marketplace will not offer to remove or update it.

## Adblockify conflict

Adblock Lite replaces Adblockify. Running both is redundant: each disables the same managers, subscribes to the same slots and writes the same product state. Remove one of them in **Marketplace -> Installed**, then restart Spotify. The settings panel shows a warning when it can see Adblockify's `<style class="adblockify">` element. The check is a heuristic, so no warning does not prove Adblockify is absent.

## Usage

1. Open the profile menu (your avatar, top right) and choose **Adblock Lite**.
2. The header shows the installed version. Check it against the latest release if something looks stale.
3. Use the switches. Each one has a one-sentence explanation, a risk note and an expandable **What this changes technically** note. The tag next to each name says whether it **applies now** or **applies after reload**.
4. When a change needs a reload, a notice appears. Press **Reload Spotify**.
5. To compare against unmodified Spotify, turn on **Pause all**. It removes the CSS rule and stops watching slots immediately. Product-state, playtime and flag writes already made stay until Spotify reloads. Your choices are kept; turning it off resumes them.
6. **Copy report** copies the version, settings, counters and detected ad managers for a bug report.
7. **Reset to defaults** turns every switch back on.

The panel can also be opened from the console with `__adblockLite.openSettings()`.

## Settings

| Setting | Default | Applies | What it does | Risk |
| --- | --- | --- | --- | --- |
| Hide ad elements (CSS) | On | Now | Injects one `<style>` element that hides ad cards, billboards, sponsored units and upgrade buttons, and fixes the Home header height. | A Spotify rename can stop one selector matching; the rest keep working. |
| Disable ad managers | On | After reload | Calls `disable()` once on the audio, billboard, leaderboard, sponsored playlist, in-stream, VTO and embedded ad managers. | Low. A renamed manager is skipped. |
| Clear and watch ad slots | On | Now | Clears every slot and subscribes to each one with a 250 ms cooldown. | Low. This is the main fix for audio ads between tracks. |
| Premium product-state spoof | On | After reload | Writes `ads`, `catalogue`, `product` and `type` overrides once at startup and after a product-state change. | Changes how the client sees your plan. Against Spotify's terms. |
| Negative playtime write | On | After reload | Posts `-1e11` seconds to the ads testing playtime endpoint once per launch. | Writes to a testing endpoint. Against Spotify's terms. |
| Feature-flag overrides | On | After reload | Overrides `enableEsperantoMigration`, `enableInAppMessaging`, `hideUpgradeCTA` and `enablePremiumUserForMiniPlayer`, writing only values that differ. | Flag names can change between Spotify versions; a missing flag is skipped. |
| Ad service clients and slot-settings rewrite | On | After reload | Finds the Esperanto ad clients by scanning module source text, then sets each slot's endpoint to localhost, both intervals to 0 and the slot to disabled, and calls `clearAllAds`. | The most build-sensitive part. If the clients are not found it does nothing. |
| Pause all | Off | Now | Removes the CSS rule and stops slot watching while keeping your choices. | None. Earlier writes stay until reload. |

Choices are stored in `localStorage["adblock-lite:state"]`.

## Compatibility

Tested on 2026-12-09.

| Component | Tested |
| --- | --- |
| Spotify | 1.3.9.2055 |
| Spicetify | 2.46.7 |
| OS | Windows 11 (build 26300) |
| Marketplace | 1.0.12 |

Only list versions you actually ran. The panel shows the Spotify and Spicetify versions under **Status**, so a bug report always carries them.

The CSS rule targets `data-testid` attributes, ids and a few Spotify class names. The ad-manager and slot code depends on `Spicetify.Platform.AdManagers` keeping its current shape. Spotify updates can change either; the matching part then does nothing rather than breaking the rest.

## Known limitations

- **It cannot guarantee an ad-free session.** Spotify changes its ad code often. A build update can leave a selector, manager or slot unhandled until the extension is updated.
- **Some switches only apply after a reload.** The tag beside each switch says which.
- **Pause all does not undo earlier writes.** Product-state, playtime and flag changes made at startup stay until Spotify reloads.
- **The Esperanto lookup depends on Spotify's module layout.** If the clients are not found, the panel shows `no` next to them and only `clearAllAds` and the settings rewrite are skipped.
- **The Adblockify warning is a heuristic.** It looks for Adblockify's style element.
- **Untested on Linux and macOS** unless you add measured results to the table above.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| No **Adblock Lite** item in the profile menu | Is `adblock-lite.js` listed in `extensions`? Run `spicetify apply` and restart Spotify. |
| Ads still appear | Open the panel. Check that **Pause all** is off and that **Ad managers found** and **Slots watched** are above 0. Press **Copy report** and include it in an issue. |
| A banner or card still shows | A Spotify rename may have changed its selector. Report the element's `data-testid` or class. |
| Something looks broken after an update | Turn on **Pause all**, reload Spotify, and report it with the **Copy report** text. |
| The panel warns about Adblockify | Remove one of the two in Marketplace -> Installed, then restart Spotify. |
| The Home page header looks the wrong height | Turn off **Hide ad elements (CSS)** to compare, then report your theme name. |
| Two copies are running | Keep one. A manual copy plus a Marketplace copy load two instances. |

Uninstall in one line:

```
spicetify config extensions adblock-lite.js- && spicetify apply -n
```

Then delete `adblock-lite.js` from your Spicetify extensions folder if you wish.

## Contributing

Issues and pull requests are welcome. A useful bug report includes:

- Spotify and Spicetify versions;
- the **Copy report** text from the panel;
- which switches were on;
- what you were doing when the ad appeared (track change, Home page, podcast, and so on).

The extension must stay self-contained: one `.js` file, no build step, no remote code, no network requests.

## License

Adblock Lite is MIT-licensed. See the root [LICENSE](../LICENSE).
