# Amy's Echo

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Echo learns the sounds and signs of one child and says them clearly for everybody else.

It started for Amy, who has 22q11 deletion syndrome. She tries to speak and she signs. Her family
understands her; most other people do not. Her words are in no speech recogniser and her signs are
in no dictionary, so Echo learns them from the family: three examples per word, on the device.

**Try it:** <https://voku.github.io/AmysEcho/> shows the version on `main`. Open it on a phone or
tablet and add it to the home screen; after that it works without internet.

## What it does

- **A board that speaks.** 96 words with pictures, own words and photos. It works without camera,
  microphone and internet.
- **Echo listens and watches.** She says a word, signs it, or both. Echo shows what it understood,
  she taps, the device says it. Nothing is spoken without a tap unless the family wants that.
- **It learns in daily life.** What was confirmed becomes a new example. When Echo does not know a
  word, the next tile that is tapped tells it, if it is clear which sound was hers.
- **It helps people understand her.** Her message in large letters to show around, and a page "So
  verstehst du mich" that explains how her words sound and how her signs look.
- **Private.** No server, no account, no upload, no film of the child. Moving to another device
  takes an encrypted backup file.

## How good is it?

With three examples per word, the right picture was offered in 98 % of attempts by sound (30 people)
and 93 % by sign (5 people); with household noise in 94 % and with other people talking in 88 %.
These were **volunteers in public collections**, not children with unclear speech. It will be less in real
life; how much less is not known yet. Method, all numbers and limits:
[docs/recognition.md](docs/recognition.md).

It is an aid for daily life, not a therapy and not a medical device.

## Documentation

- [Product](docs/product.md): the goal, the rules, what is not known yet
- [Recognition](docs/recognition.md): how it works, what was measured, what was tried and dropped
- [Privacy](docs/privacy.md): what is stored and what never leaves the device
- [Assets](docs/assets.md): pictures, models, licences
- [Lessons from the first version](docs/legacy-lessons.md)

## Development

Node 22.18 or newer.

```sh
npm ci --ignore-scripts
npm run dev        # http://localhost:5173
npm run verify     # types, build, tests, browser tests
```

The browser tests start Chromium with a made-up microphone and camera
(`npx playwright install chromium`). One of them plays a video of an adult signer from the history
of `main_old`; without that history, `git-lfs` or `ffmpeg` it is skipped, except in CI.

```text
src/ear    sound: spectrum, cutting, network, comparison
src/eye    hands: following, cutting, hand shapes, comparison
src/mind   the decision, and the message she puts together
src/net    the small WebAssembly loops for the networks and for comparing
src/live   microphone, camera, workers, speech output
src/data   storage, vocabulary, backup
src/ui     the screens (Preact)
scripts    build steps and the measurements
```

The first Amy's Echo (React, Express, Python training) is on the
[`main_old`](https://github.com/voku/AmysEcho/tree/main_old) branch.

## License

[MIT](LICENSE). Pictures, font and models of others: [docs/assets.md](docs/assets.md).

If you use this to help another child, let me know. That's why it's public.
