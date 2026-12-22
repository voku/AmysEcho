import { useSignal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { useEffect } from "preact/hooks";
import { OLD_DATABASE } from "../data/drawer.ts";
import { cleanText, NAME_LENGTH } from "../data/family.ts";
import type { Settings } from "../data/types.ts";
import { PAGES } from "../data/vocabulary.ts";
import { offline, storeHands } from "../live/offline.ts";
import { germanVoices, onApple, pickVoice } from "../live/voice.ts";
import { lastSaved, OpenBackup, SaveBackup } from "./backup.tsx";
import * as Icon from "./icons.tsx";
import { Senses, Waves } from "./listen.tsx";
import { Mirror, paintPeople } from "./picture.tsx";
import { echo, family, keep, remember, screen, speakOut, tell } from "./state.ts";
import { Looks } from "./welcome.tsx";

type Switches = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings];

function Switch({ name, children }: { readonly name: Switches; readonly children: ComponentChildren }) {
  const settings = family.child.value?.settings;
  return <label class="switch"><input type="checkbox" checked={settings?.[name] === true} onChange={(event) => void keep(family.change({ settings: { [name]: event.currentTarget.checked } }))} /><span>{children}</span></label>;
}

function VoiceSettings() {
  const settings = family.child.value!.settings;
  const voices = germanVoices.value;
  const used = pickVoice(voices, settings.voice);
  return (
    <section><h2>Stimme</h2>
      {voices.length === 0
        ? <p class="warn">Dieses Gerät hat keine deutsche Stimme. Ihr könnt sie in den Einstellungen des Geräts laden, meist unter „Bedienungshilfen“ und „Sprachausgabe“. Bis dahin zeigt Echo die Wörter groß an.</p>
        : <>{used === "none" && <p class="warn">Die deutschen Stimmen dieses Geräts brauchen Internet: Jeder Satz wird dafür an den Anbieter der Stimme geschickt. Wählt eine aus, wenn das für euch in Ordnung ist. Bis dahin zeigt Echo die Wörter groß an.</p>}
          <label>Diese Stimme spricht<select value={typeof used === "string" ? "" : used.voiceURI} onChange={(event) => void keep(family.change({ settings: { voice: event.currentTarget.value } }))}>{used === "none" && <option value="">Bitte auswählen</option>}{(used === "device" || onApple()) && <option value="">Standardstimme des Geräts</option>}{voices.map((voice) => <option key={voice.voiceURI} value={voice.voiceURI}>{voice.name}{voice.localService ? "" : " (braucht Internet)"}</option>)}</select></label></>}
      <label>Tempo<input type="range" min="0.6" max="1.2" step="0.05" value={settings.rate} onChange={(event) => void keep(family.change({ settings: { rate: Number(event.currentTarget.value) } }))} /></label>
      <button type="button" onClick={() => void speakOut("Hallo! Ich möchte etwas trinken.")}><Icon.Speaker />Anhören</button>
      {onApple() && <p class="calm">Nichts zu hören? Schaltet am iPhone den Stummschalter aus und macht lauter.</p>}
    </section>
  );
}

function SenseSettings() {
  const settings = family.child.value!.settings;
  const dropping = useSignal(false);
  const samples = family.words.value.some((word) => family.media("voice", word.id) !== undefined);
  return (
    <section><h2>Hören und Sehen</h2>
      <Switch name="ears">Echo hört zu</Switch>
      <Switch name="eyes">Echo sieht Gebärden</Switch>
      {settings.eyes && <>
        <div class="choice" role="group" aria-label="Kamera"><button type="button" aria-pressed={settings.camera === "user"} onClick={() => void keep(family.change({ settings: { camera: "user" } }))}>Kamera vorne</button><button type="button" aria-pressed={settings.camera === "environment"} onClick={() => void keep(family.change({ settings: { camera: "environment" } }))}>Kamera hinten</button></div>
        <Switch name="mirror">Beim Zuschauen das Kamerabild zeigen</Switch></>}
      <Switch name="stayAwake">Nach jedem Wort gleich weiter zuhören. Wenn es eine Weile still ist, hört Echo von selbst auf.</Switch>
      <Switch name="speakWhenSure">Sofort sprechen, wenn Echo sich sicher ist. Sonst wird immer erst ein Bild angetippt.</Switch>
      <Switch name="learnDaily">Im Alltag dazulernen: Was ihr bestätigt, wird ein neues Beispiel</Switch>
      <Switch name="keepVoice">Kurze Stimmproben aufheben, damit andere sich einhören können. Sonst speichert Echo keine Aufnahmen.</Switch>
      {samples && (dropping.value
        ? <div class="row danger"><p>Alle Stimmproben löschen? Was Echo gelernt hat, bleibt.</p><button type="button" class="primary" onClick={() => { dropping.value = false; void keep(family.dropVoices()); }}>Löschen</button><button type="button" onClick={() => { dropping.value = false; }}>Behalten</button></div>
        : <button type="button" onClick={() => { dropping.value = true; }}><Icon.Bin />Alle Stimmproben löschen</button>)}
    </section>
  );
}

