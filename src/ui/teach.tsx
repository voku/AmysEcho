import { useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { calledName, thrownAway, type Learnt } from "../data/family.ts";
import type { Example } from "../data/types.ts";
import type { Answer } from "../live/echo.ts";
import * as Icon from "./icons.tsx";
import { Senses, Waves } from "./listen.tsx";
import { Mirror, useBlobUrl, WordPicture } from "./picture.tsx";
import { echo, family, keep, screen, speakOut } from "./state.ts";

/** So many examples of a word are taken in one go. */
export const ENOUGH = 3;
/** Good words to begin with: short, needed often, and unlike each other. */
const FIRST = ["trinken", "mama", "mehr", "eis", "ball", "hilfe", "essen", "fertig"];

/** What Echo thinks of a take, compared with what it knew before. Null when there is nothing to say. */
function remark(answer: Answer, wordId: string, before: number): string | null {
  const { verdict } = answer;
  if (verdict.kind === "unknown") return before === 0 ? null : "Gemerkt. Das war anders als vorher; das ist in Ordnung, wenn es so vorkommt.";
  const first = verdict.guesses[0]!;
  if (first.wordId === wordId) return "Gemerkt. Das hätte Echo schon erkannt.";
  const other = family.word(first.wordId)?.label;
  return other === undefined ? null : `Gemerkt. Achtung: Das ähnelt „${other}“. Echo kann die beiden verwechseln.`;
}

/** How she says and shows it, for people who do not know her. Asked while everybody still has it in the ear. */
function Describe({ wordId, heard, seen }: { readonly wordId: string; readonly heard: boolean; readonly seen: boolean }) {
  const word = family.word(wordId);
  const name = calledName(family.child.value);
  if (word === undefined) return null;
  return (
    <section class="describe fields"><h2>Für Menschen, die {name} noch nicht kennen</h2>
      {heard && <label>So klingt es<input value={word.soundsLike} maxLength={80} placeholder="zum Beispiel: tinte" onChange={(event) => void keep(family.saveWord(wordId, { soundsLike: event.currentTarget.value }))} /></label>}
      {seen && <label>So sieht die Gebärde aus<input value={word.signNote} maxLength={200} placeholder="zum Beispiel: Daumen zum Mund kippen" onChange={(event) => void keep(family.saveWord(wordId, { signNote: event.currentTarget.value }))} /></label>}
    </section>
  );
}

/** She says or signs the word a few times. Each take is found by itself: nobody counts down, nobody presses a button. */
export function Teach({ wordId }: { readonly wordId: string }) {
  const word = family.word(wordId);
  const running = useSignal(false);
  const comment = useSignal("");
  const mine = useSignal<readonly Example[]>([]);
  const wanted = useSignal(ENOUGH);
  /** Her voice in the takes of this round, and the sample from before: what others will hear must not come from a take that was thrown away. */
  const voices = useRef(new Map<string, Blob>());
  const sample = useRef(family.media("voice", wordId)?.blob ?? null);
  /** The older examples each take of this round has pushed out. */
  const replaced = useRef(new Map<string, readonly Example[]>());
  const demo = useBlobUrl(family.media("demo", wordId)?.blob);
  const child = family.child.value;
  const name = calledName(child);

  useEffect(() => {
    let here = true;
    const loop = async (): Promise<void> => {
      while (here && running.value) {
        const answer = await echo.next(wordId);
        if (!here || !running.value) return;
        if (answer === null) { running.value = false; return; }
        const before = family.examplesOf(wordId).length;
        const learnt = await keepTake(wordId, answer);
        if (learnt === null) continue;
        const { example } = learnt;
        replaced.current.set(example.id, learnt.replaced);
        if (child?.settings.keepVoice === true && answer.attempt.voice !== undefined) {
          voices.current.set(example.id, answer.attempt.voice);
          await keep(family.setMedia("voice", wordId, answer.attempt.voice));
        }
        mine.value = [...mine.value, example];
        comment.value = remark(answer, wordId, before) ?? "Gemerkt.";
        // Enough for now. Going on would turn "Super!" and the next sentence into examples as well.
        if (mine.value.length >= wanted.value) { running.value = false; echo.stop(); echo.review([wordId]); }
      }
    };
    if (running.value) void loop();
    return () => { here = false; };
  }, [running.value, wordId]);
  useEffect(() => () => echo.dismiss(), []);

  if (word === undefined) return null;
  const count = family.examplesOf(wordId).length;
  const done = !running.value && mine.value.length >= ENOUGH;
  const odd = done ? new Set((echo.fits.value.get(wordId) ?? []).filter((fit) => fit.like !== wordId).map((fit) => fit.id)) : new Set<string>();
  const oddOnes = mine.value.flatMap((take, i) => (odd.has(take.id) ? [i + 1] : []));
  const like = (echo.fits.value.get(wordId) ?? []).flatMap((fit) => (odd.has(fit.id) && fit.like !== null ? [family.word(fit.like)?.label ?? ""] : []))[0];
  const verdict = oddOnes.length === 0 ? "Das reicht fürs Erste."
    : like !== undefined ? `Bei ${name} ist das sehr ähnlich wie „${like}“. Echo fragt dann nach, welches gemeint ist.`
      : oddOnes.length === 1 ? `Beispiel ${oddOnes[0]} ist anders als die übrigen. War das ${name}? Wenn nicht, löscht es mit dem Kreuz.`
        : `Die Beispiele sind sehr verschieden. Löscht mit dem Kreuz, was nicht ${name} war, oder sammelt noch ein paar.`;
  const open = FIRST.flatMap((id) => { const one = family.word(id); return one === undefined || one.hidden || id === wordId || family.examplesOf(id).length > 0 ? [] : [one]; });
  const leave = (to: typeof screen.value): void => { running.value = false; echo.dismiss(); screen.value = to; };
  const drop = (take: Example): void => {
    void keep(family.unlearn(thrownAway(replaced.current, take))).then(() => { if (!running.value) echo.review([wordId]); });
    mine.value = mine.value.filter((one) => one !== take);
    if (voices.current.delete(take.id)) void keep(family.setMedia("voice", wordId, [...voices.current.values()].at(-1) ?? sample.current));
    comment.value = "Gelöscht.";
  };
  const start = (): void => {
    echo.dismiss();
    comment.value = "";
    wanted.value = mine.value.length < ENOUGH ? ENOUGH : mine.value.length + ENOUGH;
    running.value = true;
  };
  const mirror = running.value && echo.stream.value !== null && echo.eyes.value;
  const text = echo.problem.value ?? (running.value
    ? echo.phase.value === "waking" ? "Einen Moment …" : comment.value !== "" ? comment.value : `Jetzt ist nur ${name} dran: sagen, zeigen oder beides. Alles, was Echo hört, zählt.`
    : done
      ? verdict
      : `${name} sagt oder zeigt das Wort drei Mal, mit einer kleinen Pause dazwischen. Echo merkt selbst, wann es anfängt und aufhört.`);
  return (
    <main class="sheet teach">
      <header class="sheet-top"><button type="button" class="round" onClick={() => leave({ at: "word", wordId })} aria-label="Zurück zum Wort"><Icon.Back /></button><h1>„{word.label}“ beibringen</h1></header>
      <div class="teach-stage" data-running={running.value} data-heard={echo.hearing.value} data-seen={echo.hands.value > 0}>
        {mirror ? <Mirror stream={echo.stream.value} mirrored={child?.settings.camera !== "environment"} /> : demo !== undefined && !running.value ? <video src={demo} autoPlay loop muted playsInline /> : null}
        <div class="teach-word"><WordPicture word={word} /></div>
      </div>
      {running.value && <><Waves /><Senses /></>}
      <ol class="takes" aria-label={`${count} Beispiele`}>
        {Array.from({ length: Math.max(running.value ? wanted.value : ENOUGH, mine.value.length) }, (_, i) => {
          const take = mine.value[i];
          return <li key={i} data-filled={take !== undefined} data-odd={take !== undefined && odd.has(take.id)}>{take === undefined ? i + 1 : <><span>{take.sound !== undefined && <Icon.Ear />}{take.sign !== undefined && <Icon.Hand />}</span>
            {!running.value && <button type="button" aria-label={`Beispiel ${i + 1} verwerfen`} onClick={() => drop(take)}><Icon.Cross /></button>}</>}</li>;
        })}
      </ol>
      <p class="stage-text" role="status">{text}</p>
      {running.value && echo.seesSoon.value && <p class="calm">Gebärden kommen gleich dazu. Echo lädt noch.</p>}
      {running.value && child?.settings.eyes !== false && echo.blind.value && <p class="calm">Gebärden sieht Echo auf diesem Gerät gerade nicht, es hört nur zu. Für Gebärden braucht ein iPhone oder iPad mindestens iOS 17.</p>}
      <div class="row">
        {running.value ? <>
          {mine.value.length > 0 && <button type="button" class="big" onClick={() => drop(mine.value.at(-1)!)}>Das war nicht {name}</button>}
          <button type="button" class="primary big" onClick={() => { running.value = false; echo.stop(); }}>Fertig</button></> : <>
          <button type="button" class={done ? "" : "primary big"} onClick={start}>{mine.value.length > 0 ? "Weiter" : "Los geht’s"}</button>
          {mine.value.length > 0 && <button type="button" class="primary big" onClick={() => leave({ at: "home" })}>Ausprobieren</button>}
          {done && open[0] !== undefined && <button type="button" onClick={() => leave({ at: "teach", wordId: open[0]!.id })}>Nächstes: „{open[0].label}“</button>}
          <button type="button" onClick={() => void speakOut(word.say)}><Icon.Speaker />Vorsprechen</button></>}
      </div>
      {done && <Describe wordId={wordId} heard={mine.value.some((take) => take.sound !== undefined)} seen={mine.value.some((take) => take.sign !== undefined)} />}
      {!running.value && count === 0 && open.length > 0 && <section class="instead"><h2>Lieber mit einem anderen Wort anfangen?</h2>
        <div class="row">{open.slice(0, 5).map((one) => <button type="button" key={one.id} class="card" onClick={() => leave({ at: "teach", wordId: one.id })}><WordPicture word={one} /><span>{one.label}</span></button>)}</div></section>}
    </main>
  );
}

async function keepTake(wordId: string, answer: Answer): Promise<Learnt | null> {
  let learnt: Learnt | null = null;
  await keep((async () => {
    const { voice: _, ...traces } = answer.attempt;
    learnt = await family.learn(wordId, traces, "taught");
  })());
  return learnt;
}
