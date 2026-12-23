import { useSignal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import type { Word } from "../data/types.ts";
import { PAGE_SLOTS } from "../data/vocabulary.ts";
import { allowSpeaking } from "../live/voice.ts";
import { spoken } from "../mind/message.ts";
import * as Icon from "./icons.tsx";
import { Listening } from "./listen.tsx";
import { LibraryPicture, WordPicture } from "./picture.tsx";
import { choose, chooseAndGoOn, clearMessage, dropPuzzle, echo, family, learnFrom, message, page, pageHere, pagesShown, puzzle, screen, speakOut, storageLost, tell, wordsOf } from "./state.ts";

/** Echo did not know it, so it asks. In the place of the message, so that no tile moves. */
function Question() {
  return (
    <header class="message question">
      <p role="status">Was war das? Tippe auf das richtige Bild.</p>
      <button type="button" class="round" onClick={dropPuzzle} aria-label="Egal"><Icon.Cross /></button>
    </header>
  );
}

/** What she said so far. A tap says it again. */
function MessageBar({ busy }: { readonly busy: boolean }) {
  const words = wordsOf(message.value.wordIds);
  const text = spoken(words);
  return (
    <header class="message" data-empty={words.length === 0}>
      <button type="button" class="message-say" disabled={words.length === 0} onClick={() => void speakOut(text)} aria-label={words.length === 0 ? "Noch nichts gesagt" : `Noch einmal sagen: ${text}`}>
        {words.length === 0
          ? <span class="message-hint" data-lost={storageLost.value}>{busy ? "" : storageLost.value ? "Dieses Gerät speichert gerade nichts. Die Bilder sprechen trotzdem." : "Tippe auf ein Bild oder auf den großen Knopf."}</span>
          : <><span class="message-pictures">{words.map((word, i) => <WordPicture key={`${word.id}${i}`} word={word} />)}</span><span class="message-text" aria-live="polite">{text}</span><Icon.Speaker /></>}
      </button>
      {words.length > 0 && <>
        <button type="button" class="round" onClick={() => { screen.value = { at: "show" }; }} aria-label="Groß zeigen"><Icon.Expand /></button>
        <button type="button" class="round" onClick={clearMessage} aria-label="Leeren"><Icon.Cross /></button>
      </>}
    </header>
  );
}

/**
 * Small hands tap twice. The second tap must not hit what has just come up
 * under the finger, nor cut off the word that the first one started.
 */
const TWICE_MS = 600;
let last = { what: "", at: Number.NEGATIVE_INFINITY };
function tooSoon(what: string): boolean {
  const now = performance.now();
  if (last.what === what && now - last.at < TWICE_MS) return true;
  last = { what, at: now };
  return false;
}

/** When the board came back from listening, to where an offered picture was a moment ago. */
let cameBack = Number.NEGATIVE_INFINITY;

function Tile({ word }: { readonly word: Word }) {
  const last = message.value.wordIds.at(-1) === word.id;
  const pick = (): void => {
    if (performance.now() - cameBack < TWICE_MS || tooSoon(word.id)) return;
    const attempt = puzzle.value;
    dropPuzzle();
    if (attempt === null) { void choose(word.id); return; }
    chooseAndGoOn(word.id);
    void learnFrom(word.id, attempt).then((learnt) => {
      // No button to take it back: it would lie on the pages, where her next tap goes. The cross next to the message does it.
      // A device without a voice shows her word large instead; there is no cross then.
      if (learnt !== null && screen.value.at === "home") tell(`Gemerkt für „${word.label}“. Falsch? Dann tippt auf das kleine Kreuz beim Satz.`);
    });
  };
  return (
    <button type="button" class="tile" data-word={word.id} data-last={last} style={{ gridColumn: String((word.slot % 3) + 1), gridRow: String(Math.floor(word.slot / 3) + 1) }} onClick={pick}>
      <WordPicture word={word} />
      <span class="tile-label">{word.label}</span>
    </button>
  );
}

function Board() {
  const here = pageHere();
  const words = family.words.value.filter((word) => word.page === here.id && !word.hidden);
  const more = words.some((word) => word.slot >= PAGE_SLOTS);
  const box = useRef<HTMLDivElement>(null);
  const further = useSignal(false);
  useEffect(() => { box.current?.scrollTo(0, 0); further.value = false; }, [here.id]);
  // Twelve tiles fill the board. Further ones lie below, and the twelve keep their size and place.
  return (
    <div class="board-frame" data-colour={here.colour}>
      <div class="board" ref={box} onScroll={(event) => { further.value = event.currentTarget.scrollTop > 20; }}>
        <div class="tiles">{words.map((word) => <Tile key={word.id} word={word} />)}</div>
      </div>
      {more && <button type="button" class="round small more" data-back={further.value} aria-label={further.value ? "Zurück nach oben" : "Weitere Bilder"} onClick={() => box.current?.scrollTo({ top: further.value ? 0 : box.current.scrollHeight, behavior: "smooth" })}><Icon.Back /></button>}
    </div>
  );
}

function Pages() {
  const shown = pagesShown();
  const here = pageHere();
  return (
    <nav class="pages" aria-label="Seiten" data-many={shown.length > 8} style={{ "--columns": String(Math.ceil(shown.length / 2)) }}>
      {shown.map((one) => (
        <button type="button" key={one.id} class="page" data-colour={one.colour} aria-current={one.id === here.id ? "page" : undefined} onClick={() => { page.value = one.id; }}>
          <LibraryPicture name={one.picture} /><span>{one.label}</span>
        </button>
      ))}
    </nav>
  );
}

export const HOLD_MS = 1500;

/** Opens only when held: a hurdle for small fingers, not a lock. */
function HoldButton({ label, onHeld, children }: { readonly label: string; readonly onHeld: () => void; readonly children: ComponentChildren }) {
  const holding = useSignal(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const start = (): void => {
    if (holding.value) return;
    holding.value = true;
    timer.current = setTimeout(() => { holding.value = false; onHeld(); }, HOLD_MS);
  };
  const stop = (short: boolean): void => {
    if (!holding.value) return;
    holding.value = false;
    clearTimeout(timer.current);
    if (short) tell("Für die Familie: gedrückt halten.");
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <button
      type="button" class="round hold" data-holding={holding.value} aria-label={`${label}: gedrückt halten`}
      onPointerDown={start} onPointerUp={() => stop(true)} onPointerLeave={() => stop(false)} onPointerCancel={() => stop(false)}
      onKeyDown={(event) => { if ((event.key === "Enter" || event.key === " ") && !event.repeat) start(); }} onKeyUp={() => stop(true)} onBlur={() => stop(false)}
      onContextMenu={(event) => event.preventDefault()}
    >{children}</button>
  );
}

export function Home() {
  const phase = echo.phase.value;
  const busy = phase !== "rest" || echo.answer.value !== null || echo.problem.value !== null;
  const settings = family.child.value?.settings;
  const senses = settings === undefined || settings.ears || settings.eyes;
  const wasBusy = useRef(false);
  useLayoutEffect(() => {
    if (wasBusy.current && !busy) cameBack = performance.now();
    wasBusy.current = busy;
  }, [busy]);
  const toggle = (): void => {
    if (tooSoon("echo")) return;
    if (phase !== "rest") { echo.stop(); return; }
    dropPuzzle();
    if (settings?.speakWhenSure === true) allowSpeaking();
    void echo.listen();
  };
  return (
    <main class="home" data-listening={busy}>
      <h1 class="unseen">Amy's Echo</h1>
      {puzzle.value !== null && !busy ? <Question /> : <MessageBar busy={busy} />}
      {busy ? <Listening /> : <>
        <Board />
        <Pages />
      </>}
      <footer class="dock">
        <HoldButton label="Für die Familie" onHeld={() => { echo.stop(); screen.value = { at: "family" }; }}><Icon.Family /></HoldButton>
        {senses && (
          <button type="button" class="echo-button" data-phase={phase} onClick={toggle} aria-label={phase === "rest" ? "Echo, hör und schau zu" : "Aufhören"}>
            {phase === "rest" ? <Icon.EchoSign /> : <Icon.Cross />}
          </button>
        )}
        <button type="button" class="round" onClick={() => { screen.value = { at: "passport" }; }} aria-label="So verstehst du mich"><Icon.Talk /></button>
      </footer>
    </main>
  );
}
