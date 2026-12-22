import { useSignal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { BackupError, backupName, LEAST_PASSWORD, openBackup, sealBackup } from "../data/backup.ts";
import { cleanText, NAME_LENGTH } from "../data/family.ts";
import type { Settings } from "../data/types.ts";
import { PAGES } from "../data/vocabulary.ts";
import { germanVoices, pickVoice } from "../live/voice.ts";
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
        : <label>Diese Stimme spricht<select value={used?.voiceURI ?? ""} onChange={(event) => void keep(family.change({ settings: { voice: event.currentTarget.value } }))}>{voices.map((voice) => <option key={voice.voiceURI} value={voice.voiceURI}>{voice.name}{voice.localService ? "" : " (braucht Internet)"}</option>)}</select></label>}
      <label>Tempo<input type="range" min="0.6" max="1.2" step="0.05" value={settings.rate} onChange={(event) => void keep(family.change({ settings: { rate: Number(event.currentTarget.value) } }))} /></label>
      <button type="button" onClick={() => void speakOut("Hallo! Ich möchte etwas trinken.")}><Icon.Speaker />Anhören</button>
    </section>
  );
}

function SenseSettings() {
  const settings = family.child.value!.settings;
  const samples = family.words.value.some((word) => family.media("voice", word.id) !== undefined);
  return (
    <section><h2>Hören und Sehen</h2>
      <Switch name="ears">Echo hört zu</Switch>
      <Switch name="eyes">Echo sieht Gebärden</Switch>
      {settings.eyes && <>
        <div class="choice" role="group" aria-label="Kamera"><button type="button" aria-pressed={settings.camera === "user"} onClick={() => void keep(family.change({ settings: { camera: "user" } }))}>Kamera vorne</button><button type="button" aria-pressed={settings.camera === "environment"} onClick={() => void keep(family.change({ settings: { camera: "environment" } }))}>Kamera hinten</button></div>
        <Switch name="mirror">Beim Zuschauen das Kamerabild zeigen</Switch></>}
      <Switch name="stayAwake">Nach jedem Wort weiter zuhören, bis jemand auf Stopp tippt</Switch>
      <Switch name="speakWhenSure">Sofort sprechen, wenn Echo sich sicher ist. Sonst wird immer erst ein Bild angetippt.</Switch>
      <Switch name="learnDaily">Im Alltag dazulernen: Was ihr bestätigt, wird ein neues Beispiel</Switch>
      <Switch name="keepVoice">Kurze Stimmproben aufheben, damit andere sich einhören können. Sonst speichert Echo keine Aufnahmen.</Switch>
      {samples && <button type="button" onClick={() => void keep(family.dropVoices())}><Icon.Bin />Alle Stimmproben löschen</button>}
    </section>
  );
}

/** What this device can do, measured here and now: nobody has to believe a list of models. */
function DeviceCheck() {
  const running = useSignal(false);
  const report = echo.report.value;
  useEffect(() => () => { if (running.value) echo.stop(); }, []);
  return (
    <section><h2>Gerät prüfen</h2>
      {!running.value
        ? <><p class="calm">Zeigt, ob Mikrofon, Kamera und Stimme hier gut genug arbeiten. Sprecht etwas und bewegt eine Hand vor der Kamera.</p><button type="button" onClick={() => { running.value = true; echo.dismiss(); void echo.watch(); }}>Prüfen</button></>
        : <>
          <div class="window small">{echo.stream.value !== null && echo.eyes.value && <Mirror stream={echo.stream.value} mirrored={family.child.value?.settings.camera !== "environment"} />}</div>
          <Waves /><Senses />
          {echo.problem.value !== null && <p class="warn">{echo.problem.value}</p>}
          <ul class="report">
            <li data-good={echo.ears.value}>Mikrofon: {echo.ears.value ? "läuft" : "nicht verfügbar"}</li>
            <li data-good={report.frames >= 12}>Kamera: {report.frames === 0 ? "noch nichts gesehen" : `${Math.round(report.frames)} Bilder in der Sekunde${report.frames >= 12 ? "" : ", das ist zu langsam für schnelle Gebärden"}`}{report.engine === "" ? "" : ` (${report.engine})`}</li>
            <li data-good={germanVoices.value.length > 0}>Stimme: {germanVoices.value.length > 0 ? pickVoice(germanVoices.value, family.child.value?.settings.voice ?? "")?.name ?? "nur mit Internet" : "keine deutsche Stimme"}</li>
            <li data-good={navigator.serviceWorker?.controller !== null && navigator.serviceWorker !== undefined}>Ohne Internet: {navigator.serviceWorker?.controller ? "bereit" : "noch nicht bereit, bitte einmal neu laden"}</li>
          </ul>
          <button type="button" onClick={() => { running.value = false; echo.stop(); }}>Fertig</button></>}
    </section>
  );
}

