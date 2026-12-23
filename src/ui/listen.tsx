import { useEffect, useRef } from "preact/hooks";
import { SURE_FROM } from "../mind/decide.ts";
import * as Icon from "./icons.tsx";
import { Mirror, WordPicture } from "./picture.tsx";
import { askAbout, chooseAndGoOn, echo, family, learnFrom } from "./state.ts";

/** Bars that follow her voice, so that she sees she is heard. */
export function Waves() {
  const levels = echo.levels.value;
  return (
    <div class="waves" aria-hidden="true" data-speaking={echo.hearing.value}>
      {levels.map((level, i) => <i key={i} style={{ transform: `scaleY(${(0.08 + 0.92 * level).toFixed(2)})` }} />)}
    </div>
  );
}

export function Senses() {
  const settings = family.child.value?.settings;
  return (
    <p class="senses">
      {settings?.ears !== false && echo.ears.value && <span data-on={echo.hearing.value}><Icon.Ear /><b class="unseen">{echo.hearing.value ? "Ich höre etwas" : "Still"}</b></span>}
      {settings?.eyes !== false && echo.eyes.value && <span data-on={echo.hands.value > 0}><Icon.Hand /><b class="unseen">{echo.hands.value > 0 ? "Ich sehe eine Hand" : "Keine Hand"}</b></span>}
    </p>
  );
}

/** What stands between a tap on Echo and a word: she speaks or signs, Echo offers, she decides. */
export function Listening() {
  const answer = echo.answer.value;
  const problem = echo.problem.value;
  const settings = family.child.value?.settings;
  const phase = echo.phase.value;

  useEffect(() => {
    if (answer === null) return;
    if (answer.verdict.kind === "unknown") {
      // Nobody has to press a button to get on: the board comes back and asks.
      askAbout(answer.other);
      echo.dismiss();
    } else if (answer.verdict.kind === "sure" && settings?.speakWhenSure === true) {
      // Spoken unasked, so it is not taken as an example: nobody has said that it is right.
      take(answer.verdict.guesses[0]!.wordId);
    }
    // For people who do not see the screen: the question is read out, and the pictures come next.
    question.current?.focus({ preventScroll: true });
  }, [answer]);
  const question = useRef<HTMLParagraphElement>(null);
  const take = (wordId: string): void => { echo.dismiss(); chooseAndGoOn(wordId); };

  if (problem !== null) {
    return (
      <section class="stage" role="alert">
        <p class="stage-text">{problem}</p>
        <div class="row"><button type="button" class="primary" onClick={() => echo.dismiss()}>Zu den Bildern</button><button type="button" onClick={() => void echo.listen()}>Noch mal</button></div>
      </section>
    );
  }
  if (answer !== null && answer.verdict.kind !== "unknown") {
    const guesses = answer.verdict.guesses.flatMap((guess) => { const word = family.word(guess.wordId); return word === undefined ? [] : [{ guess, word }]; });
    const alone = answer.verdict.kind === "sure";
    const shown = alone ? guesses.slice(0, 1) : guesses;
    return (
      <section class="stage offers" data-count={shown.length} aria-label="Meinst du das?">
        <p class="stage-text" ref={question} tabIndex={-1}>{shown.length === 1 ? "Meinst du das?" : "Welches meinst du?"}<span class="unseen"> {shown.map(({ word }) => word.label).join(", ")}</span></p>
        <div class="cards">
          {shown.map(({ word, guess }) => (
            <button type="button" key={word.id} class="card" data-sure={guess.chance >= SURE_FROM} data-word={word.id} onClick={() => { take(word.id); void learnFrom(word.id, answer.attempt, guess); }}>
              <WordPicture word={word} /><span>{word.label}</span>
            </button>
          ))}
        </div>
        <div class="row">
          <button type="button" onClick={() => { askAbout(answer.other); echo.dismiss(); }}>Etwas anderes</button>
          <button type="button" onClick={() => void echo.listen()}><Icon.Turn />Noch mal</button>
        </div>
      </section>
    );
  }
  const mirror = settings?.eyes !== false && settings?.mirror !== false && echo.stream.value !== null && echo.eyes.value;
  return (
    <section class="stage listening" data-phase={phase} data-mirror={mirror} aria-label="Echo hört und schaut zu">
      <div class="window" data-heard={echo.hearing.value} data-seen={echo.hands.value > 0}>
        {mirror ? <Mirror stream={echo.stream.value} mirrored={settings?.camera !== "environment"} /> : <Icon.EchoSign />}
      </div>
      <Waves />
      <p class="stage-text" role="status">{phase === "waking" ? "Einen Moment …" : phase === "comparing" || echo.behind.value ? "Ich überlege …" : echo.eyes.value && echo.ears.value ? "Sag es oder zeig es." : echo.eyes.value ? "Zeig es mir." : "Sag es mir."}</p>
      {phase === "listening" && echo.still.value && <p class="calm">{echo.ears.value ? "Ich höre noch nichts. Geht etwas näher heran." : "Ich sehe noch keine Bewegung. Geht etwas weiter weg."}</p>}
      {phase === "listening" && echo.seesSoon.value && <p class="calm">Gebärden kommen gleich dazu.</p>}
      {phase === "listening" && settings?.eyes !== false && echo.blind.value && <p class="calm">Gebärden sehe ich auf diesem Gerät gerade nicht.</p>}
      <Senses />
    </section>
  );
}
