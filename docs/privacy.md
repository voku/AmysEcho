# What is stored, and what never leaves the device

Echo has no server, no account and no telemetry. The page may only talk to the address it was
loaded from: a content policy enforces that, for the workers too, and a test logs every request.

| What | Stored | When |
| --- | --- | --- |
| Name or nickname, words, texts, settings | yes | by the family |
| Examples of sounds: 32 loudness values per 10 ms | yes | when a word is taught; in daily use after a tap confirmed the word, if "im Alltag dazulernen" is on. Only what fitted the word is kept: when her sign told Echo the word, the sound may have been somebody else, and when Echo knew nothing, the sound is kept only when it was the only one, or came twice, and had no pause in it that could be the one between two people. While a word is taught, a "Super!" that follows it at once can be part of the example |
| Examples of signs: positions of hand, arm and face points | yes | as above |
| Sound recordings | no | |
| Short voice samples, so that others can listen themselves into her voice | only if switched on | off by default, all of them can be deleted at once |
| Camera pictures and films of the child | never | each picture is thrown away after the hands were found |
| Clips of an **adult** showing a sign, without sound | yes | only when an adult records one |
| Photos for tiles | yes | chosen by the family; made small, place and time removed. Deleted when another picture takes their place |

Examples are numbers, but they are still her data: a spectrum can be turned back into rough,
recognisable sound. So they are treated like recordings:

- They stay in this browser's storage on this device. Each one can be looked up and deleted under
  its word, and those from daily use all at once; deleting a word or a child deletes everything that
  belongs to it.
- They leave the device only inside a **backup** that the family saves. The file is encrypted with
  a password (AES-GCM, key by PBKDF2-SHA-256 with 600,000 rounds). Its name does not contain the
  child's name. Without the password nobody can open it, and that includes the family; so it is
  typed twice. Files that were saved earlier are not deleted with the child.
- A browser may clear the storage of a page: when space gets short, and Safari after a week without
  a visit unless the app is on the home screen. The app asks the browser not to, says so when it did
  not agree, and reminds the family of a backup. A backup is the only protection.
- Camera and microphone are on only while Echo listens, teaches or checks the device. Another
  screen, another app and a dark display switch them off.

This repository, its issues, tests and logs never contain data of a child. Test sounds and signs
are made up by code. One test plays the clip of an adult signer from the history of `main_old`.

## Decisions of the first NG version that this version changes

| Before | Now | Why |
| --- | --- | --- |
| No microphone at all | Echo listens after a tap | She tries to speak; the family understands her, others do not. |
| No landmark sequences stored by default | Examples are stored | Without her own examples nothing can be learnt. The family starts it and can delete every single one. |
| No third-party pictures bundled | Microsoft's Fluent Emoji are bundled | MIT licence, one style, usable from the first minute. Own photos, for example of METACOM cards, still replace them ([assets.md](assets.md)). |

Unchanged: no praise, points or tests; no film of the child; nothing is spoken without a tap unless
the family switches that on; encrypted backup only.

The database of the earlier version (`amys-echo`) is not read. If there is one, the settings offer to
delete it.
