# Spicetify Extensions

A collection of Spicetify extensions maintained by
[10k-Reaper](https://github.com/10k-Reaper). Each extension keeps its own
install path, documentation, and license.

## Extensions

### [Performance Adviser](docs/perf-adviser.md)

Finds what makes Spotify's Home page stutter and applies reversible CSS fixes.

To use: install it from the Spicetify Marketplace, or follow the install steps
in [docs/perf-adviser.md](docs/perf-adviser.md).

### [Adblock Lite](docs/adblock-lite.md)

A lighter Adblockify alternative: one early CSS rule, live ad-slot clearing,
and optional plan and feature overrides. Every feature has a switch in the
settings panel.

To use: download
[`adblock-lite.js`](https://github.com/10k-Reaper/spicetify-extensions/releases/latest/download/adblock-lite.js)
from the latest release, install it from the Spicetify Marketplace, or follow
the install steps in [docs/adblock-lite.md](docs/adblock-lite.md).

### [Marketplace Favorites](docs/marketplace-favorites.md)

Star Marketplace cards and sort favorites first. Favorites are saved locally,
can be exported and imported as JSON, and can optionally be backed up to private
playlists in your Spotify account.

To use: download
[`marketplace-favorites.js`](https://github.com/10k-Reaper/spicetify-extensions/releases/latest/download/marketplace-favorites.js)
from the latest release, install it from the Spicetify Marketplace, or follow
the install steps in [docs/marketplace-favorites.md](docs/marketplace-favorites.md).

### [Liquid Lyrics Revival](revived/liquid-lyrics-revival/README.md)

Word-by-word synced lyrics, fullscreen lyrics, romanization, and an expandable
sidebar card.

To use: download
[`liquid-lyrics-revival.js`](https://github.com/10k-Reaper/spicetify-extensions/releases/latest/download/liquid-lyrics-revival.js)
from the latest release, install it from the Spicetify Marketplace, or follow the
install steps in [revived/liquid-lyrics-revival/README.md](revived/liquid-lyrics-revival/README.md).

## Revived extensions

- **[Liquid Lyrics Revival](revived/liquid-lyrics-revival/README.md)** is a fork
  of [NMWplays/Liquid-Lyrics](https://github.com/NMWplays/Liquid-Lyrics), kept on
  Spicetify and based on the upstream `spicetify` branch (fork commit
  `d5a453d`). The original project, design, and code are by NMW.

> [!WARNING]
> Do not install Liquid Lyrics Revival alongside NMW's original
> `liquid-lyrics.js`. Both files use the same `window.__liquidLyricsLoaded` guard
> and the same storage keys, so whichever loads first wins and the second one
> does nothing.

## Licensing

This repository has two license scopes:

- Root-level files (`perf-adviser.js`, `adblock-lite.js`,
  `marketplace-favorites.js`, the root `README.md`, `manifest.json`, `docs/`,
  `tests/`, and `scripts/`) are MIT-licensed. See [LICENSE](LICENSE).
- `revived/liquid-lyrics-revival/` is AGPL-3.0. See
  [its LICENSE](revived/liquid-lyrics-revival/LICENSE) and
  [NOTICE.md](revived/liquid-lyrics-revival/NOTICE.md).

Each license applies only to its own scope.
