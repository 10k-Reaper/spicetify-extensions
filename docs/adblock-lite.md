# Adblock Lite

A Spicetify extension that blocks Spotify's ads with less startup work than Adblockify. It hides ad elements with one CSS rule, clears ad slots as Spotify delivers them, and has a settings panel where every feature can be switched off.

> [!WARNING]
> Parts of this extension change how Spotify's client sees your plan: a local product-state override, a playtime write and feature-flag overrides. That's against Spotify's terms of service and could affect your account. Each part has its own switch in the panel. Use it at your own risk.

## What it does

- **Hides ad elements.** One injected CSS rule built from stable `data-testid`, id and Spotify class selectors. It's live before the Home feed renders. There are no `:has()` rules and no hashed class names, so a Spotify update weakens at most one selector. Skip, like and dislike controls on ads are never hidden.
- **Disables the ad managers.** Calls Spotify's own `disable()` hook on each ad manager once at startup.
- **Clears and watches slots.** Reads the slot list from `sp://ads/v1/slots` (with a static fallback), clears every slot once, then subscribes to each so an ad that arrives between tracks is cleared on delivery. The handler only clears; it doesn't re-run setup.
- **Overrides product state.** Writes local overrides once at startup and again after a product-state change. A busy flag ignores the echo of its own write.
- **Writes a negative playtime** once per launch.
- **Overrides feature flags**, writing only the values that differ.
- **Rewrites ad slot settings.** Five seconds after startup, when idle, it scans module source text and runs only the modules that mention `spotify.ads.esperanto` (rather than executing every module), then uses the clients it finds for `clearAllAds` and a per-slot settings rewrite.
- **Builds its panel lazily.** Profile menu → **Adblock Lite**. Nothing is built until you open it. It shows the installed version, a switch per feature (all on by default), **Pause all**, a status block and a **Copy report** button. It also warns if it sees Adblockify's style element.

It makes no network requests and writes no files. The only things it changes are one `<style>` element, Spotify's local product-state overrides, one playtime value, four feature flags, per-slot ad settings (endpoint, intervals, enabled) and `localStorage["adblock-lite:state"]`.

## Install

### Spicetify Marketplace (recommended)

