import { useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { NAME_LENGTH } from "../data/family.ts";
import { OpenBackup } from "./backup.tsx";
import { Back, EchoSign } from "./icons.tsx";
import { HAIRS, LibraryPicture, paintPeople, SKINS } from "./picture.tsx";
import { family, keep, remember, screen } from "./state.ts";

export function Looks({ skin, hair, onChange }: { readonly skin: number; readonly hair: number; readonly onChange: (skin: number, hair: number) => void }) {
  return (
    <div class="looks">
      <div class="looks-try"><LibraryPicture name="ich" /><LibraryPicture name="mehr" /></div>
      <div>
        <div class="swatches" role="group" aria-label="Hautfarbe">{SKINS.map(([colour], i) => <button type="button" key={colour} style={{ background: colour }} aria-pressed={skin === i} aria-label={`Hautfarbe ${i + 1}`} onClick={() => onChange(i, hair)} />)}</div>
        <div class="swatches" role="group" aria-label="Haarfarbe">{HAIRS.map(([colour], i) => <button type="button" key={colour} style={{ background: colour }} aria-pressed={hair === i} aria-label={`Haarfarbe ${i + 1}`} onClick={() => onChange(skin, i)} />)}</div>
      </div>
    </div>
  );
}

/** Safari deletes what a page has stored after a week without a visit, but not what an app on the home screen has stored. The two do not share it. */
const inSafariPage = (): boolean => "standalone" in navigator && navigator.standalone === false;

/** First start: a name, how the pictures look, and straight to the first word. */
export function Welcome() {
  const name = useSignal("");
  const skin = useSignal(1);
  const hair = useSignal(1);
  const learn = useSignal(true);
  const busy = useSignal(false);
  // Only tried on here; whoever goes back finds the pictures of their own child.
  useEffect(() => paintPeople(skin.value, hair.value), [skin.value, hair.value, family.child.value]);
  useEffect(() => () => { const settings = family.child.value?.settings; if (settings !== undefined) paintPeople(settings.skin, settings.hair); }, []);
  const begin = async (teach: boolean): Promise<void> => {
    if (busy.value) return;
    busy.value = true;
    const stored = await keep(family.create(name.value, { skin: skin.value, hair: hair.value, learnDaily: learn.value }).then((child) => remember(child.id)));
    busy.value = false;
    if (stored) screen.value = teach ? { at: "teach", wordId: "trinken" } : { at: "home" };
  };
  return (
    <main class="welcome">
      {family.child.value !== null && <button type="button" class="round" onClick={() => { screen.value = { at: "settings" }; }} aria-label="Zurück"><Back /></button>}
      <div class="welcome-sign"><EchoSign /></div>
      <h1>Echo lernt, was euer Kind meint, und sagt es klar weiter.</h1>
      <p>Ihr versteht euer Kind schon. Zeigt Echo ein paar Mal, wie ein Wort bei ihm klingt oder aussieht. Dann verstehen es auch andere.</p>
      {inSafariPage() && <p class="warn">Auf iPhone und iPad: Tippt zuerst auf „Teilen“ und „Zum Home-Bildschirm“ und öffnet Echo dort. Sonst löscht Safari alles, wenn ihr Echo eine Woche nicht benutzt.</p>}
      <form onSubmit={(event) => { event.preventDefault(); void begin(true); }}>
        <label for="name">Wie heißt euer Kind? <small>Ein Spitzname reicht.</small></label>
        <input id="name" value={name.value} maxLength={NAME_LENGTH} autocomplete="off" onInput={(event) => { name.value = event.currentTarget.value; }} />
        <p class="label">So sehen die Menschen auf den Bildern aus</p>
        <Looks skin={skin.value} hair={hair.value} onChange={(s, h) => { skin.value = s; hair.value = h; }} />
        <label class="switch"><input type="checkbox" checked={learn.value} onChange={(event) => { learn.value = event.currentTarget.checked; }} /><span>Echo darf im Alltag dazulernen: Was ihr bestätigt, merkt es sich als neues Beispiel.</span></label>
        <button type="submit" class="primary big" disabled={name.value.trim() === "" || busy.value}>Erstes Wort beibringen</button>
        <button type="button" disabled={name.value.trim() === "" || busy.value} onClick={() => void begin(false)}>Erst mal nur die Bilder</button>
      </form>
      {family.child.value === null && <div class="restore"><OpenBackup>Ich habe schon eine Sicherung</OpenBackup></div>}
      <p class="calm">Alles bleibt auf diesem Gerät. Echo merkt sich keine Videos und keine Tonaufnahmen, nur Zahlen: Klangmuster und Bewegungen der Hände.</p>
    </main>
  );
}
