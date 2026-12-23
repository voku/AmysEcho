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
   an attempt is compared, and one with a pause of 0.16 s or more inside also as the part before and
   the part after it. The piece that is most like one of her words counts, and only that one is kept
   as an example. Half of an attempt that is like half of an example counts less: many words begin
   alike.
4. An attempt is compared as soon as everybody rests for 0.6 s, or 2.5 s after the first finished
   piece when somebody goes on talking. If nothing in it is known, it was perhaps only the question,
   "Was möchtest du?", and her answer comes now. So Echo keeps what it heard, listens on for 3 s,
   and compares everything again. "Amy? ... Was möchtest du?" are two such sounds: the 3 s begin anew
   after each, until 6 s after the first comparison.
5. Praise often follows her word at once. While a word is taught, an example with a long pause in it
   is stored whole, with a mark where the pause begins, and is known both whole and by its first
   part.
6. Two comparisons are averaged. **Google's speech embedding** (Lin et al. 2020,
   [arXiv:2002.01322](https://arxiv.org/abs/2002.01322)) was trained on millions of clips to hear
   what makes two sounds the same word; it forgives another mood or room. A plain **spectrum over
   time** (MFCC with time warping) knows nothing about speech and is better for sounds that no
   language has. They make different mistakes.
7. Every example is also listened to with added noise, because the kitchen is louder than the
   evening on which a word was taught.

The embedding network is 0.66 MB. It and the time warping run in two small WebAssembly loops
written for this app (`src/net/kernel.c`, 6 KB). `test/ear.test.ts` compares the network with the
original one.

## The eye (`src/eye/`)

1. MediaPipe's hand and pose tracker finds 21 points per hand and the shoulders.
2. A sign starts when a hand moves and ends when both hands rest for 0.6 s. The tracker loses a
   hand in about every third picture in which it is fast, and often on its whole way up. So a hand
   is compared with where it was seen last: when it is somewhere else, it moved. The tracker also
   takes left for right and now and then reports one hand twice, so the two hands are told apart by
   where they were rather than by their names. A hand that was hidden and is found again in the same
   place has not moved. One that lies still in another place, without having been seen on its way,
   is the other hand or was put there, unless it has the same name and is much higher than before.
   When she leans over, the hands on the table do not move, although the shoulders do. These are
   looked for in every fifth picture only; positions seen before the first shoulders are placed
   again afterwards, otherwise that correction would look like a movement.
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
- less: the board comes back and asks "Was war das?", as it does after "Etwas anderes". The tile
  that is tapped teaches Echo, but only what was clearly hers. A sound is kept when it was the only
  one or came twice, had no pause in it that could be the one between two people, and came with the
  sign when there was one. A movement is kept when it was the only one or was made twice. Otherwise
  somebody's question would be stored as her word. So a word that she says with a pause in it has to
  be taught. And one case is left: when somebody asks and she neither makes a sound nor moves, the
  question is the only sound, and the tile learns it. The cross beside the message takes it back.

Examples are checked against each other: each one is left out in turn and compared like a new
attempt. One that is more like another word, or like none, is pointed out on the page of its word,
because a single wrong example does more harm than a missing one.

Nothing is spoken before a tap, unless the family switches that on.

## Measured

All numbers come from the code of the app: every take is played into a microphone or a camera that
is already running, and the app has to find the word or sign in it. What it does not find counts as
not recognised. "Offered" means that the right word is among the pictures she can tap; "an untaught
word" means that something was offered although the word was never taught.

The people here were **not** used to choose any setting. They were measured again whenever a review
had found conditions that were left out (others talking, a tap, resting hands, questions, praise, a
soft voice); the changes in between were tuned on other people only. The table shows the last
measurement.

**Sounds.** 30 people of Google's [Speech Commands](https://arxiv.org/abs/1804.03209), 10 taught
words each, 600 attempts at taught words and 466 at words that were never taught.

| Three examples per word | Right word first | Right word offered | Only wrong words offered | Untaught word offered |
| --- | --- | --- | --- | --- |
| clean | 99.3 % | 97.8 % | 0.0 % | 12.0 % |
| backwards | 99.2 % | 97.8 % | 0.2 % | 42.1 % |
| softly | 99.5 % | 99.2 % | 0.2 % | 21.2 % |
| in pieces | 96.3 % | 95.3 % | 2.2 % | 34.3 % |
| a tap is turned on | 98.7 % | 94.3 % | 0.2 % | 10.1 % |
| noisy | 97.0 % | 93.5 % | 0.2 % | 14.8 % |
| asked first | 96.3 % | 95.8 % | 1.5 % | 12.9 % |
| praised while taught | 98.0 % | 96.2 % | 0.8 % | 10.8 % |
| others talk | 91.5 % | 88.0 % | 6.0 % | 38.6 % |

- *Backwards* plays every clip in reverse: a person-specific sound that no listener understands.
- *Softly*: taught and said 60 dB below the loudest a microphone can take, in a quiet room.
- *In pieces*: the word falls into two halves with another pause (0.15 to 0.55 s) every time.
- *A tap is turned on* while she speaks, 15 dB below her voice, and stays on.
- *Noisy*: household noise 10 dB below the voice, the examples recorded in quiet.
- *Asked first*: another person says two words she was not taught, and she answers 1.3 to 3.3 s
  later.
- *Praised while taught*: another person's word follows every example after 0.4 to 0.65 s; the
  attempts are clean.
- *Others talk*: another person says a word 0.2 to 1.2 s before or after her.

**Others talking is the weakest point.** Echo does not know who speaks. In 5 % of these attempts it
showed a wrong picture alone and large, and in 22 % when her own word was one it was never taught; in
this test the other person says a taught word about half the time. So "speak at once when sure" is
off unless the family wants it, and it belongs in quiet places.

With one example per word the right word was offered in 92.5 % (clean), 86.7 % (noisy), 82.8 %
(others talk) and 78.0 % (praised while taught) of the attempts.

The answer came 1.2 to 1.9 s after the end of her word (median), and after about 4.3 s when nothing
known was heard, because Echo then waits for more. In 1.5 % of the attempts with a question before,
the question was answered instead of her.

When Echo did not offer the right word, the next tile teaches it. In quiet, that was her sound in
88 % of these cases and nothing in the rest. With others talking Echo kept nothing in 82 %, and in
16 % a sound with the other person's voice in it. The page of a word points out examples that do not
fit.

**Signs.** 5 signers of LSA64 (Argentinian Sign Language), half of each person's signs taught, 172
attempts at taught signs and 162 at others. The clips are played like a camera: hands come up from
the side, the lap or a table and tremble a little. The played tracker loses hands and mixes up left
and right about as often as the real one, see below.

| Three examples per sign | Right sign first | Right sign offered | Untaught sign offered |
| --- | --- | --- | --- |
| calm | 96.5 % | 90.7 % | 30.2 % |
| hurried | 91.3 % | 77.9 % | 24.1 % |
| with the other hand | 95.9 % | 86.6 % | 20.4 % |
| a second hand rests in view | 97.7 % | 90.7 % | 24.1 % |
| only 8 pictures a second | 91.9 % | 80.8 % | 25.9 % |

"Hurried" changes speed and size, tilts the picture and hides one hand for a quarter of the time.
With one example per sign the right one was offered in 73.8 % (hurried) to 82.0 % (calm) of the
attempts. A wrong sign was offered alone instead of the right one in at most 0.6 %, an untaught one
in 2 to 6 %. Of 1,928 takes the cutter found 16 not at all and cut 190 into several pieces.

*Resting hands* must not become a sign: while a word is taught, every movement counts as an example.
They lay beside each other, folded, crossed, or one or both in front of the chest, for 111 minutes
each. When the tracker saw them all the time, they were never taken for a sign. When each hand was
hidden for one second in three, far more than the real tracker loses a hand at rest, it happened
0.07 to 0.22 times a minute, against 0.45 to 1.80 times with the earlier version.

**The real hand tracker.** These clips hold positions, so the tracker itself has no part in them. An
earlier version of this page forgot that and reported 93 %. Then 88 films of adults signing DGS
(SignDict.org, in the history of `main_old`) went through the real tracker at 25, 15, 10 and 7
pictures a second:

| Speed of the hand, in shoulder widths a second | Lost by the tracker | Called left after right, or right after left |
| --- | --- | --- |
| below 1 | 1 to 3 % | 2 to 9 % |
| 1 to 2 | 5 to 23 % | 10 to 25 % |
| 2 to 4 | 12 to 41 % | 13 to 38 % |
| above 4 | 10 to 59 % | 32 to 73 % |

`scripts/measure-signs.ts` now makes these mistakes, too, the wrong names rather too often than too
rarely. With them, the cutter of that earlier version offered the right sign in 66.3 % instead of
90.7 % (calm, three examples).

| Of 88 films, at | 25 pictures a second | 15 | 10 | 7 |
| --- | --- | --- | --- | --- |
| no sign found, earlier version | 12 | 29 | 27 | 33 |
| no sign found, now | 3 | 4 | 3 | 3 |
| cut into several pieces, earlier version | 3 | 3 | 3 | 1 |
| cut into several pieces, now | 2 | 3 | 4 | 2 |

Three are never found. Two of them are signs without hands, a nod for "ja" and a shake of the head
for "nein"; Echo cannot see those. The third film begins in the middle of the sign. The cutter was
improved with these films, so they show that it works with the real tracker, not how well it does
with new people.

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
- LSA64 was filmed with coloured gloves in front of a wall; only its hand positions were used. The
  resting hands and the mistakes of the hand tracker are simulated.
- The noise, the tap and the other people were mixed in by the computer, at levels we chose. A real
  kitchen can be louder.
- Sound and sign together were only simulated from separate recordings.
- A child who rocks strongly while watching can still be taken for signing when the device manages
  only 15 pictures a second or fewer, because the shoulders are looked for in every fifth picture.
- No phone was measured. The app measures itself under Einstellungen, "Gerät prüfen".

## Tried and left out

| What | Result |
| --- | --- |
| Microsoft's ASL Citizen sign encoder | Added 0 to 3 percentage points, within noise, once worse; 3.2 MB and 180 ms per sign more; its training data is for research only. |
| An own encoder, trained on openly licensed sign landmarks | Made results worse: right sign accepted 87.6 % instead of 90.9 % for the path alone. Stopped after 18 rounds. |
| Whisper and other speech recognisers | They write down the nearest word of a language. Her words are not in it. |
| Cutting off the way of the hands up and down | No gain. Letting the ends of the comparison run loose did help. |
| MediaPipe Tasks Vision 1.x | Sends usage data to Google. The app stays on 0.10.35, which does not. |
