import { useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { calledName } from "../data/family.ts";
import type { Word } from "../data/types.ts";
import { PAGES } from "../data/vocabulary.ts";
import * as Icon from "./icons.tsx";
import { LibraryPicture, Mirror, pictureNames, useBlobUrl, WordPicture } from "./picture.tsx";
import { echo, family, keep, screen, speakOut, tell } from "./state.ts";

const PICTURE_SIZE = 512;
const CLIP_MS = 4000;

/** Reads a photo, cuts the middle out square and stores it small. This also drops what the camera wrote into the file, such as the place. */
async function smallPicture(file: Blob): Promise<Blob> {
  const image = await createImageBitmap(file);
  const side = Math.min(image.width, image.height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = Math.min(PICTURE_SIZE, side);
  canvas.getContext("2d")!.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
  image.close();
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob === null ? reject(new Error("no picture")) : resolve(blob)), "image/webp", 0.85));
}

function PicturePicker({ word, onDone }: { readonly word: Word; readonly onDone: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const choosePicture = async (picture: string): Promise<void> => {
    if (await keep(family.saveWord(word.id, { picture }))) onDone();
  };
  const usePhoto = async (file: File | undefined): Promise<void> => {
    if (file === undefined) return;
    let small: Blob;
    try {
      small = await smallPicture(file);
    } catch {
      tell("Dieses Bild kann das Gerät nicht lesen.");
      return;
    }
    if (await keep(family.setMedia("picture", word.id, small))) await choosePicture("own");
  };
  return (
    <div class="picker">
      <div class="row"><button type="button" class="primary" onClick={() => input.current?.click()}><Icon.Camera />Eigenes Foto</button><button type="button" onClick={onDone}>Schließen</button></div>
      <input ref={input} type="file" accept="image/*" hidden onChange={(event) => { void usePhoto(event.currentTarget.files?.[0]); }} />
      <div class="picker-grid">{pictureNames.map((name) => <button type="button" key={name} aria-label={name} aria-pressed={word.picture === `lib:${name}`} onClick={() => void choosePicture(`lib:${name}`)}><LibraryPicture name={name} /></button>)}</div>
    </div>
  );
}

/** An adult shows the sign, so that others can learn it. No sound, no child. */
function DemoMaker({ word }: { readonly word: Word }) {
  const stream = useSignal<MediaStream | null>(null);
  const recording = useSignal(false);
  const clip = useBlobUrl(family.media("demo", word.id)?.blob);
  const wanted = useRef(false);
  const close = (): void => { wanted.current = false; stream.value?.getTracks().forEach((track) => track.stop()); stream.value = null; recording.value = false; };
  useEffect(() => {
    const hidden = (): void => { if (document.hidden) close(); };
    document.addEventListener("visibilitychange", hidden);
    return () => { document.removeEventListener("visibilitychange", hidden); close(); };
  }, []);
  const open = async (): Promise<void> => {
    if (wanted.current) return;
    wanted.current = true;
    try {
      const camera = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } } });
      // Somebody may have left the page while the browser was still asking.
      if (wanted.current) stream.value = camera;
      else camera.getTracks().forEach((track) => track.stop());
    } catch {
      wanted.current = false;
      tell("Die Kamera ist nicht erreichbar. Darf diese Seite sie benutzen?");
    }
  };
  const record = (): void => {
    if (stream.value === null || recording.value) return;
    const type = ["video/webm;codecs=vp9", "video/webm", "video/mp4"].find((one) => MediaRecorder.isTypeSupported(one));
    const recorder = new MediaRecorder(stream.value, { videoBitsPerSecond: 600_000, ...(type === undefined ? {} : { mimeType: type }) });
    const parts: Blob[] = [];
    recorder.ondataavailable = (event) => { if (event.data.size > 0) parts.push(event.data); };
    recorder.onstop = () => { const finished = recording.value; close(); if (finished && parts.length > 0) void keep(family.setMedia("demo", word.id, new Blob(parts, { type: recorder.mimeType }))); };
    recording.value = true;
    recorder.start();
    setTimeout(() => { if (recorder.state !== "inactive") recorder.stop(); }, CLIP_MS);
  };
  return (
    <div class="demo-maker">
      {stream.value !== null
        ? <><Mirror stream={stream.value} mirrored /><p class="calm">Ein Erwachsener zeigt die Gebärde. Der Film hat keinen Ton, ist vier Sekunden lang und bleibt auf diesem Gerät.</p>
          <div class="row"><button type="button" class="primary" disabled={recording.value} onClick={record}>{recording.value ? "Nimmt auf …" : "Aufnehmen"}</button><button type="button" onClick={close}>Abbrechen</button></div></>
        : <>{clip !== undefined && <video src={clip} autoPlay loop muted playsInline />}
          <div class="row"><button type="button" onClick={() => void open()}><Icon.Hand />{clip === undefined ? "Gebärde vormachen" : "Neu vormachen"}</button>
            {clip !== undefined && <button type="button" onClick={() => void keep(family.setMedia("demo", word.id, null))}><Icon.Bin />Film löschen</button>}</div></>}
    </div>
  );
}

/** On its own, so that the fields above are not drawn anew, and typed letters lost, whenever Echo has looked at another word. */
function Doubt({ wordId, exampleId }: { readonly wordId: string; readonly exampleId: string }) {
  const fit = echo.fits.value.get(wordId)?.find((one) => one.id === exampleId);
  if (fit === undefined || fit.like === wordId) return null;
  return <small class="odd">{fit.like === null ? "anders als die übrigen" : `ähnelt eher „${family.word(fit.like)?.label ?? "?"}“`}</small>;
}