function voiceName(): string {
  const voice = pickVoice(germanVoices.value, family.child.value?.settings.voice ?? "");
  return voice === "none" ? "nur mit Internet" : voice === "device" ? "Standardstimme" : voice.name;
}

/** What this device can do, measured here and now: nobody has to believe a list of models. */
function DeviceCheck() {
  const running = useSignal(false);
  const report = echo.report.value;
  useEffect(() => () => { if (running.value) echo.stop(); }, []);
  return (
    <section><h2>Gerät prüfen</h2>
      {!running.value
        ? <><p class="calm">Zeigt, ob Mikrofon, Kamera und Stimme hier gut genug arbeiten. Sprecht etwas und bewegt eine Hand vor der Kamera.</p><button type="button" onClick={() => { running.value = true; storeHands(); echo.dismiss(); void echo.watch(); }}>Prüfen</button></>
        : <>
          <div class="window small">{echo.stream.value !== null && echo.eyes.value && <Mirror stream={echo.stream.value} mirrored={family.child.value?.settings.camera !== "environment"} />}</div>
          <Waves /><Senses />
          {echo.problem.value !== null && <p class="warn">{echo.problem.value}</p>}
          <ul class="report">
            <li data-good={echo.ears.value}>Mikrofon: {echo.ears.value ? "läuft" : "nicht verfügbar"}</li>
            <li data-good={report.frames >= 12}>Kamera: {report.frames === 0 ? "noch nichts gesehen" : `${Math.round(report.frames)} Bilder in der Sekunde${report.frames >= 12 ? "" : ", das ist zu langsam für schnelle Gebärden"}`}{report.engine === "" ? "" : ` (${report.engine})`}</li>
            <li data-good={germanVoices.value.length > 0}>Stimme: {germanVoices.value.length > 0 ? voiceName() : "keine deutsche Stimme"}</li>
            <li data-good={offline.value === "all"}>Ohne Internet: {offline.value === "all" ? "alles bereit" : offline.value === "board" ? "Bilder und Hören bereit, Gebärden werden noch geladen" : "noch nicht bereit, bitte einmal neu laden"}</li>
          </ul>
          <button type="button" onClick={() => { running.value = false; echo.stop(); }}>Fertig</button></>}
    </section>
  );
}

function Backup() {
  const saved = lastSaved(family.child.value!.id);
  return (
    <section><h2>Sicherung</h2>
      <p class="calm">Alles, was Echo gelernt hat, steht nur auf diesem Gerät. Eine Sicherung ist eine verschlüsselte Datei, mit der ihr auf ein anderes Gerät umziehen könnt. Ohne das Passwort kann sie niemand öffnen, auch ihr nicht.</p>
      <p>{saved === null ? "Hier wurde noch keine Sicherung gespeichert." : `Zuletzt gespeichert: ${new Date(saved).toLocaleDateString("de-DE", { day: "numeric", month: "long", year: "numeric" })}`}</p>
      <SaveBackup />
      <OpenBackup>Sicherung öffnen</OpenBackup>
    </section>
  );
}

/** Data of the first version of this app, which this one cannot read. It may name the child, so the family has to be able to delete it. */
function OldData() {
  const there = useSignal(false);
  useEffect(() => { void indexedDB.databases?.().then((all) => { there.value = all.some((one) => one.name === OLD_DATABASE); }).catch(() => undefined); }, []);
  const drop = (): void => {
    const request = indexedDB.deleteDatabase(OLD_DATABASE);
    request.onsuccess = () => { there.value = false; tell("Gelöscht."); };
    request.onerror = request.onblocked = () => tell("Das geht erst, wenn alle anderen Fenster von Echo geschlossen sind.");
  };
  return !there.value ? null : (
    <section><h2>Daten der ersten Version</h2><p>Auf diesem Gerät liegen noch Profile und Gesten aus der ersten Version von Amy’s Echo. Diese Version kann sie nicht lesen.</p>
      <button type="button" onClick={drop}><Icon.Bin />Alte Daten löschen</button></section>
  );
}

