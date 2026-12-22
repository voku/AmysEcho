import { useSignal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { useEffect, useRef } from "preact/hooks";
import type { Word } from "../data/types.ts";
import { PAGES, PAGE_SLOTS } from "../data/vocabulary.ts";
import { hush } from "../live/voice.ts";
import { EMPTY, spoken } from "../mind/message.ts";
import * as Icon from "./icons.tsx";
import { Listening } from "./listen.tsx";
import { LibraryPicture, WordPicture } from "./picture.tsx";
import { choose, echo, family, learnFrom, message, page, puzzle, screen, speakOut, storageLost, tell, wordsOf } from "./state.ts";

/** What she said so far. A tap says it again. */
function MessageBar() {
  const words = wordsOf(message.value.wordIds);
  const text = spoken(words);
  return (
    <header class="message" data-empty={words.length === 0}>
      <button type="button" class="message-say" disabled={words.length === 0} onClick={() => void speakOut(text)} aria-label={words.length === 0 ? "Noch nichts gesagt" : `Noch einmal sagen: ${text}`}>
        {words.length === 0
          ? <span class="message-hint">Tippe ein Bild an oder auf den großen Knopf.</span>
          : <><span class="message-pictures">{words.map((word, i) => <WordPicture key={`${word.id}${i}`} word={word} />)}</span><span class="message-text" aria-live="polite">{text}</span><Icon.Speaker /></>}
      </button>
      {words.length > 0 && <>
        <button type="button" class="round" onClick={() => { screen.value = { at: "show" }; }} aria-label="Groß zeigen"><Icon.Expand /></button>
        <button type="button" class="round" onClick={() => { hush(); message.value = EMPTY; }} aria-label="Leeren"><Icon.Cross /></button>
      </>}
    </header>
  );
}

function Tile({ word }: { readonly word: Word }) {
  const last = message.value.wordIds.at(-1) === word.id;
  const pick = (): void => {
    const attempt = puzzle.value;
    puzzle.value = null;
    choose(word.id);
    if (attempt !== null) {
      void learnFrom(word.id, attempt);
      if (family.child.value?.settings.learnDaily === true) tell(`Gemerkt: So sagt oder zeigt ${family.child.value.name} „${word.label}“.`);
    }
  };
  return (
    <button type="button" class="tile" data-word={word.id} data-last={last} style={{ gridColumn: String((word.slot % 3) + 1), gridRow: String(Math.floor(word.slot / 3) + 1) }} onClick={pick}>
      <WordPicture word={word} />
      <span class="tile-label">{word.label}</span>
    </button>
  );
}

function Board() {
  const here = PAGES.find((one) => one.id === page.value) ?? PAGES[0]!;
  const words = family.words.value.filter((word) => word.page === here.id && !word.hidden);
  const rows = Math.max(PAGE_SLOTS / 3, ...words.map((word) => Math.floor(word.slot / 3) + 1));
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.scrollTo(0, 0); }, [here.id]);
  return (
    <div class="board" data-colour={here.colour} ref={box}>
      <div class="tiles" style={{ gridTemplateRows: `repeat(${rows}, minmax(var(--tile-min), 1fr))` }} data-more={rows > PAGE_SLOTS / 3}>
        {words.map((word) => <Tile key={word.id} word={word} />)}
      </div>
    </div>
  );
}

function Pages() {
  const child = family.child.value;
  const shown = PAGES.filter((one) => child === null || child.pages.includes(one.id));
  return (
    <nav class="pages" aria-label="Seiten">
      {shown.map((one) => (
        <button type="button" key={one.id} class="page" data-colour={one.colour} aria-current={one.id === page.value ? "page" : undefined} onClick={() => { page.value = one.id; }}>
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
  return (
    <main class="home" data-listening={busy}>
      <h1 class="unseen">Amy's Echo</h1>
      <MessageBar />
      {busy ? <Listening /> : <>
        {puzzle.value !== null && (
          <p class="puzzle" role="status"><span>Was war das? Tippe auf das richtige Bild.</span>
            <button type="button" class="round small" onClick={() => { puzzle.value = null; }} aria-label="Egal"><Icon.Cross /></button></p>
        )}
        {storageLost.value && <p class="puzzle" role="status">Dieses Gerät speichert gerade nichts. Die Bilder sprechen trotzdem.</p>}
        <Board />
        <Pages />
      </>}
      <footer class="dock">
        <HoldButton label="Für die Familie" onHeld={() => { echo.stop(); screen.value = { at: "family" }; }}><Icon.Family /></HoldButton>
        {senses && (
          <button type="button" class="echo-button" data-phase={phase} onClick={() => { if (phase === "rest") void echo.listen(); else echo.stop(); }} aria-label={phase === "rest" ? "Echo, hör und schau zu" : "Aufhören"}>
            {phase === "rest" ? <Icon.EchoSign /> : <Icon.Cross />}
          </button>
        )}
        <button type="button" class="round" onClick={() => { screen.value = { at: "passport" }; }} aria-label="So verstehst du mich"><Icon.Talk /></button>
      </footer>
    </main>
  );
}