function Backup() {
  const password = useSignal("");
  const busy = useSignal("");
  const input = useRef<HTMLInputElement>(null);
  const long = [...password.value].length >= LEAST_PASSWORD;
  const save = async (): Promise<void> => {
    busy.value = "Verschlüsselt …";
    try {
      const blob = await sealBackup(family, password.value);
      const link = document.createElement("a");
      const url = URL.createObjectURL(blob);
      link.href = url;
      link.download = backupName(new Date());
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      tell("Gespeichert. Legt die Datei an einen sicheren Ort.");
    } catch (error) {
      console.warn("Backup failed:", error);
      tell("Die Sicherung hat nicht geklappt.");
    }
    busy.value = "";
  };
  const open = async (file: File | undefined): Promise<void> => {
    if (file === undefined) return;
    busy.value = "Öffnet …";
    try {
      const child = await openBackup(family, file, password.value);
      remember(child.id);
      paintPeople(child.settings.skin, child.settings.hair);
      tell(`${child.name} ist wieder da.`);
      screen.value = { at: "home" };
    } catch (error) {
      console.warn("Backup not opened:", error);
      tell(error instanceof BackupError && error.reason === "password" ? "Das Passwort passt nicht zu dieser Datei." : error instanceof BackupError ? "Das ist keine Sicherung dieser App." : "Das konnte nicht gespeichert werden. Ist der Speicher voll?");
    }
    busy.value = "";
  };
  return (
    <section><h2>Sicherung</h2>
      <p class="calm">Alles, was Echo gelernt hat, steht nur auf diesem Gerät. Eine Sicherung ist eine verschlüsselte Datei, mit der ihr auf ein anderes Gerät umziehen könnt. Ohne das Passwort kann sie niemand öffnen, auch ihr nicht.</p>
      <label>Passwort <small>mindestens {LEAST_PASSWORD} Zeichen</small><input type="password" autocomplete="new-password" value={password.value} onInput={(event) => { password.value = event.currentTarget.value; }} /></label>
      <div class="row"><button type="button" class="primary" disabled={!long || busy.value !== ""} onClick={() => void save()}>Sicherung speichern</button><button type="button" disabled={!long || busy.value !== ""} onClick={() => input.current?.click()}>Sicherung öffnen</button><span role="status">{busy.value}</span></div>
      <input ref={input} type="file" hidden onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; void open(file); }} />
    </section>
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
        <div class="choice wrap" role="group" aria-label="Seiten auf der Tafel">{PAGES.map((one) => <button type="button" key={one.id} aria-pressed={child.pages.includes(one.id)} disabled={child.pages.length === 1 && child.pages.includes(one.id)} onClick={() => void keep(family.change({ pages: PAGES.map((page) => page.id).filter((id) => (id === one.id ? !child.pages.includes(id) : child.pages.includes(id))) }))}>{one.label}</button>)}</div>
      </section>
      <section class="fields"><h2>{child.name}</h2>
        <label>Name<input value={child.name} maxLength={NAME_LENGTH} onChange={(event) => { const name = cleanText(event.currentTarget.value, NAME_LENGTH); if (name === "") event.currentTarget.value = child.name; else void keep(family.change({ name })); }} /></label>
        <label>So stellt sich {child.name} vor <small>steht auf „So verstehst du mich“</small><textarea rows={5} maxLength={600} value={child.intro} onChange={(event) => void keep(family.change({ intro: cleanText(event.currentTarget.value, 600) }))} /></label>
      </section>
      <DeviceCheck />
      <Backup />
      <Children />
      <section class="calm"><h2>Über Echo</h2><p>Amy’s Echo ist freie Software (MIT). Bilder: Fluent Emoji von Microsoft (MIT). Handerkennung: MediaPipe von Google (Apache 2.0). Klangvergleich: Speech Embedding von Google (Apache 2.0). Schrift: Nunito (OFL). <a href="./lizenzen.txt">Lizenzen</a></p>
        <p>Echo ist ein Hilfsmittel für den Alltag, keine Therapie und kein Medizinprodukt. Es kann sich irren. Bei Schmerzen und im Notfall verlasst euch nicht darauf.</p></section>
    </main>
  );
}