function Children() {
  const child = family.child.value!;
  const deleting = useSignal(false);
  const written = useSignal("");
  const turnTo = (id: string): void => { void keep(family.show(id)).then((done) => { if (!done) return; remember(id); const { skin, hair } = family.child.value!.settings; paintPeople(skin, hair); screen.value = { at: "home" }; }); };
  return (
    <section><h2>Kinder</h2>
      {family.children.value.length > 1 && <div class="choice" role="group" aria-label="Kind wählen">{family.children.value.map((one) => <button type="button" key={one.id} aria-pressed={one.id === child.id} onClick={() => turnTo(one.id)}>{one.name}</button>)}</div>}
      <div class="row"><button type="button" onClick={() => { screen.value = { at: "welcome" }; }}><Icon.Plus />Weiteres Kind</button><button type="button" onClick={() => { deleting.value = !deleting.value; written.value = ""; }}><Icon.Bin />{child.name} löschen</button></div>
      {deleting.value && <div class="danger"><label>Alle Wörter und Beispiele von {child.name} werden gelöscht. Zum Bestätigen den Namen eintippen:<input value={written.value} onInput={(event) => { written.value = event.currentTarget.value; }} /></label>
        <button type="button" class="primary" disabled={cleanText(written.value) !== child.name} onClick={() => { void keep(family.remove(child.id)).then((done) => { if (!done) return; deleting.value = false; screen.value = { at: "home" }; }); }}>Endgültig löschen</button></div>}
    </section>
  );
}

export function SettingsScreen() {
  const child = family.child.value;
  if (child === null) return null;
  return (
    <main class="sheet settings">
      <header class="sheet-top"><button type="button" class="round" onClick={() => { echo.stop(); screen.value = { at: "family" }; }} aria-label="Zurück zur Familie"><Icon.Back /></button><h1>Einstellungen</h1></header>
      <VoiceSettings />
      <SenseSettings />
      <section><h2>Bilder und Seiten</h2>
        <Looks skin={child.settings.skin} hair={child.settings.hair} onChange={(skin, hair) => { paintPeople(skin, hair); void keep(family.change({ settings: { skin, hair } })); }} />
        <div class="choice wrap" role="group" aria-label="Seiten auf der Tafel">{PAGES.map((one) => { const off = child.pagesOff.includes(one.id); return <button type="button" key={one.id} aria-pressed={!off} disabled={!off && one.id === "wichtig"} onClick={() => void keep(family.change({ pagesOff: off ? child.pagesOff.filter((id) => id !== one.id) : [...child.pagesOff, one.id] }))}>{one.label}</button>; })}</div>
      </section>
      <section class="fields"><h2>{child.name}</h2>
        <label>Name<input value={child.name} maxLength={NAME_LENGTH} onChange={(event) => { const name = cleanText(event.currentTarget.value, NAME_LENGTH); if (name === "") event.currentTarget.value = child.name; else void keep(family.change({ name })); }} /></label>
        <label>So stellt sich {child.name} vor <small>steht auf „So verstehst du mich“</small><textarea rows={5} maxLength={600} value={child.intro} onChange={(event) => void keep(family.change({ intro: cleanText(event.currentTarget.value, 600) }))} /></label>
      </section>
      <DeviceCheck />
      <Backup />
      <Children />
      <OldData />
      <section class="calm"><h2>Über Echo</h2><p>Amy’s Echo ist freie Software (MIT). Bilder: Fluent Emoji von Microsoft (MIT). Handerkennung: MediaPipe von Google (Apache 2.0). Klangvergleich: Speech Embedding von Google (Apache 2.0). Schrift: Nunito (OFL). <a href="./lizenzen.txt">Lizenzen</a></p>
        <p>Echo ist ein Hilfsmittel für den Alltag, keine Therapie und kein Medizinprodukt. Es kann sich irren. Bei Schmerzen und im Notfall verlasst euch nicht darauf.</p></section>
    </main>
  );
}
