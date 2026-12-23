import assert from "node:assert/strict";
import { test } from "node:test";
import { pickVoice } from "../src/live/voice.ts";

const voice = (name: string, localService = true): SpeechSynthesisVoice => ({ name, voiceURI: name, lang: "de-DE", localService, default: false });
const ELOQUENCE = voice("com.apple.eloquence.de-DE.Eddy");
const ANNA = voice("com.apple.voice.compact.de-DE.Anna");
const SERVER = voice("Google Deutsch", false);

test("the family's voice speaks, else the first one that is on the device", () => {
  assert.equal(pickVoice([ANNA, ELOQUENCE], "", true), ANNA);
  assert.equal(pickVoice([ANNA, ELOQUENCE], ELOQUENCE.voiceURI, true), ELOQUENCE);
  assert.equal(pickVoice([SERVER, ANNA], "", false), ANNA);
  assert.equal(pickVoice([ANNA], "a voice of the old phone", false), ANNA);
});

test("her words go to a server only when the family has chosen that voice", () => {
  assert.equal(pickVoice([SERVER], "", false), "none");
  assert.equal(pickVoice([SERVER], SERVER.voiceURI, false), SERVER);
  assert.equal(pickVoice([], "", false), "none");
});

test("an iPhone that names only its reading voices is asked for its usual one", () => {
  assert.equal(pickVoice([ELOQUENCE], "", true), "device");
});
