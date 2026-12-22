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
2. An utterance starts when something stands out from the room and ends after 0.7 s of silence. Each
   band is compared with its own noise: a voice fills other bands than a running tap, so it is found
   when both are about equally loud. A noise that begins while she speaks and stays even is taken for
   the new sound of the room. Syllables may come one by one: pauses up to 0.7 s belong to the word.
3. Others talk, too. Somebody asks before she speaks, or answers at once. So every piece of sound in
   an attempt is compared, and one with a long pause inside also as the part before and the part
   after it. The piece that is most like one of her words counts, and only that one is kept as an
   example. When nobody stops talking, the attempt ends 2.5 s after the first finished piece.
4. Two comparisons are averaged. **Google's speech embedding** (Lin et al. 2020,
   [arXiv:2002.01322](https://arxiv.org/abs/2002.01322)) was trained on millions of clips to hear
   what makes two sounds the same word; it forgives another mood or room. A plain **spectrum over
   time** (MFCC with time warping) knows nothing about speech and is better for sounds that no
   language has. They make different mistakes.
5. Every example is also listened to with added noise, because the kitchen is louder than the
   evening on which a word was taught.

The embedding network is 0.66 MB and runs in a small WebAssembly loop written for it
(`src/net/kernel.c`, 3.5 KB). `test/ear.test.ts` compares it with the original network.

## The eye (`src/eye/`)

1. MediaPipe's hand and pose tracker finds 21 points per hand and the shoulders.
2. A sign starts when a hand moves and ends when both hands rest for 0.6 s. The shoulders are looked
   for in every fifth picture only; positions seen before the first shoulders are placed again
   afterwards, otherwise that correction would look like a movement.
3. Both hands' paths are compared by time warping over 24 steps, measured from the shoulders in
   shoulder widths. Place counts most: children usually get the place of a sign right first and the
   hand shape last. Hand shapes are the 128 numbers from inside MediaPipe's gesture recogniser.
4. An attempt is also compared in the mirror, because a child may use the other hand, and once more
   without a hand that lies still, because that hand is sometimes in the picture and sometimes not.
   Both cost a little, so that the plain comparison wins when it fits as well.

## The decision (`src/mind/`)

Each distance becomes evidence (log odds), and the evidence of ear and eye is added. One channel
alone can say "clearly this word", but it can hardly rule a word out: she may say a word without
its sign, or scratch her nose. "None of the taught words" always takes part, and weighs more the
more words were taught. It weighs at least as much as two words: with a single one, every noise
would otherwise be offered as the first word the family has taught.

- 80 % and more: one large picture, "Meinst du das?"
- 20 % and more: up to three pictures, "Welches meinst du?"
- less: the board comes back and asks "Was war das?". The tile that is tapped teaches Echo.

Examples are checked against each other: each one is left out in turn and compared like a new
attempt. One that is more like another word, or like none, is pointed out on the page of its word,
because a single wrong example does more harm than a missing one.

Nothing is spoken before a tap, unless the family switches that on.

## Measured

All numbers come from the code of the app: every take is played into a microphone or a camera that
is already running, and the app has to find the word or sign in it. What it does not find counts as
not recognised. "Offered" means that the right word is among the pictures she can tap; "an untaught
word" means that something was offered although the word was never taught.

The people here were **not** used to choose any setting. They were measured twice: when the method
was chosen, and again after a review had found conditions the first measurement left out (others
talking, a tap, resting hands). The changes in between were tuned on other people only.

**Sounds.** 30 people of Google's [Speech Commands](https://arxiv.org/abs/1804.03209), 10 taught
words each, 600 attempts at taught words and 466 at words that were never taught.

| Three examples per word | Right word first | Right word offered | Untaught word offered |
| --- | --- | --- | --- |
| clean | 98.0 % | 96.3 % | 8.8 % |
| backwards | 97.3 % | 96.3 % | 36.7 % |
| in pieces | 96.3 % | 95.0 % | 21.7 % |
| a tap is turned on | 99.2 % | 94.5 % | 9.2 % |
| noisy | 90.7 % | 83.3 % | 8.6 % |
| others talk | 91.2 % | 86.0 % | 32.2 % |

- *Backwards* plays every clip in reverse: a person-specific sound that no listener understands.
- *In pieces*: the word falls into two halves with another pause (0.15 to 0.55 s) every time.
- *A tap is turned on* while she speaks, 15 dB below her voice, and stays on.
- *Noisy*: household noise 10 dB below the voice, the examples recorded in quiet.
- *Others talk*: another person says a word 0.2 to 1.2 s before or after her. Before this was handled,
  a review found the right word in 0 of 20 such cases. The price is in the last column; there the
  other person sometimes says one of the taught words, too, and Echo does not know who speaks.

With one example per word the right word was offered in 90.5 % (clean), 76.0 % (noisy) and 81.3 %
(others talk). A wrong word was offered alone and large instead of the right one in 0 to 0.3 %, with
others talking in 3.7 %.

**Signs.** 5 signers of LSA64 (Argentinian Sign Language), half of each person's signs taught, 172
attempts at taught signs and 162 at others. The clips are played like a camera: hands come up from
the side, the lap or a table and tremble a little.

| Three examples per sign | Right sign first | Right sign offered | Untaught sign offered |
| --- | --- | --- | --- |
| calm | 98.8 % | 93.0 % | 30.2 % |
| hurried | 91.9 % | 83.1 % | 19.1 % |
| with the other hand | 97.1 % | 90.1 % | 19.1 % |
| a second hand rests in view | 97.7 % | 94.2 % | 24.7 % |
| only 8 pictures a second | 96.5 % | 92.4 % | 34.0 % |

"Hurried" changes speed and size, tilts the picture and hides one hand for a quarter of the time.
With one example per sign the right one was offered in 70.9 % (hurried) to 83.7 % (calm). A wrong
sign was offered alone instead of the right one in at most 0.6 %, an untaught one in 3 to 8 %. Six
seconds of resting hands were taken for a sign in 0 of 167 trials. Of 1,928 takes the cutter found
38 not at all and cut 180 into several pieces.

The offers are meant to be generous: an offer costs one tap on "Etwas anderes", a missed word costs
her the attempt.

Run them again with `node scripts/measure-ear.ts <folder> test 30` and `node
scripts/measure-signs.ts <file> test`; `tune` instead of `test` uses the people for trying things
out. Neither collection is in this repository.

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
- Noise is still the weakest point for sounds: one word in six is not offered in a loud kitchen.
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
