import { useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import type { Example } from "../data/types.ts";
import type { Answer } from "../live/echo.ts";
import * as Icon from "./icons.tsx";
import { Senses, Waves } from "./listen.tsx";
import { Mirror, useBlobUrl, WordPicture } from "./picture.tsx";
import { echo, family, keep, screen, speakOut } from "./state.ts";

/** Below this many examples of a word Echo guesses too much. */
export const ENOUGH = 3;

/** What Echo thinks of a take, compared with what it knew before. Null when there is nothing to say. */
function remark(answer: Answer, wordId: string, before: number): string | null {
  const { verdict } = answer;
  if (verdict.kind === "unknown") return before === 0 ? null : "Das war anders als vorher. Auch gut, wenn es so vorkommt.";
  const first = verdict.guesses[0]!;
  if (first.wordId === wordId) return "Das hätte Echo schon erkannt.";
  const other = family.word(first.wordId)?.label;
  return other === undefined ? null : `Achtung: Das ähnelt „${other}“. Echo zeigt dann beide zur Auswahl.`;
}

/** She says or signs the word a few times. Each take is found by itself: nobody counts down, nobody presses a button. */
export function Teach({ wordId }: { readonly wordId: string }) {
  const word = family.word(wordId);
  const running = useSignal(false);
  const comment = useSignal("");
  const mine = useSignal<readonly Example[]>([]);
  const demo = useBlobUrl(family.media("demo", wordId)?.blob);
  const settings = family.child.value?.settings;

  useEffect(() => {
    let wanted = true;
    const loop = async (): Promise<void> => {
      while (wanted && running.value) {
        const answer = await echo.next();
        if (!wanted || !running.value) return;
        if (answer === null) { running.value = false; return; }
        const before = family.examplesOf(wordId).length;
        const example = await keepTake(wordId, answer);
        if (example === null) continue;
        mine.value = [...mine.value, example];
        comment.value = remark(answer, wordId, before) ?? "Gemerkt.";
      }
    };
    if (running.value) void loop();
    return () => { wanted = false; };
  }, [running.value, wordId]);
  useEffect(() => () => echo.stop(), []);

  if (word === undefined) return null;
  const count = family.examplesOf(wordId).length;
  const next = family.words.value.filter((one) => !one.hidden && one.id !== wordId && family.examplesOf(one.id).length === 0);
  const suggested = ["mehr", "mama", "hilfe", "essen", "fertig"].map((id) => next.find((one) => one.id === id)).find((one) => one !== undefined) ?? next[0];
  const leave = (to: typeof screen.value): void => { running.value = false; echo.stop(); screen.value = to; };
  const mirror = running.value && echo.stream.value !== null && echo.eyes.value;
  return (
    <main class="sheet teach">
      <header class="sheet-top"><button type="button" class="round" onClick={() => leave({ at: "word", wordId })} aria-label="Zurück zum Wort"><Icon.Back /></button><h1>„{word.label}“ beibringen</h1></header>
      <div class="teach-stage" data-running={running.value} data-heard={echo.hearing.value} data-seen={echo.hands.value > 0}>
        {mirror ? <Mirror stream={echo.stream.value} mirrored={settings?.camera !== "environment"} /> : demo !== undefined && !running.value ? <video src={demo} autoPlay loop muted playsInline /> : null}
        <div class="teach-word"><WordPicture word={word} /></div>
      </div>
      {running.value && <><Waves /><Senses /></>}
      <ol class="takes" aria-label={`${count} Beispiele`}>
        {Array.from({ length: Math.max(ENOUGH, mine.value.length) }, (_, i) => {
          const take = mine.value[i];
          return <li key={i} data-filled={take !== undefined}>{take === undefined ? i + 1 : <><span>{take.sound !== undefined && <Icon.Ear />}{take.sign !== undefined && <Icon.Hand />}</span>
            <button type="button" aria-label={`Beispiel ${i + 1} verwerfen`} onClick={() => { void keep(family.forget(take.id)); mine.value = mine.value.filter((one) => one !== take); comment.value = ""; }}><Icon.Cross /></button></>}</li>;
        })}
      </ol>
      <p class="stage-text" role="status">{echo.problem.value ?? (running.value
        ? (echo.phase.value === "waking" ? "Einen Moment …" : comment.value !== "" ? comment.value : "Jetzt: sagen, zeigen oder beides. So wie immer.")
        : count >= ENOUGH ? "Das reicht fürs Erste. Probiert es auf der Tafel aus." : `${family.child.value?.name ?? "Euer Kind"} sagt oder zeigt das Wort drei Mal, mit einer kleinen Pause dazwischen. Echo merkt selbst, wann es anfängt und aufhört.`)}</p>
      <div class="row">
        {running.value
          ? <button type="button" class="primary big" onClick={() => { running.value = false; echo.stop(); }}>Fertig</button>
          : <button type="button" class={mine.value.length >= ENOUGH ? "" : "primary big"} onClick={() => { echo.dismiss(); comment.value = ""; running.value = true; }}>{mine.value.length > 0 ? "Weiter" : "Los geht’s"}</button>}
        {!running.value && mine.value.length > 0 && <button type="button" class="primary big" onClick={() => leave({ at: "home" })}>Ausprobieren</button>}
        {!running.value && mine.value.length >= ENOUGH && suggested !== undefined && <button type="button" onClick={() => { mine.value = []; comment.value = ""; leave({ at: "teach", wordId: suggested.id }); }}>Nächstes: „{suggested.label}“</button>}
        <button type="button" onClick={() => void speakOut(word.say)}><Icon.Speaker />Vorsprechen</button>
      </div>
    </main>
  );
}

async function keepTake(wordId: string, answer: Answer): Promise<Example | null> {
  let example: Example | null = null;
  await keep((async () => {
    const { sound, sign, voice } = answer.attempt;
    example = await family.learn(wordId, { ...(sound === undefined ? {} : { sound }), ...(sign === undefined ? {} : { sign }) }, "taught");
    if (family.child.value?.settings.keepVoice === true && voice !== undefined) await family.setMedia("voice", wordId, voice);
  })());
  return example;
}
