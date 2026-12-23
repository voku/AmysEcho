import { useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { lastSaved } from "./backup.tsx";
import { calledName } from "../data/family.ts";
import type { Word } from "../data/types.ts";
import { PAGES } from "../data/vocabulary.ts";
import * as Icon from "./icons.tsx";
import { WordPicture } from "./picture.tsx";
import { echo, family, keep, screen, storageKept } from "./state.ts";
import { ENOUGH } from "./teach.tsx";

const DAY = 86_400_000;

/** The examples exist only here. Said once there is something to lose, and until it is safe. */
function Safety() {
  const child = family.child.value!;
  const saved = lastSaved(child.id);
  const since = family.examples.value.filter((one) => one.at > (saved ?? 0));
  if (since.length < 3 || (saved !== null && Date.now() - saved < 14 * DAY)) return null;
  return (
    <section class="safety"><h2>{saved === null ? "Noch keine Sicherung" : `Letzte Sicherung: ${new Date(saved).toLocaleDateString("de-DE", { day: "numeric", month: "long" })}`}</h2>
      <p>Was Echo gelernt hat, steht nur auf diesem Gerät.{storageKept.value === false && " Der Browser darf es löschen, wenn der Platz knapp wird oder ihr Echo länger nicht öffnet. Legt Echo auf den Startbildschirm, dann ist es besser geschützt."}</p>
      <button type="button" onClick={() => { screen.value = { at: "settings" }; }}>Sicherung speichern</button></section>
  );
}

/** For parents: which words Echo knows, and the way to everything that can be changed. */
export function FamilyScreen() {
  const search = useSignal("");
  const fresh = useSignal("");
  const place = useSignal("eigene");
  const adding = useSignal(false);
  const child = family.child.value;
  const examples = family.examples.value;
  const counts = new Map<string, { sound: number; sign: number }>();
  for (const example of examples) {
    const count = counts.get(example.wordId) ?? { sound: 0, sign: 0 };
    counts.set(example.wordId, { sound: count.sound + (example.sound === undefined ? 0 : 1), sign: count.sign + (example.sign === undefined ? 0 : 1) });
  }
  useEffect(() => echo.review([...counts.keys()]), [examples]);
  const doubts = (wordId: string): string => {
    const fits = echo.fits.value.get(wordId) ?? [];
    const likes = fits.flatMap(({ like }) => (like === null || like === wordId ? [] : [like]));
    const other = likes.length * 3 >= fits.length ? family.word(likes[0] ?? "")?.label : undefined;
    if (other !== undefined) return `leicht zu verwechseln mit „${other}“`;
    return fits.filter(({ like }) => like !== wordId).length * 2 > fits.length ? "noch unsicher" : "";
  };
  const wanted = search.value.trim().toLocaleLowerCase("de");
  const words = family.words.value.filter((word) => wanted === "" || word.label.toLocaleLowerCase("de").includes(wanted));
  const known = family.words.value.filter((word) => { const count = counts.get(word.id); return count !== undefined && Math.max(count.sound, count.sign) >= ENOUGH; }).length;
  const add = async (): Promise<void> => {
    const label = fresh.value.trim();
    if (label === "") return;
    await keep(family.addWord(label, place.value).then((word) => { screen.value = { at: "word", wordId: word.id }; }));
  };
  const list = (some: readonly Word[]) => (
    <ul class="words">{some.map((word) => {
      const count = counts.get(word.id);
      return <li key={word.id}><button type="button" data-hidden={word.hidden} onClick={() => { screen.value = { at: "word", wordId: word.id }; }}>
        <WordPicture word={word} /><span class="word-name">{word.label}{word.hidden && <small>ausgeblendet</small>}{count !== undefined && doubts(word.id) !== "" && <small class="odd">{doubts(word.id)}</small>}</span>
        <span class="counts">{count !== undefined && count.sound > 0 && <span data-enough={count.sound >= ENOUGH}><Icon.Ear /><b>{count.sound}</b><i class="unseen"> Mal gehört</i></span>}{count !== undefined && count.sign > 0 && <span data-enough={count.sign >= ENOUGH}><Icon.Hand /><b>{count.sign}</b><i class="unseen"> Mal gesehen</i></span>}</span>
      </button></li>;
    })}</ul>
  );
  return (
    <main class="sheet family">
      <header class="sheet-top"><button type="button" class="round" onClick={() => { screen.value = { at: "home" }; }} aria-label="Zurück zu den Bildern"><Icon.Back /></button><h1>Familie</h1></header>
      <nav class="doors">
        <button type="button" onClick={() => { screen.value = { at: "passport" }; }}><Icon.Talk /><b>So verstehst du mich</b><span>Für Menschen, die {calledName(child)} noch nicht kennen</span></button>
        <button type="button" onClick={() => { screen.value = { at: "settings" }; }}><Icon.Gear /><b>Einstellungen</b><span>Stimme, Kamera, Sicherung</span></button>
      </nav>
      <Safety />
      <section>
        <h2>Wörter</h2>
        <p class="calm">{known === 0 ? "Echo hat noch kein Wort gelernt. Tippt eines an und zeigt es Echo drei Mal." : `Echo hat Beispiele für ${known === 1 ? "ein Wort" : `${known} Wörter`}. Tippt ein Wort an, um es beizubringen oder zu ändern.`}</p>
        <input class="search" type="search" placeholder="Wort suchen" aria-label="Wort suchen" value={search.value} onInput={(event) => { search.value = event.currentTarget.value; }} />
        {adding.value
          ? <form class="inset" onSubmit={(event) => { event.preventDefault(); void add(); }}>
            <label>Neues Wort<input placeholder="zum Beispiel: Oma Inge" maxLength={40} value={fresh.value} onInput={(event) => { fresh.value = event.currentTarget.value; }} /></label>
            <label>Auf welcher Seite<select value={place.value} onChange={(event) => { place.value = event.currentTarget.value; }}>{PAGES.map((group) => <option key={group.id} value={group.id}>{group.label}</option>)}</select></label>
            <div class="row"><button type="submit" class="primary" disabled={fresh.value.trim() === ""}>Anlegen</button><button type="button" onClick={() => { adding.value = false; }}>Abbrechen</button></div>
          </form>
          : <button type="button" onClick={() => { adding.value = true; fresh.value = search.value.trim(); }}><Icon.Plus />Neues Wort</button>}
        {words.some((word) => counts.has(word.id)) && <div class="group"><h3>Das kennt Echo schon</h3>{list(words.filter((word) => counts.has(word.id)))}</div>}
        {PAGES.map((group) => {
          const rest = words.filter((word) => word.page === group.id && !counts.has(word.id));
          return rest.length === 0 ? null : <details key={group.id} class="group" open={wanted !== "" || group.id === PAGES[0]!.id}><summary>{group.label}<small>{rest.length === 1 ? "ein Wort" : `${rest.length} Wörter`}</small><Icon.Back /></summary>{list(rest)}</details>;
        })}
        {words.length === 0 && <p class="calm">Kein Wort gefunden.</p>}
      </section>
    </main>
  );
}