1. Open **Marketplace → Extensions**.
2. Search for **Adblock Lite** and install it.
3. Remove **Adblockify** if you have it (see [below](#adblockify-conflict)).
4. Restart Spotify when prompted.

### Manually

1. Download [`adblock-lite.js`](https://github.com/10k-Reaper/spicetify-extensions/releases/latest/download/adblock-lite.js) from the [latest release](https://github.com/10k-Reaper/spicetify-extensions/releases/latest), or take the file from this repository.
2. Copy it into your Spicetify extensions folder:
   - Windows: `%APPDATA%\spicetify\Extensions\`
   - Linux/macOS: `~/.config/spicetify/Extensions/`
3. Add it to the extensions list and apply:

   ```
   spicetify config extensions adblock-lite.js
   spicetify apply
   ```

4. Restart Spotify.

Marketplace only lists extensions it installed itself. A manual install works the same but won't show up under **Installed**, and Marketplace won't offer to update or remove it.

## Adblockify conflict

Adblock Lite is meant to replace Adblockify, so running both is redundant: they disable the same managers, subscribe to the same slots and write the same product state. Remove one in **Marketplace → Installed** and restart Spotify. The panel warns when it can see Adblockify's `<style class="adblockify">` element. That check is a heuristic, so no warning doesn't prove Adblockify is gone.

## Using it

1. Open the profile menu (your avatar, top right) and choose **Adblock Lite**.
2. The header shows the installed version, which is handy for checking against the latest release.
3. Flip the switches. Each has a one-sentence explanation, a risk note and an expandable **What this changes technically** note. The tag beside each name says whether it **applies now** or **applies after reload**.
4. When a change needs a reload, a notice appears. Press **Reload Spotify**.
5. To compare with unmodified Spotify, turn on **Pause all**. It removes the CSS rule and stops watching slots right away. Product-state, playtime and flag writes that already happened stay until Spotify reloads. Your choices are kept, and turning it off resumes them.
6. **Copy report** copies the version, settings, counters and detected ad managers, which is what a bug report needs.
7. **Reset to defaults** turns every switch back on.

You can also open the panel from the console with `__adblockLite.openSettings()`.

## Settings

| Setting | Default | Applies | What it does | Risk |
| --- | --- | --- | --- | --- |
| Hide ad elements (CSS) | On | Now | Injects one `<style>` element that hides ad cards, billboards, sponsored units and upgrade buttons, and fixes the Home header height. | A Spotify rename can stop one selector matching; the rest keep working. |
| Disable ad managers | On | After reload | Calls `disable()` once on the audio, billboard, leaderboard, sponsored playlist, in-stream, VTO and embedded ad managers. | Low. A renamed manager is skipped. |
| Clear and watch ad slots | On | Now | Clears every slot and subscribes to each with a 250 ms cooldown. | Low. This is the main fix for audio ads between tracks. |
| Premium product-state spoof | On | After reload | Writes `ads`, `catalogue`, `product` and `type` overrides once at startup and after a product-state change. | Changes how the client sees your plan. Against Spotify's terms. |
| Negative playtime write | On | After reload | Posts `-1e11` seconds to the ads testing playtime endpoint once per launch. | Writes to a testing endpoint. Against Spotify's terms. |
| Feature-flag overrides | On | After reload | Overrides `enableEsperantoMigration`, `enableInAppMessaging`, `hideUpgradeCTA` and `enablePremiumUserForMiniPlayer`, writing only values that differ. | Flag names can change between Spotify versions; a missing flag is skipped. |
| Ad service clients and slot-settings rewrite | On | After reload | Finds the Esperanto ad clients by scanning module source text, then sets each slot's endpoint to localhost, both intervals to 0 and the slot to disabled, and calls `clearAllAds`. | The most build-sensitive part. If the clients aren't found it does nothing. |
| Pause all | Off | Now | Removes the CSS rule and stops slot watching, keeping your choices. | None. Earlier writes stay until reload. |

Choices are stored in `localStorage["adblock-lite:state"]`.

## Compatibility

Last tested on 2026-12-09.

| Component | Tested |
| --- | --- |
| Spotify | 1.3.9.2055 |
| Spicetify | 2.46.7 |
| OS | Windows 11 (build 26300) |
| Marketplace | 1.0.12 |

I haven't tried it on Linux or macOS. The panel shows your Spotify and Spicetify versions under **Status**, so bug reports always carry them.

The CSS rule targets `data-testid` attributes, ids and a few Spotify class names. The manager and slot code relies on `Spicetify.Platform.AdManagers` keeping its current shape. A Spotify update can change either; when it does, that part stops doing anything rather than breaking the rest.

## Limitations

- It can't promise an ad-free session. Spotify changes its ad code often, and a build update can leave a selector, manager or slot unhandled until this is updated.
- Some switches only apply after a reload. The tag beside each switch says which.
- **Pause all** doesn't undo earlier writes. Product-state, playtime and flag changes made at startup stay until Spotify reloads.
- The Esperanto lookup depends on Spotify's module layout. If the clients aren't found, the panel shows `no` next to them and only `clearAllAds` and the settings rewrite are skipped.
- The Adblockify warning only looks for Adblockify's style element.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| No **Adblock Lite** item in the profile menu | Is `adblock-lite.js` in your `extensions` list? Run `spicetify apply` and restart Spotify. |
| Ads still appear | Open the panel. Check that **Pause all** is off and that **Ad managers found** and **Slots watched** are above 0, then press **Copy report** and include it in an issue. |
| A banner or card still shows | A Spotify rename may have changed its selector. Report the element's `data-testid` or class. |
| Something looks broken after an update | Turn on **Pause all**, reload Spotify and report it with the **Copy report** text. |
| The panel warns about Adblockify | Remove one of the two in Marketplace → Installed, then restart Spotify. |
| The Home header is the wrong height | Turn off **Hide ad elements (CSS)** to compare, then report your theme name. |
| Two copies are running | Keep one. A manual copy plus a Marketplace copy loads two instances. |

To uninstall:

```
spicetify config extensions adblock-lite.js- && spicetify apply -n
```

Then delete `adblock-lite.js` from your extensions folder if you like.

## Contributing

Issues and pull requests are welcome. A useful bug report has:

- your Spotify and Spicetify versions
- the **Copy report** text from the panel
- which switches were on
- what you were doing when the ad appeared (track change, Home, a podcast, and so on)

The extension should stay self-contained: one `.js` file, no build step, no remote code, no network requests.

## License

MIT. See the root [LICENSE](../LICENSE).
