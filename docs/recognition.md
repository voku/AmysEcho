# How Echo recognises a word, and how well

Echo learns one child's own sounds and signs from about three examples each, on the device. It
knows no German and no sign language. It answers one question: *which of the words you showed me is
this most like, or none of them?*

```text
microphone ─ spectrum ─ cut out one utterance ─┬─ speech embedding ─┐
                                               └─ spectrum + DTW ───┴─ distance ─┐
                                                                                 ├─ evidence ─ offer, ask, or "I don't know"
camera ─ hands and shoulders ─ cut out one sign ─ path + hand shapes + DTW ──────┘
```

The same cutter and the same comparison run when a word is taught and when it is tried. Stored are
the spectrum and the positions, not the results: a better method can read the old examples again.

## The ear (`src/ear/`)

1. 16 kHz sound becomes 32 mel bands per 10 ms. The noise filters of the browser are switched off:
   they are made for phone calls and remove unusual sounds.
2. An utterance starts when something stands out from the room and ends after 0.7 s of silence.
   Pauses up to 0.35 s inside a word are kept.
3. Two comparisons are averaged. **Google's speech embedding** (Lin et al. 2020,
   [arXiv:2002.01322](https://arxiv.org/abs/2002.01322)) was trained on millions of clips to hear
   what makes two sounds the same word; it forgives another mood or room. A plain **spectrum over
   time** (MFCC with time warping) knows nothing about speech and is better for sounds that no
   language has. They make different mistakes.
4. Every example is also listened to with added noise, because the kitchen is louder than the
   evening on which a word was taught.

The embedding network is 0.66 MB and runs in a small WebAssembly loop written for it
(`src/net/kernel.c`, 3.5 KB). `test/ear.test.ts` compares it with the original network.

## The eye (`src/eye/`)

1. MediaPipe's hand and pose tracker finds 21 points per hand and the shoulders.
2. A sign starts when a hand moves and ends when both hands rest for 0.6 s.
3. Both hands' paths are compared by time warping over 24 steps, measured from the shoulders in
   shoulder widths. Place counts most: children usually get the place of a sign right first and the
   hand shape last. Hand shapes are the 128 numbers from inside MediaPipe's gesture recogniser.
4. An attempt is also compared in the mirror, because a child may use the other hand.

## The decision (`src/mind/`)

Each distance becomes evidence (log odds), and the evidence of ear and eye is added. One channel
alone can say "clearly this word", but it can hardly rule a word out: she may say a word without
its sign, or scratch her nose. "None of the taught words" always takes part, and weighs more the
more words were taught.

- 80 % and more: one large picture, "Meinst du das?"
- 20 % and more: up to three pictures, "Welches meinst du?"
- less: the board comes back and asks "Was war das?". The tile that is tapped teaches Echo.

Nothing is spoken before a tap, unless the family switches that on.

## Measured

All numbers come from the code of the app, through its own cutter, with people who were **not** used
to choose any setting. Settings were frozen before the test people were used, once.

**Sounds.** 30 people of Google's
[Speech Commands](https://arxiv.org/abs/1804.03209), 10 taught words each, 600 attempts at taught
words and 466 at words that were never taught. "Backwards" plays every clip in reverse: a
person-specific sound that no listener understands. "Noisy" has household noise 10 dB below the
voice, while the examples were recorded in quiet.

| Examples per word | Right word first | Right word accepted, when 5 % of untaught words are | Untaught word offered |
| --- | --- | --- | --- |
| clean, 1 / 3 | 97.5 / 99.5 % | 90.8 / 97.5 % | 7.1 / 10.1 % |
| backwards, 1 / 3 | 94.7 / 98.3 % | 75.2 / 85.0 % | 25.5 / 38.2 % |
| noisy, 1 / 3 | 95.2 / 97.5 % | 81.7 / 89.0 % | 6.9 / 10.7 % |

**Signs.** 5 signers of LSA64 (Argentinian Sign Language), half of each person's signs taught, 172
attempts at taught signs and 162 at others. The clips are played like a camera: hands come up from
the side, the lap or a table and tremble a little. "Hurried" changes speed and size, tilts the
picture and hides one hand for a quarter of the time.

| Examples per sign | Right sign first | Right sign accepted, when 5 % of untaught signs are | Untaught sign offered |
| --- | --- | --- | --- |
| calm, 1 / 3 | 95.3 / 98.3 % | 79.1 / 83.7 % | 19.1 / 27.2 % |
| hurried, 1 / 3 | 88.4 / 91.3 % | 64.0 / 66.9 % | 17.9 / 22.8 % |
| with the other hand, 1 / 3 | 94.8 / 97.7 % | 75.6 / 81.4 % | 12.3 / 15.4 % |

A wrong sign was never offered alone as "sure" instead of the right one. An untaught sign was, in
2.5 to 6.2 %. Of 1,260 takes the cutter found 27 not at all and cut 131 into several pieces.

The offers are meant to be generous: an offer costs one tap on "Etwas anderes", a missed word costs
her the attempt.

Run them again with `node scripts/measure-ear.ts <folder>` and `node scripts/measure-signs.ts
<file>`. Neither collection is in this repository.

### What these numbers do not say

- **The signers are adults, the speakers are anonymous volunteers, and all of them did it on
  request.** Nobody is known to have 22q11 or speech that is hard to understand.
- The examples and attempts of one person were mostly recorded in one session. In a study with the
  same basic method, accuracy for people with severe dysarthria fell from 0.94 within a session to
  0.68 on another day ([arXiv:2306.05446](https://arxiv.org/abs/2306.05446)). A voice aid that
  scored 96 % in experiments reached 67 % in the field (VIVOCA, Hawley et al. 2013). Expect a
  similar drop, and teach on several days.
- LSA64 was filmed with coloured gloves in front of a wall; only its hand positions were used, and
  the resting hands are simulated.
- Sound and sign together were only simulated from separate recordings.
- No phone was measured. The app measures itself under Einstellungen, "Gerät prüfen".

## Tried and left out

| What | Result |
| --- | --- |
| Microsoft's ASL Citizen sign encoder | Added 0 to 3 percentage points, within noise, once worse; 3.2 MB and 180 ms per sign more; its training data is for research only. |
| An own encoder, trained on openly licensed sign landmarks | Made results worse: right sign accepted 87.6 % instead of 90.9 % for the path alone. Stopped after 18 rounds. |
| Whisper and other speech recognisers | They write down the nearest word of a language. Her words are not in it. |
| Cutting off the way of the hands up and down | No gain. Letting the ends of the comparison run loose did help. |
| MediaPipe Tasks Vision 1.x | Sends usage data to Google. The app stays on 0.10.35, which does not. |
