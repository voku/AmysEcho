# Amy's Echo NG

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A local-first communication aid (AAC) for children with special needs. A child picks a
**communication concept** on a board, or makes a **personal gesture** that a caregiver has taught
the app, and the device shows and speaks the German message. It started for Amy, who has 22q11
deletion syndrome and communicates with signs based on Deutsche Gebärdensprache (DGS); it is built
so that every child profile uses its own gestures.

Product plan and gates: [#1176](https://github.com/voku/AmysEcho/issues/1176).
Product, device and privacy contract (draft): [docs/s0a-product-contract-v0.1.md](docs/s0a-product-contract-v0.1.md).

## Status

Early rebuild. What exists today:

- an offline concept board with five **synthetic, not caregiver-approved** example concepts,
  German text, bundled placeholder symbols and speech through a local German voice when the
  browser offers one;
- a service worker that pre-caches the local bundle;
- child profiles with export, restore and delete, and a board per profile (its own concepts, order,
  German wording and text-only custom concepts), as library code tested in Node against an
  in-memory store ([docs/storage.md](docs/storage.md)); the caregiver area uses it for the
  password-encrypted backup (below);
- a board that waits for local storage at start (up to 1.5 s, an unmeasured value) and then shows
  the active profile's own concepts. On a device without any profile it shows the example concepts
  under the plain "examples, not approved" line. Whenever a profile exists but its board cannot be
  shown (none chosen, no concepts chosen or loadable, unreadable profiles, storage that fails or
  answers late) the examples stand in under a German sentence that says they are examples and why.
  Every board of examples has a dashed frame and a "Beispiele" badge. The board does not show the
  child's name;
- a child's screen that is one screen high ([docs/board.md](docs/board.md)): a bar at the top shows
  the last sentence and speaks it again when tapped, the tiles fill the rest and the tapped tile
  stays marked. Looked at in headless Chromium at five window sizes; not tried on a device, with a
  child or with a screen reader;
- wording that is copied into the profile when concepts are chosen through `setBoardConcepts`, so
  such a board keeps its sentences when the catalogue changes. A board made another way, or
  restored from a backup without stored wording, follows the current catalogue;
- an app shell with a board region, a region for the caregiver area, and a controller that owns
  the page's one profile store and can re-mount the board without a reload;
- a caregiver area ([docs/caregiver.md](docs/caregiver.md)), opened by holding a small control
  for three seconds: a profile can be created, renamed, deleted, made the active board and given
  catalogue concepts in a chosen order, in the app, and the board shows the result without a
  reload. A header that stays says which board the child gets after closing, and concepts removed
  during a visit can be put back while the same board stays in the editor. Deleting a profile
  needs a two-second hold. The hold is a hurdle for a small child, not security;
- teaching gestures in the caregiver area (card NG-19) and recognising them on the child's board
  ([docs/recognise.md](docs/recognise.md), card NG-20): a profile with examples gets a "Gebärde"
  control; the camera starts only on its tap, one attempt is recorded after a countdown, and the
  app shows what it understood large with "Ja, sagen" and "Nein". **Nothing is spoken without
  that confirming tap.** An unknown gesture is said to be not understood, with up to three
  candidates; a candidate is asked about the same way. While teaching, the area says whether a
  new recording fits the earlier examples or resembles another tile's gesture, and a stored
  example can be replayed as a moving stick-figure hand (card NG-4). Tested in Node and in headless Chromium with DGS videos of adult signers;
  not tried with a real camera, on a device or with a child.

The caregiver area also rewords a concept (card NG-33) and creates own concepts, a word and a
sentence that only this profile has, which can be moved, taken off, given a gesture and deleted
(card NG-34). Every concept on a board can get its own picture, chosen from a file on the device,
for example a METACOM symbol from the family's own licence; it is redrawn at 256 pixels, stays in
the profile on the device and is shown on the child's board (card NG-8673323346005092805). Still
missing there: help with damaged entries. The caregiver area
is tested in Node against a fake DOM and was looked at in headless Chromium with a hand-run
script; there is no browser test in CI, and the browser storage adapter has no automated test.
Nothing here has been verified on a physical device, with a caregiver or with a child.

A child's first name may be stored as the profile name (owner decision of 2026-11-22, card NG-7);
how long data is kept, who counts as an authorised caregiver and deletion are still open there.
The browser storage adapter has run in headless Chromium only, in a hand-run script, and never
on a target device (card NG-14), so data entered now may not survive. A profile can be deleted in
the caregiver area; clearing the site data of the browser removes all profiles in this browser and
the offline copy of the app.

**Backup** (card NG-58, [docs/caregiver.md](docs/caregiver.md), "Backup" and "Moving to a new
device"). "Sicherung speichern" on a profile card puts that one profile into one file: its name,
concepts, own texts and pictures, taught gestures and the caregivers' demo clips. The file is
encrypted with a password the caregiver types twice, at least 8 characters (AES-GCM under a
PBKDF2-SHA-256 key of 600 000 rounds); the password is not stored, and a forgotten one cannot be
recovered. A device with several boards needs one file per board. The app only offers the file as a
download named `amys-echo-sicherung-<YYYY-MM-DD>.amysecho` (the day, never the child's name) and
cannot see whether it was saved. The family keeps it, or moves it to a new device, by its own means
(the downloads folder, a cable, a USB stick, a cloud folder of its own, a message to oneself) and
should not share it. "Sicherung einspielen" reads such a file with its password (at most 128 MiB)
and writes nothing when the password is wrong, the file was changed or is not a backup of this app;
a profile that is already on the device is either kept with the backup added as a copy, or replaced
by it. Only a backup saved before brings a deleted profile back; what changes after a backup is not
in it. Save and restore have run in headless Chromium only (`test/browser/backup.test.mjs` and a
hand-run probe), never on a physical device or with a caregiver (NG-6): where the download lands,
whether a phone's file picker offers `.amysecho` files, and how long the 600 000 rounds take on a
low-end phone are open.

## Try it

The app on `main` is deployed to GitHub Pages by the CI workflow after its tests have passed: <https://voku.github.io/AmysEcho/>. Open it in
Chrome on the phone; "Zum Startbildschirm hinzufügen" installs it, and after one visit it starts
offline. The board shows the examples until a caregiver sets up a profile (hold the control at the
bottom for three seconds).

The camera test is at <https://voku.github.io/AmysEcho/#kamera-testen>: "Kamera starten" loads the
hand tracker (about 25 MB, once), asks for the camera and shows whether no, one or two hands are
seen. Nothing is recorded or sent. Gestures are taught in the caregiver area and recognised on the
board ("Gebärde"); see [docs/recognise.md](docs/recognise.md).

## Principles

- **The board always works.** Camera, recognition and network are optional.
- **Per-child gestures.** Recognition compares against examples recorded for that child; there is
  no shared "sign language model".
- **Measured, not assumed.** Recognition changes must report numbers from held-out recordings,
  split by recording session. Synthetic fixtures prove the pipeline, not real-world accuracy.
- **Private by default.** No raw video is stored. No child recordings, landmarks or session data
  belong in this repository, in CI logs or in artifacts.
- **No backend** until a product requirement proves one is needed.

## Development

Node 22 or newer.

```sh
npm ci --ignore-scripts
npm run verify
```

`npm run verify` runs the type check, the build, the tests and the offline asset smoke check; the
single steps are `npm run typecheck`, `npm run build`, `npm test` and `npm run smoke:offline`.

Serve `dist/` from a local HTTP origin (`localhost` works) and open it in a browser.

`npm test` (`scripts/run-tests.mjs`) runs every `test/*.test.mjs`, or the files and directories it
is given (`npm test -- test/board.test.mjs`). It fails when it finds no test file or when no test
passes. Each test has a timeout of 5 minutes (`RUN_TESTS_TIMEOUT_MS` overrides it), so a test that
never settles fails instead of hanging the run. A failing `todo` test does not fail the run, as with
`node --test`: `todo` marks known unfinished work, and it never counts as a passing test.

A test checks that every board card with a Validation field names `npm ci --ignore-scripts` and,
after it, `npm run verify`, each as a whole command of the field (split at `&&`). It reads the
fields as agent-kanban does. Cards of the `human` domain are validated by hand and are exempt. A
board without such a card is nothing to check, and the test is skipped.

The repository is developed with the governed [`voku/agent-loop`](https://github.com/voku/agent-loop)
workflow. That tooling is PHP (8.3 or newer) and is installed with Composer; the product itself
has no PHP. See [AGENTS.md](AGENTS.md). Set up in this order:

```sh
composer install
npm ci --ignore-scripts
vendor/bin/agent-loop enter <task-id>
```

`npm ci --ignore-scripts` has to come before `enter`: for a task that touches TypeScript or
JavaScript files the workflow builds a symbol map and needs `node_modules/typescript` for it. The
map is built from the files of the task's scope that already exist, so a task that names only new
files gets no map.

## The previous version

The first Amy's Echo (React, Express, Python training) is kept unchanged on the
[`main_old`](https://github.com/voku/AmysEcho/tree/main_old) branch as reference, including the
public DGS demo videos. It is not maintained. See
[docs/legacy-lessons.md](docs/legacy-lessons.md) for why it was restarted.

## License

[MIT](LICENSE) for the source code. The bundled symbols are the project's own drawings, also MIT;
each has a licence record in `public/icons/licences.json`. No third-party symbol set such as
METACOM or ARASAAC is bundled: a family brings the symbols its child knows by importing pictures
on the device from its own licence. See [docs/assets.md](docs/assets.md).
If you use this to help another child, let me know. That's why it's public.
