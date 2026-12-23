import { signal, useSignal } from "@preact/signals";
import { useRef } from "preact/hooks";
import { BackupError, backupName, LEAST_PASSWORD, openBackup, sealBackup } from "../data/backup.ts";
import * as Icon from "./icons.tsx";
import { onApple } from "../live/voice.ts";
import { family, remember, screen, tell } from "./state.ts";

const SAVED = "amys-echo:saved:";
/** The browser's store tells nobody that it has changed; this does. */
const noted = signal(0);
/** When a backup of this child was last saved on this device; null when never. */
export function lastSaved(childId: string): number | null {
  void noted.value;
  try { return Number(localStorage.getItem(SAVED + childId)) || null; } catch { return null; }
}

function noteSaved(childId: string, at: number): void {
  try { localStorage.setItem(SAVED + childId, String(at)); } catch { /* Then the reminder stays. */ }
  noted.value += 1;
}

/** Typed twice, or shown: one wrong letter nobody notices would make the file worthless. */
export function SaveBackup() {
  const open = useSignal(false);
  const password = useSignal("");
  const again = useSignal("");
  const visible = useSignal(false);
  /** Encrypted, waiting for the tap that hands it on. */
  const ready = useSignal<File | null>(null);
  const busy = useSignal(false);
  const long = [...password.value].length >= LEAST_PASSWORD;
  const same = visible.value || password.value === again.value;
  const done = (text: string): void => {
    noteSaved(family.child.value!.id, Date.now());
    open.value = false;
    ready.value = null;
    password.value = again.value = "";
    tell(text);
  };
  const share = (file: File): void => {
    void navigator.share({ files: [file] }).then(() => done("Gespeichert. Merkt euch das Passwort."), (error: unknown) => {
      if ((error as Error)?.name !== "AbortError") tell("Das hat nicht geklappt. Versucht es noch einmal.");
    });
  };
  const save = async (): Promise<void> => {
    if (!long || !same || busy.value) return;
    busy.value = true;
    try {
      const sealed = await sealBackup(family, password.value);
      const file = new File([sealed], backupName(new Date()), { type: "application/octet-stream" });
      // An app on the home screen of an iPhone cannot download; it can hand a file on, but only in a tap.
      if (onApple() && navigator.maxTouchPoints > 0 && navigator.canShare?.({ files: [file] }) === true) { ready.value = file; busy.value = false; return; }
      const url = URL.createObjectURL(sealed);
      const link = document.createElement("a");
      link.href = url;
      link.download = file.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      done("Gespeichert, meist im Ordner „Downloads“. Legt die Datei an einen sicheren Ort und merkt euch das Passwort.");
    } catch (error) {
      console.warn("Backup failed:", error);
      tell("Die Sicherung hat nicht geklappt.");
    }
    busy.value = false;
  };
  if (ready.value !== null) return <div class="inset"><p>Die Sicherung ist fertig. Wählt gleich „In Dateien sichern“.</p><button type="button" class="primary" onClick={() => share(ready.value!)}>Datei sichern</button></div>;
  if (!open.value) return <button type="button" class="primary" onClick={() => { open.value = true; }}>Sicherung speichern</button>;
  return (
    <form class="inset" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <label>Passwort <small>mindestens {LEAST_PASSWORD} Zeichen</small><input {...(visible.value ? { type: "text" } as const : { type: "password" } as const)} autocomplete="new-password" autocapitalize="off" spellcheck={false} value={password.value} onInput={(event) => { password.value = event.currentTarget.value; }} /></label>
      {!visible.value && <label>Noch einmal<input type="password" autocomplete="new-password" value={again.value} onInput={(event) => { again.value = event.currentTarget.value; }} /></label>}
      <label class="switch"><input type="checkbox" checked={visible.value} onChange={(event) => { visible.value = event.currentTarget.checked; }} /><span>Passwort zeigen</span></label>
      {!same && again.value !== "" && <p class="warn">Die beiden Passwörter sind nicht gleich.</p>}
      <div class="row"><button type="submit" class="primary" disabled={!long || !same || busy.value}>{busy.value ? "Verschlüsselt …" : "Speichern"}</button><button type="button" onClick={() => { open.value = false; password.value = again.value = ""; }}>Abbrechen</button></div>
    </form>
  );
}

/** First the file, then its password. On a new device this comes before there is any child. */
export function OpenBackup({ children }: { readonly children: string }) {
  const file = useSignal<File | null>(null);
  const password = useSignal("");
  const problem = useSignal("");
  const busy = useSignal(false);
  const input = useRef<HTMLInputElement>(null);
  const open = async (): Promise<void> => {
    if (file.value === null || busy.value) return;
    busy.value = true;
    problem.value = "";
    try {
      const { child, savedAt } = await openBackup(family, file.value, password.value);
      noteSaved(child.id, savedAt);
      remember(child.id);
      tell(`${child.name} ist wieder da.`);
      screen.value = { at: "home" };
    } catch (error) {
      console.warn("Backup not opened:", error);
      problem.value = error instanceof BackupError && error.reason === "password" ? "Das Passwort passt nicht zu dieser Datei." : error instanceof BackupError ? "Das ist keine Sicherung dieser App." : "Die Sicherung konnte nicht gespeichert werden. Ist der Speicher voll?";
    }
    busy.value = false;
  };
  return <>
    <button type="button" onClick={() => input.current?.click()}>{children}</button>
    <input ref={input} type="file" hidden onChange={(event) => { file.value = event.currentTarget.files?.[0] ?? null; event.currentTarget.value = ""; password.value = problem.value = ""; }} />
    {file.value !== null && <form class="inset" onSubmit={(event) => { event.preventDefault(); void open(); }}>
      <label>Passwort für „{file.value.name}“<input type="password" autocomplete="off" value={password.value} onInput={(event) => { password.value = event.currentTarget.value; }} /></label>
      {problem.value !== "" && <p class="warn" role="alert">{problem.value}</p>}
      <div class="row"><button type="submit" class="primary" disabled={password.value === "" || busy.value}>{busy.value ? "Öffnet …" : "Öffnen"}</button><button type="button" onClick={() => { file.value = null; }}><Icon.Cross />Abbrechen</button></div>
    </form>}
  </>;
}