/** Everything about one word. Fields store themselves; nobody has to look for a save button. */
export function WordScreen({ wordId }: { readonly wordId: string }) {
  const word = family.word(wordId);
  const picking = useSignal(false);
  const deleting = useSignal(false);
  const voice = useBlobUrl(family.media("voice", wordId)?.blob);
  const examples = family.examplesOf(wordId);
  useEffect(() => echo.review([wordId]), [examples.length]);
  if (word === undefined) return null;
  const save = (change: Parameters<typeof family.saveWord>[1]): void => { void keep(family.saveWord(wordId, change)); };
  const own = word.id.startsWith("eigen-");
  const daily = examples.filter((example) => example.origin === "daily").map((example) => example.id);
  const forget = (ids: readonly string[]): void => {
    void keep(family.forget(ids).then((gone) => { if (gone.length > 0) tell(gone.length === 1 ? "Beispiel gelöscht." : `${gone.length} Beispiele gelöscht.`, () => void keep(family.bringBack(gone))); }));
  };
  return (
    <main class="sheet word">
      <header class="sheet-top"><button type="button" class="round" onClick={() => { screen.value = { at: "family" }; }} aria-label="Zurück zur Familie"><Icon.Back /></button><h1>{word.label}</h1></header>
      <section class="word-head">
        <button type="button" class="card" onClick={() => { picking.value = !picking.value; }} aria-label="Bild ändern"><WordPicture word={word} /><span>Bild ändern</span></button>
        <div>
          <p>{examples.length === 0 ? "Echo kennt dieses Wort noch nicht." : `Echo hat ${examples.length === 1 ? "ein Beispiel" : `${examples.length} Beispiele`}.`}</p>
          <button type="button" class="primary big" onClick={() => { screen.value = { at: "teach", wordId }; }}>{examples.length === 0 ? "Beibringen" : "Weiter beibringen"}</button>
        </div>
      </section>
      {picking.value && <PicturePicker word={word} onDone={() => { picking.value = false; }} />}
      <section class="fields">
        <label>Wort auf dem Bild<input value={word.label} maxLength={40} onChange={(event) => { if (event.currentTarget.value.trim() === "") event.currentTarget.value = word.label; else save({ label: event.currentTarget.value }); }} /></label>
        <label>Das sagt das Gerät<span class="row"><input value={word.say} maxLength={200} onChange={(event) => save({ say: event.currentTarget.value })} /><button type="button" class="round" aria-label="Anhören" onClick={() => void speakOut(word.say)}><Icon.Speaker /></button></span></label>
        <label>So klingt es bei {calledName(family.child.value)}<small>Schreibt es, wie ihr es hört. Das hilft Menschen, die euer Kind noch nicht kennen.</small><input value={word.soundsLike} maxLength={80} placeholder="zum Beispiel: tinte" onChange={(event) => save({ soundsLike: event.currentTarget.value })} /></label>
        <label>So sieht die Gebärde aus<input value={word.signNote} maxLength={200} placeholder="zum Beispiel: Daumen zum Mund kippen" onChange={(event) => save({ signNote: event.currentTarget.value })} /></label>
        <DemoMaker word={word} />
        {own && <label>Auf welcher Seite<select value={word.page} onChange={(event) => save({ page: event.currentTarget.value })}>{PAGES.map((group) => <option key={group.id} value={group.id}>{group.label}</option>)}</select></label>}
        {voice !== undefined && <div class="row"><audio src={voice} controls /><button type="button" onClick={() => void keep(family.setMedia("voice", wordId, null))}><Icon.Bin />Stimmprobe löschen</button></div>}
        <label class="switch"><input type="checkbox" checked={!word.hidden} onChange={(event) => save({ hidden: !event.currentTarget.checked })} /><span>Auf der Tafel zeigen. Die anderen Bilder bleiben an ihrem Platz.</span></label>
      </section>
      {examples.length > 0 && <section><h2>Beispiele</h2><p class="calm">Je verschiedener die Tage und Orte, desto besser. Was nicht passt, könnt ihr löschen.</p>
        <ul class="examples">{[...examples].reverse().map((example) => (
          <li key={example.id}><span class="kinds">{example.sound !== undefined && <Icon.Ear />}{example.sign !== undefined && <Icon.Hand />}</span>
            <span>{example.origin === "taught" ? "beigebracht" : "im Alltag"}, {new Date(example.at).toLocaleString("de-DE", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}
              <Doubt wordId={wordId} exampleId={example.id} /></span>
            <button type="button" class="round" aria-label="Beispiel löschen" onClick={() => forget([example.id])}><Icon.Bin /></button></li>))}</ul>
        {daily.length > 1 && <button type="button" onClick={() => forget(daily)}><Icon.Bin />Alle aus dem Alltag löschen</button>}</section>}
      {own && <section>{deleting.value
        ? <div class="row danger"><p>„{word.label}“ mit allen Beispielen löschen?</p><button type="button" class="primary" onClick={() => { void keep(family.removeWord(wordId)).then((done) => { if (done) screen.value = { at: "family" }; }); }}>Löschen</button><button type="button" onClick={() => { deleting.value = false; }}>Behalten</button></div>
        : <button type="button" onClick={() => { deleting.value = true; }}><Icon.Bin />Wort löschen</button>}</section>}
    </main>
  );
}
