# Pictures, models and their licences

The build writes every licence text into `lizenzen.txt`, which the app links under "Über Echo".

| What | Where | Source | Licence |
| --- | --- | --- | --- |
| Pictures | `src/pictures/*.svg` | [Fluent Emoji](https://github.com/microsoft/fluentui-emoji) (flat), Microsoft; skin and hair can take the child's colours, some are combined from several | MIT |
| `hals`, `bauch`, `po`, `eigene`; body and ring of `kopf` | `src/pictures/*.svg` | drawn for this repository | MIT |
| App icon | `public/icon.svg`, `*.png` | drawn for this repository | MIT |
| Font | npm `@fontsource-variable/nunito` | Nunito | OFL 1.1 |
| Speech embedding | `public/models/ear.bin` | Google, [arXiv:2002.01322](https://arxiv.org/abs/2002.01322), taken from the package `local-wake` 0.1.2; 16-bit floats, order of the weights changed | Apache 2.0 |
| Hand shapes | `public/models/hand.bin` | `gesture_embedder.tflite` from MediaPipe's gesture recogniser; depth input removed, 16-bit floats, order changed | Apache 2.0 (see below) |
| Hand and pose tracker | npm `@mediapipe/tasks-vision` 0.10.35; models from Google's storage at build time | MediaPipe | Apache 2.0 |
| Preact, signals | npm | | MIT |

Why these npm packages run in the app: **Tasks Vision** finds the hands. **Preact** and **signals**
keep all screens in step with what Echo hears, sees and has stored, which the first version did by
hand. **Nunito** has round, clear letters that look the same on every device, without asking a font
server. There are no others.

SHA-256:

- `ear.bin` `e3417029075dfe23425e448ea985591a320b10fc7021880d571fd6d57cccd5a9`
- `hand.bin` `0d4e352d6b0f6be1f61660dd62646b0178a0efd84bbf18b14c623f4f2b5d2dcf`

The sums of the tracker files are in `scripts/models.ts`; the build stops when one differs.

**Open point:** Google's model card for the gesture recogniser names no licence of its own. MediaPipe
is Apache 2.0, and Google hands the model out as part of it; that is the basis here. If that is not
enough, `hand.bin` can be left out: signs would then be compared by path only.

`@mediapipe/tasks-vision` stays at exactly 0.10.35. From 1.0 on it sends usage data to Google
(`odml.pa.googleapis.com`), and a content policy in the page alone does not stop a worker. A test
looks for that address in the built app.

## Pictures a family brings

The child may know other symbols from kindergarten or school, above all METACOM. METACOM is sold as
a personal or institutional licence, so it cannot be bundled in a public app. A family that has it
can use its cards here: "Bild ändern", "Eigenes Foto".

- Such a picture stays on the device and in the family's own backup.
- It never gets into this repository, a test, an issue or a log.
- The family is responsible for being allowed to use it.

Only MIT, OFL, Apache or similarly free material may be added to the repository, with a line in the
table above.
