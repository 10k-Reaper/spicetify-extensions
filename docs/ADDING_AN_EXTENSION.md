# Adding a revived extension

Notes for bringing a community fork of an NMWplays extension into this repo. Each revived extension lives under `revived/<name>/` and stays self-contained.

## 1. Check the license first

Read the upstream `LICENSE` before copying anything.

- If it's copyleft, keep it. Don't relicense the fork under the repo's root MIT license.
- Keep the upstream copyright notice and author credit in the source header and in the extension's own `LICENSE`.
- If the license is unclear or missing, don't import the code until you've asked the author.

## 2. Create the folder

Use a kebab-case name:

```text
revived/<name>/
  <name>.js
  README.md
  preview.png
  LICENSE
  NOTICE.md
```

Give the `.js` file a different name from the upstream one, so the two don't fight over the same DOM IDs and globals if someone installs both. Don't rename DOM IDs, CSS classes or variables, `localStorage` keys, or globals like `__liquidLyricsLoaded` without checking what that breaks.

## 3. Write NOTICE.md

Record:

- the original project, author and source repository
- the upstream branch and the exact commit the fork started from
- the fork's license
- every change made in the fork, in enough detail to satisfy AGPL-style change marking
- where the fork is maintained now

## 4. Add the manifest entry

Marketplace only reads the `manifest.json` at the repo root. Add one object to the array:

```json
{
  "name": "Extension Name",
  "description": "One or two sentences.",
  "preview": "revived/<name>/preview.png",
  "main": "revived/<name>/<name>.js",
  "readme": "revived/<name>/README.md",
  "authors": [
    { "name": "NMW", "url": "https://github.com/NMWplays" }
  ],
  "tags": ["revived"]
}
```

Paths are relative to the repo root, and raw GitHub URLs don't belong in the manifest. Keep the `revived` tag and add topic tags that describe the extension.

## 5. Update the READMEs

- In the extension's README, cover installation, migrating from the original file name, and the fact that the original and the revived build shouldn't be installed together when they share a guard or storage keys.
- Add the extension to the **Extensions** list and the **Revived extensions** section of the root `README.md`.
- Keep the upstream project and NMW credited.

## 6. Validate

Run the validator before committing:

```bash
node scripts/validate-manifest.mjs
```

It checks the manifest shape and required fields, every referenced path, and that each extension's main file parses as a classic script (no `import.meta`, no top-level `import` or `export`). Also run:

```bash
node --check revived/<name>/<name>.js
```

## 7. Don't copy unrelated code

Don't pull in code from another project, SpotiKit included, unless you've confirmed its license allows it and the source is credited. A license that's compatible in one direction may not be in the other.

## 8. Commit in small steps

Where you can, keep the subtree import, the file rename, the link updates, the manifest entry and the docs changes as separate commits.

Regular extension entry files live in `Extensions/` and their preview images live in `docs/preview/`. When moving or renaming a file referenced by the root `manifest.json`, update the manifest paths so Marketplace installs keep finding it.
