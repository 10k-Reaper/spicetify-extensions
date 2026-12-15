# Spicetify Extensions

Spicetify extensions maintained by [10k-Reaper](https://github.com/10k-Reaper) (me).
Each one has its own install steps, docs and license.

## Extensions

### [Performance Adviser](docs/perf-adviser.md)

Finds what makes Spotify's Home page stutter and applies toggle-able CSS fixes.

Install it from the Spicetify Marketplace, grab
[`perf-adviser.js`](https://github.com/10k-Reaper/spicetify-extensions/releases/latest/download/perf-adviser.js)
from the latest release, or see [docs/perf-adviser.md](docs/perf-adviser.md).

### [Adblock Lite](docs/adblock-lite.md)

A lighter* alternative to Adblockify: one early CSS rule, live ad-slot clearing,
and optional plan and feature overrides. Every feature has its own switch in
the settings panel.

Install it from the Spicetify Marketplace, grab
[`adblock-lite.js`](https://github.com/10k-Reaper/spicetify-extensions/releases/latest/download/adblock-lite.js)
from the latest release, or see [docs/adblock-lite.md](docs/adblock-lite.md).

### [Marketplace Favorites](docs/marketplace-favorites.md)

Star Marketplace cards and sort favorites first. Favorites are saved locally,
can be exported and imported as JSON, and can optionally be backed up to private
playlists in your Spotify account.

Install it from the Spicetify Marketplace, grab
[`marketplace-favorites.js`](https://github.com/10k-Reaper/spicetify-extensions/releases/latest/download/marketplace-favorites.js)
from the latest release, or see [docs/marketplace-favorites.md](docs/marketplace-favorites.md).

### [Liquid Lyrics Revival](revived/liquid-lyrics-revival/README.md)

Word-by-word synced lyrics, fullscreen lyrics, romanization, and an expandable
sidebar card.

Install it from the Spicetify Marketplace, grab
[`liquid-lyrics-revival.js`](https://github.com/10k-Reaper/spicetify-extensions/releases/latest/download/liquid-lyrics-revival.js)
from the latest release, or see
[revived/liquid-lyrics-revival/README.md](revived/liquid-lyrics-revival/README.md).

## Revived extensions

- [Liquid Lyrics Revival](revived/liquid-lyrics-revival/README.md) is a fork of
  [NMWplays/Liquid-Lyrics](https://github.com/NMWplays/Liquid-Lyrics), kept on
  Spicetify and based on the upstream `spicetify` branch (fork commit
  `d5a453d`). The original project, design and code are by NMW.

> [!WARNING]
> Do not install Liquid Lyrics Revival alongside NMW's original
> `liquid-lyrics.js`. Both files use the same `window.__liquidLyricsLoaded` guard
> and the same storage keys, so whichever loads first wins and the second one
> does nothing.

## Licensing

There are two license scopes here:

- The extension sources in `Extensions/`, preview images in `docs/preview/`,
  and repository files (`README.md`, `manifest.json`, `docs/`, `tests/` and
  `scripts/`) are MIT. See [LICENSE](LICENSE).
- `revived/liquid-lyrics-revival/` is AGPL-3.0. See
  [its LICENSE](revived/liquid-lyrics-revival/LICENSE) and
  [NOTICE.md](revived/liquid-lyrics-revival/NOTICE.md).

Each license covers only its own folder.
