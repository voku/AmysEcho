import { useSignal } from "@preact/signals";
import type { Word } from "../data/types.ts";
import { spoken } from "../mind/message.ts";
import * as Icon from "./icons.tsx";
import { LibraryPicture, useBlobUrl, WordPicture } from "./picture.tsx";
import { family, message, screen, speakOut, wordsOf } from "./state.ts";

/** Her message, large enough to be read across a counter; and two answers, so that the other person can ask back. */
export function Show() {
  const turned = useSignal(false);
  const words = wordsOf(message.value.wordIds);
  const text = spoken(words);
  return (
    <main class="show" data-turned={turned.value}>
      <div class="show-top">
        <button type="button" class="round" onClick={() => { screen.value = { at: "home" }; }} aria-label="Zurück zu den Bildern"><Icon.Back /></button>
        <button type="button" onClick={() => { turned.value = !turned.value; }}><Icon.Turn />Umdrehen</button>
      </div>
      <button type="button" class="show-message" data-count={words.length} onClick={() => void speakOut(text)} aria-label={`Noch einmal sagen: ${text}`}>
        <span class="show-pictures">{words.map((word, i) => <WordPicture key={`${word.id}${i}`} word={word} />)}</span>
        <span class="show-text">{text}</span>
      </button>
      <div class="show-answers">
        <p>Frag mich etwas. Ich antworte mit:</p>
        <button type="button" class="answer yes" onClick={() => void speakOut("Ja.")}><LibraryPicture name="ja" />Ja</button>
        <button type="button" class="answer no" onClick={() => void speakOut("Nein.")}><LibraryPicture name="nein" />Nein</button>
      </div>
    </main>
  );
}

function VoiceButton({ word }: { readonly word: Word }) {
  const url = useBlobUrl(family.media("voice", word.id)?.blob);
  return url === undefined ? null : (
    <button type="button" class="voice" onClick={() => { void new Audio(url).play().catch(() => undefined); }} aria-label={`So klingt „${word.label}“ bei mir`}><Icon.Play />So klingt es</button>
  );
}

function DemoClip({ word }: { readonly word: Word }) {
  const open = useSignal(false);
  const url = useBlobUrl(open.value ? family.media("demo", word.id)?.blob : undefined);
  if (family.media("demo", word.id) === undefined) return null;
  return url === undefined
    ? <button type="button" class="voice" onClick={() => { open.value = true; }}><Icon.Hand />Gebärde ansehen</button>
    : <video class="demo" src={url} autoPlay loop muted playsInline controls />;
}

/**
 * For people who do not know her yet. Listeners understand a person better
 * once they have heard a few of her words together with what they mean; that
 * is what this page is for (docs/product.md, "Listeners learn too").
 */
export function Passport() {
  const child = family.child.value;
  const taught = new Set(family.examples.value.map((example) => example.wordId));
  const known = family.words.value.filter((word) => !word.hidden && (word.soundsLike !== "" || word.signNote !== "" || taught.has(word.id) || family.media("voice", word.id) !== undefined || family.media("demo", word.id) !== undefined));
  const telling = known.filter((word) => word.soundsLike !== "" || word.signNote !== "" || family.media("voice", word.id) !== undefined || family.media("demo", word.id) !== undefined);
  return (
    <main class="sheet passport">
      <header class="sheet-top"><button type="button" class="round" onClick={() => { screen.value = { at: "home" }; }} aria-label="Zurück zu den Bildern"><Icon.Back /></button><h1>So verstehst du mich</h1>
        <button type="button" class="round no-print" onClick={() => window.print()} aria-label="Drucken"><Icon.Printer /></button></header>
      <section class="intro"><h2>Hallo, ich bin {child?.name ?? "da"}.</h2><p>{child?.intro}</p></section>
      {telling.length === 0
        ? <p class="calm">Hier stehen bald ihre Wörter: wie sie klingen und wie sie gezeigt werden. Die Familie trägt das bei jedem Wort ein.</p>
        : <ul class="lexicon">{telling.map((word) => (
          <li key={word.id}><WordPicture word={word} /><div><h3>{word.label}</h3>
            {word.soundsLike !== "" && <p><Icon.Ear />klingt wie „{word.soundsLike}“</p>}
            {word.signNote !== "" && <p><Icon.Hand />{word.signNote}</p>}
            <div class="row no-print"><VoiceButton word={word} /><DemoClip word={word} /></div></div></li>
        ))}</ul>}
    </main>
  );
}
