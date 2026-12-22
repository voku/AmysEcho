import { useSignal } from "@preact/signals";
import { PAGES } from "../data/vocabulary.ts";
import * as Icon from "./icons.tsx";
import { WordPicture } from "./picture.tsx";
import { family, keep, page, screen, tell } from "./state.ts";
import { ENOUGH } from "./teach.tsx";

/** For parents: which words Echo knows, and the way to everything that can be changed. */
export function FamilyScreen() {
  const search = useSignal("");
  const fresh = useSignal("");
  const child = family.child.value;
  const examples = family.examples.value;
  const counts = new Map<string, { sound: number; sign: number }>();
  for (const example of examples) {
    const count = counts.get(example.wordId) ?? { sound: 0, sign: 0 };
    counts.set(example.wordId, { sound: count.sound + (example.sound === undefined ? 0 : 1), sign: count.sign + (example.sign === undefined ? 0 : 1) });
  }
  const wanted = search.value.trim().toLocaleLowerCase("de");
  const words = family.words.value.filter((word) => wanted === "" || word.label.toLocaleLowerCase("de").includes(wanted));
  const known = family.words.value.filter((word) => { const count = counts.get(word.id); return count !== undefined && Math.max(count.sound, count.sign) >= ENOUGH; }).length;
  const add = async (): Promise<void> => {
    const label = fresh.value.trim();
    if (label === "") return;
    if (await keep(family.addWord(label, page.value).then((word) => { screen.value = { at: "word", wordId: word.id }; }))) { fresh.value = ""; tell("Neues Wort angelegt."); }
  };
  return (
    <main class="sheet family">
      <header class="sheet-top"><button type="button" class="round" onClick={() => { screen.value = { at: "home" }; }} aria-label="Zurück zu den Bildern"><Icon.Back /></button><h1>Familie</h1></header>
      <nav class="doors">
        <button type="button" onClick={() => { screen.value = { at: "passport" }; }}><Icon.Talk /><b>So verstehst du mich</b><span>Für Menschen, die {child?.name ?? "euer Kind"} noch nicht kennen</span></button>
        <button type="button" onClick={() => { screen.value = { at: "settings" }; }}><Icon.Gear /><b>Einstellungen</b><span>Stimme, Kamera, Sicherung</span></button>
      </nav>
      <section>
        <h2>Wörter</h2>
        <p class="calm">{known === 0 ? "Echo kennt noch kein Wort. Tippt eines an und zeigt es Echo drei Mal." : `Echo kennt ${known === 1 ? "ein Wort" : `${known} Wörter`}. Tippt ein Wort an, um es beizubringen oder zu ändern.`}</p>
        <input class="search" type="search" placeholder="Wort suchen" aria-label="Wort suchen" value={search.value} onInput={(event) => { search.value = event.currentTarget.value; }} />
        {PAGES.map((group) => {
          const own = words.filter((word) => word.page === group.id);
          return own.length === 0 ? null : (
            <div key={group.id} class="group"><h3>{group.label}</h3>
              <ul class="words">{own.map((word) => {
                const count = counts.get(word.id);
                return <li key={word.id}><button type="button" data-hidden={word.hidden} onClick={() => { screen.value = { at: "word", wordId: word.id }; }}>
                  <WordPicture word={word} /><span class="word-name">{word.label}{word.hidden && <small>ausgeblendet</small>}</span>
                  <span class="counts">{count !== undefined && count.sound > 0 && <span data-enough={count.sound >= ENOUGH}><Icon.Ear /><b>{count.sound}</b><i class="unseen"> Mal gehört</i></span>}{count !== undefined && count.sign > 0 && <span data-enough={count.sign >= ENOUGH}><Icon.Hand /><b>{count.sign}</b><i class="unseen"> Mal gesehen</i></span>}</span>
                </button></li>;
              })}</ul></div>
          );
        })}
        {words.length === 0 && <p class="calm">Kein Wort gefunden.</p>}
        <form class="row add" onSubmit={(event) => { event.preventDefault(); void add(); }}>
          <input aria-label="Neues Wort" placeholder="Neues Wort, zum Beispiel Oma Inge" maxLength={40} value={fresh.value} onInput={(event) => { fresh.value = event.currentTarget.value; }} />
          <button type="submit" class="primary" disabled={fresh.value.trim() === ""}><Icon.Plus />Anlegen</button>
        </form>
      </section>
    </main>
  );
}
