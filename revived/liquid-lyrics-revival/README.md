# Liquid Lyrics Revival

Liquid Lyrics Revival is a modern Spicetify lyrics extension.

It brings a smooth, theme-matching lyrics experience to Spotify with word-by-word synced
lyrics, fullscreen lyrics, romanization support, an optional media player and an expandable
sidebar lyrics card.

It was built alongside **Glowify** and **Liquify** and still fits those two best, but it is no
longer made just for them. Under any other theme it now picks up that theme's look instead.
And if you want something else entirely, the settings menu lets you build your own.

## Fork notice

This is a community-maintained fork of
[NMWplays/Liquid-Lyrics](https://github.com/NMWplays/Liquid-Lyrics), kept on
Spicetify. It is based on the upstream `spicetify` branch, the last
Spicetify-compatible line (tip commit `d5a453d`). The original project, design
and code are by NMW.

Fork location:
`https://github.com/10k-Reaper/spicetify-extensions/tree/main/revived/liquid-lyrics-revival`

### Modifications

In accordance with AGPL-3.0, the changes in this fork are marked here:

- Rebranded the extension as "Liquid Lyrics Revival", with in-app labels and
  project links pointing at the host repository.
- Added an AGPL-3.0 SPDX header and NMW credit to the extension bundle.
- Moved the extension into `revived/liquid-lyrics-revival/` in the host
  repository and renamed `liquid-lyrics.js` to `liquid-lyrics-revival.js`.
- Folded the fork's standalone `scripts/verify-classic-script.mjs` guard into
  the repository-wide `scripts/validate-manifest.mjs` (Node `--check` plus
  `vm.Script`) and removed the duplicate script.
- Replaced the Discord header button with a "Report an issue" button that
  links to the host repository's Issues page.
- Pointed the Star on GitHub button at the host repository.
- Removed the upstream "SpotiKit move notice" modal and its
  `spotikit-move-notice-dismissed` localStorage key; this fork stays on
  Spicetify.
- Clicking Spotify's top-bar Home button now closes the lyrics panel, including
  when Home is the page you are already on.
- Disabling the animated background now also removes it in fullscreen and
  cinema instead of leaving the picture behind.
- Colour backgrounds now keep their colour in fullscreen and cinema instead of
  falling back to black.
- Create / Edit Sync now opens and works inside native fullscreen.
- Added a volume slider and an add-to-playlist picker to the fullscreen and
  cinema control pill.
- Restored the sidebar lyrics card, card replacement and background in the
  Spotify 1.3.9 Now Playing View, which moved to a new panel wrapper.
- The add-to-playlist picker now shows album art and folders, supports adding
  to several playlists at once, asks before adding a song that is already in a
  playlist, and confirms the result with a toast that also appears in
  fullscreen. Folder headers stay pinned at the top while you scroll through
  that folder and give way when you reach the next one.
- The add-to-playlist button is now available in the normal lyrics view too, not
  only in fullscreen and cinema. The volume slider still appears only there.
- Added a one-time "star the repository" prompt on first install. It is shared
  with the other extensions from this repository: one card lists whichever are
  installed, and each records itself in its own key (for this extension,
  `liquid-lyrics-star-prompt-v1`).
- Updated this README and the repository manifest for the monorepo.

## Features

### Smooth Word-by-Word Lyrics

Liquid Lyrics Revival supports smooth synced lyrics with fluid word-by-word animations.

For lyrics formats that do not support word-by-word syncing, it can also display classic
block-style lyrics. If you prefer less movement, there are two calmer display modes.

Scrolling runs on Lenis, so the lyrics glide from line to line instead of jumping, and the
mouse wheel is smoothed along with them. You can turn that off or change how long the glide
takes.

While a song's lyrics are still being searched, the panel fills with placeholder lines rather
than sitting empty.

<p align="center">
  <img src="https://github.com/user-attachments/assets/d152da53-a267-4449-9bb5-24e84c48cb1e" width="100%">
</p>

### Romanization Support

Romanized lyrics can be toggled on or off.

This is useful for songs in languages such as Japanese, Korean, Chinese and other non-Latin
scripts.

For Japanese songs there is a **Furigana** mode as well. Instead of replacing the lyrics with
latin letters, it keeps the original text and puts the reading above it, so you can still read
along if you know some Japanese. The button cycles through off, Romaji and Furigana, and
Furigana only shows up on songs that actually have Japanese in them.

<p align="center">
  <img src="https://github.com/user-attachments/assets/111903bd-06b9-42b3-8270-4b650487cc95" width="100%">
</p>

<p align="center">
  <img src="https://github.com/user-attachments/assets/439069d6-bbca-4d0c-a146-fc6c87acd658" width="100%">
</p>

### Settings Menu

Liquid Lyrics Revival has a full settings menu. Open it from the gear in the top right of the lyrics
page, or from the Spicetify profile menu under **Liquid Lyrics Revival Settings**.

Almost everything can be changed there: buttons, the interface, the lyrics page, fullscreen
behaviour, backgrounds, the media player, the sidebar card and the lyrics themselves. There is
a search box, jump buttons for each section, and a reset if you go too far. Every change
applies right away.

The first time you open the lyrics page, a short tour points out where the settings are and
the two ways to reach them.

<p align="center">
  <img src="https://github.com/user-attachments/assets/fff9fca7-8bea-4a2b-b0a2-fd4e6d3c68b2" width="100%">
</p>

### Backgrounds

The background behind the lyrics can be a plain color, a picture, the animated cover-art
blobs, or **Kawarp**, a flowing artwork effect that is the default.

Kawarp bends and drifts the album art in real time on your graphics card, with its own warp
intensity and motion speed. If your setup cannot run it, it falls back to the animated field
on its own.

The picture can come from the album art, a link, or a file on your computer, and there are
steppers for blur, scale, opacity, brightness, contrast, saturation and motion. You can also
let the background fill Spotify's whole right sidebar.

<p align="center">
  <img src="https://github.com/user-attachments/assets/aa367d0e-a569-4639-bb7a-a65185196473" width="49%">
  <img src="https://github.com/user-attachments/assets/198971f7-2341-42ed-a783-2f70f087ea1a" width="49%">
</p>

<p align="center">
  <img src="https://github.com/user-attachments/assets/279810ea-f115-454c-910c-fd525e8a51ec" width="49%">
  <img src="https://github.com/user-attachments/assets/439431d2-6662-4b5c-8bf9-f8d43e9fcfcb" width="49%">
</p>

<p align="center">
  <img src="https://github.com/user-attachments/assets/08fc75a0-b202-4d62-a162-f6080b25dfd0" width="70%">
</p>


### Fullscreen Lyrics Mode

Liquid Lyrics Revival includes a dedicated fullscreen lyrics view for a more immersive listening
experience, plus a cinema mode that fills the Spotify window without leaving it.

In both, the interface fades away on its own after three seconds of stillness and comes back
the moment you move the mouse. The cursor goes with it, and the delay is adjustable. Each
track detail can fade out separately, so you can keep the song name and drop the album.

Player controls appear in the control pill automatically in fullscreen, so play, pause and
skip stay within reach even when the song card sits far off to one side. The pill includes an
add-to-playlist picker in every view, plus a volume slider in fullscreen and cinema. The picker
shows album art and folders, lets you tick several playlists and add to them together, asks
before adding a song that is already in one, and shows the result without leaving fullscreen.
Folder headers stay pinned at the top while you scroll that folder's playlists.

<p align="center">
  <img src="https://github.com/user-attachments/assets/aad14920-2ff9-43e3-828f-22e73c4f89e2" width="100%">
</p>

<p align="center">
  <img src="https://github.com/user-attachments/assets/eebf8d26-8196-4cec-b277-e1210a0fe01d" width="100%">
</p>

### Optional Media Player

Liquid Lyrics Revival includes an optional media player inside the lyrics view.

There are two layouts to choose from, it can sit on either side and glides across when you
switch, and you decide which track details it shows.

When a song has no lyrics at all, the panel does not have to show a message. It can show the
player enlarged in the middle instead, or the cover art spinning like a record.

<p align="center">
  <img src="https://github.com/user-attachments/assets/aa503ed7-1096-4cfa-b71a-a7ca7388361a" width="70%">
</p>

<p align="center">
  <img src="https://github.com/user-attachments/assets/40078a74-ea8e-4933-90b9-ecae20447b11" width="70%">
</p>

<p align="center">
  <img src="https://github.com/user-attachments/assets/aee3f73f-0c64-4e9e-8890-909a99f8e6b6" width="70%">
</p>

<p align="center">
  <img src="https://github.com/user-attachments/assets/15f75135-fa90-4afb-b1a1-70eae199b876" width="70%">
</p>

<p align="center">
  <img src="https://github.com/user-attachments/assets/2c56c3c0-1010-4ef0-b8d3-e6407371d5f4" width="70%">
</p>

<p align="center">
  <img src="https://github.com/user-attachments/assets/45e8aad2-5b9c-4c6d-800c-c42872c107ea" width="70%">
</p>


### Sidebar Lyrics Card

Spotify once had a sidebar lyrics card and later removed it.

Liquid Lyrics Revival brings this feature back with a modern design. The card can be collapsed,
opened, or expanded into a large view, and its height and minimum height are yours to set. It
works in the current Now Playing View as well as the older side panel, including replacing
Spotify's own lyrics card and painting the animated background behind the panel.

<p align="center">
  <img src="https://github.com/user-attachments/assets/b6ba0b66-c27a-427a-af0f-485eea8a73d4" height="500">
  <img src="https://github.com/user-attachments/assets/2d3e949e-b04e-46c3-9a30-f02d6949ff29" height="500">
  <img src="https://github.com/user-attachments/assets/3bc6f6cc-8ac6-4ac1-9f09-19b866dbd4d5" height="500">
</p>


### Sync Editor

If a song has no lyrics, or bad ones, you can write your own, including word-by-word timing.

Your edits are saved locally on your device and are not uploaded or shared with anyone.

<p align="center">
  <img src="https://github.com/user-attachments/assets/150cc686-76a4-4820-9a84-684ddd1f6b0c" width="100%">
</p>

## Themes

Liquid Lyrics Revival is designed around the style of **Glowify** and **Liquify**: glass effects,
accent colors, rounded corners and smooth animations. Under those two it uses their own
variables directly, so it is part of the theme rather than a guest in it.

Under any other theme it adapts on its own. It looks at Spotify's Now Playing View panels as
that theme has styled them and copies what it finds:

- the shadow those panels use, applied to the lyrics page, the sidebar card and the settings
  menu
- a border instead, if the theme outlines its panels rather than shadowing them. It gets read
  off and turned into an edge of the same width and color
- the blur behind the glass, so the lyrics panel frosts the same way the theme's own panels do
- the panel fill and corner rounding, which the sidebar card takes over as well, since it sits
  right among those panels
- if the theme draws neither a shadow nor a border, a thin line in your accent color, so the
  panels never dissolve into the background

Accent colors come from the album art and follow the music, so there is always one even under
a theme that sets none.

Some details may still not match perfectly outside of Glowify and Liquify. If something looks
off, most of it can be changed in the settings.

## Install

### Marketplace Installation

Marketplace availability depends on the repository's listing. If it is listed,
install it from there:

1. Open Spotify
2. Open the Spicetify Marketplace
3. Search for Liquid Lyrics Revival
4. Click install
5. Reload Spotify

If it is not listed, use the manual installation below.

### Manual Installation

1. Download [`liquid-lyrics-revival.js`](https://github.com/10k-Reaper/spicetify-extensions/releases/latest/download/liquid-lyrics-revival.js).
2. Copy it into your Spicetify extensions folder:
   - Windows: `%appdata%\spicetify\Extensions\`
   - Linux / macOS: `~/.config/spicetify/Extensions/`
3. Add it to the extensions list and apply:

   ```bash
   spicetify config extensions liquid-lyrics-revival.js
   spicetify apply
   ```
4. Restart Spotify.

Keep only one copy installed: a manual copy plus a Marketplace copy both load, and only the first one runs.

### Migrating from the original Liquid Lyrics

The storage keys and DOM identifiers are unchanged, so saved settings carry
over. Do not install this build alongside NMW's original `liquid-lyrics.js`:
both files use the same `window.__liquidLyricsLoaded` guard and the same
storage keys, so whichever loads first wins and the second one does nothing.

Remove the old entry, add the renamed one, and apply:

```bash
spicetify config extensions liquid-lyrics.js-
spicetify config extensions liquid-lyrics-revival.js
spicetify apply
```

After that, delete the old file from your extensions folder:

- Windows: `%appdata%\spicetify\Extensions\liquid-lyrics.js`
- Linux / macOS: `~/.config/spicetify/Extensions/liquid-lyrics.js`

## Compatibility

Liquid Lyrics Revival is designed for the current Spotify and Spicetify UI. This fork is
based on the last Spicetify-compatible upstream build.

Because Spotify updates its desktop client frequently, some parts of the extension may break
after Spotify updates. Updates and fixes will be released when needed.

## Roadmap

Planned improvements:

- more performance optimizations
- more customization options
- further polish for other themes
- more fullscreen lyrics improvements

## Credits

Created by NMW. Original project:
[NMWplays/Liquid-Lyrics](https://github.com/NMWplays/Liquid-Lyrics).

This fork is maintained by [10k-Reaper](https://github.com/10k-Reaper) in
[spicetify-extensions](https://github.com/10k-Reaper/spicetify-extensions).

Built alongside the Glowify and Liquify Spicetify themes.

## License

This folder is licensed under the GNU Affero General Public License v3.0
(AGPL-3.0). See [LICENSE](LICENSE) for the full text and [NOTICE.md](NOTICE.md)
for the source, authorship, and change record. The repository's root files are
MIT-licensed; see the repository root README for the licensing scope.
