/**
 * Echo itself, as the screens see it: starts and stops listening and
 * watching, passes sound and pictures to the workers and answers with what
 * they made of an attempt. Nothing starts without a tap, and camera and
 * microphone are given back when the attempt is over.
 */
import { effect, signal, type ReadonlySignal } from "@preact/signals";
import type { Family } from "../data/family.ts";
import type { Example } from "../data/types.ts";
import type { Verdict } from "../mind/decide.ts";
import { EAR_VERSION, type Taught } from "../mind/mind.ts";
import type { Engine, EyeReply, EyeRequest } from "./eye-worker.ts";
import type { Attempt, Feel, MindReply, MindRequest } from "./mind-worker.ts";
import { openSenses, type Senses } from "./senses.ts";
import { isSpeaking } from "./voice.ts";

export type { Attempt } from "./mind-worker.ts";
export interface Answer { readonly attempt: Attempt; readonly verdict: Verdict }
export type Phase = "rest" | "waking" | "listening" | "comparing";
/** Pictures per second that were looked at, and what does the looking. */
export interface Report { readonly frames: number; readonly engine: "" | "GPU" | "CPU" }

const LEVELS = 28;
/** With nothing heard or seen for this long, Echo stops by itself. */
const PATIENCE_MS = 25_000;
/** Camera and microphone stay ready this long after an answer, so that "Noch mal" starts at once. */
const LINGER_MS = 12_000;

type Mode = "ask" | "teach" | "watch";


/** So many pictures tell how fast an engine is; the first ones are always slow. */
const TRIAL = 15;
/** Slower than this, and quick signs are lost. */
const SLOW_MS = 60;
const ENGINE = "amysecho-eye-engine";
const lastEngine = (): Engine => {
  try { return localStorage.getItem(ENGINE) === "CPU" ? "CPU" : "GPU"; } catch { return "GPU"; }
};
export class Echo {
  readonly #family: Family;
  readonly #phase = signal<Phase>("rest");
  readonly #levels = signal<readonly number[]>(new Array<number>(LEVELS).fill(0));
  readonly #hearing = signal(false);
  readonly #hands = signal(0);
  readonly #ears = signal(false);
  readonly #eyes = signal(false);
  readonly #stream = signal<MediaStream | null>(null);
  readonly #problem = signal<string | null>(null);
  readonly #answer = signal<Answer | null>(null);
  readonly #report = signal<Report>({ frames: 0, engine: "" });

  #mind: Promise<Worker> | null = null;
  #eye: Promise<Worker> | null = null;
  #senses: Senses | null = null;
  #turn = 0;
  #mode: Mode = "ask";
  #told = new Set<string>();
  #toldChild = "";
  #teaching: ((answer: Answer | null) => void) | null = null;
  #patience: ReturnType<typeof setTimeout> | undefined;
  #linger: ReturnType<typeof setTimeout> | undefined;
  #eyeBusy = false;
  #tookMs: number[] = [];
  readonly #engine: { decided: boolean; readonly took: Partial<Record<Engine, number>> } = { decided: false, took: {} };
  #looks: number[] = [];

  constructor(family: Family) {
    this.#family = family;
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => { if (document.hidden) this.stop(); });
  }

  get phase(): ReadonlySignal<Phase> { return this.#phase; }
  get levels(): ReadonlySignal<readonly number[]> { return this.#levels; }
  get hearing(): ReadonlySignal<boolean> { return this.#hearing; }
  get hands(): ReadonlySignal<number> { return this.#hands; }
  /** Whether the microphone is really open. */
  get ears(): ReadonlySignal<boolean> { return this.#ears; }
  get eyes(): ReadonlySignal<boolean> { return this.#eyes; }
  get stream(): ReadonlySignal<MediaStream | null> { return this.#stream; }
  get problem(): ReadonlySignal<string | null> { return this.#problem; }
  get answer(): ReadonlySignal<Answer | null> { return this.#answer; }
  get report(): ReadonlySignal<Report> { return this.#report; }

  /** Loads what takes long before anybody waits for it. */
  warmUp(): void {
    const settings = this.#family.child.value?.settings;
    if (settings === undefined) return;
    void this.#openMind().catch(() => undefined);
    if (settings.eyes) void this.#openEye().catch(() => undefined);
  }

  /** One attempt; the answer appears in `answer`. */
  listen(): Promise<void> { return this.#start("ask"); }

  /** The next attempt, for teaching; null when it was stopped or cannot work. */
  next(): Promise<Answer | null> {
    return new Promise((resolve) => {
      this.#teaching?.(null);
      this.#teaching = resolve;
      void this.#start("teach");
    });
  }

  /** Senses on, but no attempts: for looking at what the device can do. */
  watch(): Promise<void> { return this.#start("watch"); }

  stop(): void {
    this.#turn += 1;
    clearTimeout(this.#patience);
    clearTimeout(this.#linger);
    this.#phase.value = "rest";
    this.#hearing.value = false;
    this.#hands.value = 0;
    this.#levels.value = new Array<number>(LEVELS).fill(0);
    void this.#mind?.then((mind) => this.#tellMind(mind, { type: "end" })).catch(() => undefined);
    this.#release();
    const waiting = this.#teaching;
    this.#teaching = null;
    waiting?.(null);
  }

  /** Puts answer and problem away and gives the camera back. */
  dismiss(): void {
    this.#answer.value = null;
    this.#problem.value = null;
    this.stop();
  }

  #release(): void {
    this.#senses?.close();
    this.#senses = null;
    this.#stream.value = null;
    this.#ears.value = false;
    this.#eyes.value = false;
  }

  #fail(text: string): void {
    this.stop();
    this.#problem.value = text;
  }

  async #start(mode: Mode): Promise<void> {
    const settings = this.#family.child.value?.settings;
    if (settings === undefined) return;
    const turn = (this.#turn += 1);
    const current = (): boolean => this.#turn === turn;
    this.#mode = mode;
    this.#answer.value = null;
    this.#problem.value = null;
    clearTimeout(this.#linger);
    if (mode !== "teach" || this.#senses === null) this.#phase.value = "waking";
    if (!settings.ears && !settings.eyes) { this.#fail("Hören und Sehen sind beide ausgeschaltet. Die Familie kann das in den Einstellungen ändern."); return; }
    try {
      if (this.#senses === null) {
        // Called while the tap is still being handled: some browsers open the sound only then.
        const senses = await openSenses(settings, {
          hear: (samples) => this.#hear(samples),
          wantsPicture: () => this.#phase.value === "listening" && !this.#eyeBusy && this.#eye !== null,
          look: (image, at) => this.#look(image, at),
        });
        if (!current()) { senses.close(); return; }
        this.#senses = senses;
        this.#stream.value = senses.stream;
        this.#ears.value = senses.ears;
        this.#eyes.value = senses.eyes;
        senses.onLost = () => { if (this.#senses === senses) this.#fail("Mikrofon oder Kamera wurden gerade von einer anderen App übernommen."); };
      }
      const senses = this.#senses;
      if (!senses.ears && !senses.eyes) { this.#fail("Echo darf Mikrofon und Kamera nicht benutzen. Ihr könnt es in den Einstellungen des Browsers für diese Seite erlauben."); return; }
      const mind = await this.#openMind();
      if (senses.eyes) {
        const eye = await this.#openEye().catch((error: unknown) => { console.warn("Hands cannot be seen:", error); return null; });
        if (eye === null && current()) {
          this.#eyes.value = false;
          if (!senses.ears) { this.#fail("Dieses Gerät kann Gebärden nicht erkennen."); return; }
        }
      }
      if (!current()) return;
      this.#tellMind(mind, { type: "begin", turn: mode === "watch" ? Number.MAX_SAFE_INTEGER : turn, rate: senses.rate, keepVoice: settings.keepVoice });
      this.#phase.value = "listening";
      if (mode !== "watch") this.#wait(turn);
    } catch (error) {
      console.warn("Echo cannot start:", error);
      if (current()) this.#fail("Das hat nicht geklappt. Bitte ladet die Seite neu.");
    }
  }

  /** Nobody has to switch Echo off. */
  #wait(turn: number): void {
    clearTimeout(this.#patience);
    this.#patience = setTimeout(() => { if (this.#turn === turn) this.stop(); }, PATIENCE_MS);
  }

  #hear(samples: Float32Array): void {
    if (this.#phase.value !== "listening") return;
    void this.#mind?.then((mind) => {
      if (isSpeaking.value) this.#tellMind(mind, { type: "pause" });
      else this.#tellMind(mind, { type: "sound", samples }, [samples.buffer]);
    });
  }

  #look(image: ImageBitmap, at: number): void {
    this.#eyeBusy = true;
    const eye = this.#eye ?? Promise.reject(new Error("no eye"));
    void eye.then((worker) => worker.postMessage({ type: "look", image, at } satisfies EyeRequest, [image])).catch(() => { this.#eyeBusy = false; image.close(); });
  }

  #feel(feel: Feel): void {
    this.#hearing.value = feel.hearing;
    this.#levels.value = [...this.#levels.value.slice(1), feel.level];
    if ((feel.hearing || feel.moving) && this.#mode !== "watch") this.#wait(this.#turn);
  }

  #answered(turn: number, answer: Answer): void {
    if (turn !== this.#turn) return;
    clearTimeout(this.#patience);
    if (this.#mode === "teach") {
      const waiting = this.#teaching;
      this.#teaching = null;
      this.#phase.value = "listening";
      waiting?.(answer);
      return;
    }
    this.#phase.value = "rest";
    this.#answer.value = answer;
    this.#linger = setTimeout(() => this.#release(), LINGER_MS);
  }

  #tellMind(mind: Worker, request: MindRequest, transfer: Transferable[] = []): void { mind.postMessage(request, transfer); }

  #openMind(): Promise<Worker> {
    this.#mind ??= new Promise<Worker>((resolve, reject) => {
      const worker = new Worker(new URL("./mind-worker.ts", import.meta.url), { type: "module", name: "mind" });
      let forget = (): void => undefined;
      const lost = (message: string): void => { forget(); worker.terminate(); this.#mind = null; reject(new Error(message)); };
      worker.onerror = (event) => lost(event.message ?? "mind worker failed");
      worker.onmessage = ({ data }: MessageEvent<MindReply>) => {
        switch (data.type) {
          case "ready":
            this.#toldChild = "";
            forget = effect(() => this.#teach(worker));
            resolve(worker);
            break;
          case "failed": lost(data.message); break;
          case "voice": void this.#cache(data.id, data.voice); break;
          case "feel": if (this.#phase.value === "listening") this.#feel(data.feel); break;
          case "comparing": if (data.turn === this.#turn) this.#phase.value = "comparing"; break;
          case "attempt": this.#answered(data.turn, { attempt: data.attempt, verdict: data.verdict }); break;
        }
      };
      this.#tellMind(worker, { type: "open", models: new URL("models/", document.baseURI).href });
    });
    return this.#mind;
  }

  /** Keeps the worker's examples the same as the stored ones; hidden words are not offered. */
  #teach(worker: Worker): void {
    const child = this.#family.child.value;
    const shown = new Set(this.#family.words.value.filter((word) => !word.hidden).map((word) => word.id));
    const examples = this.#family.examples.value.filter((one) => shown.has(one.wordId));
    if (child?.id !== this.#toldChild) {
      this.#tellMind(worker, { type: "clear" });
      this.#told = new Set();
      this.#toldChild = child?.id ?? "";
    }
    const now = new Set(examples.map((one) => one.id));
    const gone = [...this.#told].filter((id) => !now.has(id));
    const fresh = examples.filter((one) => !this.#told.has(one.id));
    this.#told = now;
    if (gone.length > 0) this.#tellMind(worker, { type: "forget", ids: gone });
    if (fresh.length > 0) void this.#send(worker, this.#toldChild, fresh);
  }

  async #send(worker: Worker, childId: string, examples: readonly Example[]): Promise<void> {
    let cached = new Map<string, Float32Array>();
    // A single new example was never compared before.
    if (examples.length > 1) {
      const voices = await this.#family.drawer.all("voices", childId).catch(() => []);
      cached = new Map(voices.filter((one) => one.ear === EAR_VERSION).map((one) => [one.exampleId, one.voice]));
    }
    const wanted = examples.filter((one) => this.#toldChild === childId && this.#told.has(one.id));
    this.#tellMind(worker, { type: "learn", examples: wanted.map((one): Taught => {
      const voice = cached.get(one.id);
      return { id: one.id, wordId: one.wordId, ...(one.sound === undefined ? {} : { sound: one.sound }), ...(one.sign === undefined ? {} : { sign: one.sign }), ...(voice === undefined ? {} : { voice }) };
    }) });
  }

  async #cache(exampleId: string, voice: Float32Array): Promise<void> {
    const example = this.#family.examples.value.find((one) => one.id === exampleId);
    if (example === undefined) return;
    await this.#family.drawer.write([{ put: "voices", value: { childId: example.childId, exampleId, ear: EAR_VERSION, voice } }]).catch(() => undefined);
  }

  /**
   * Graphics chips are usually faster at finding hands, but not on every
   * device. If the chip is slow here, the processor gets a try, and the
   * faster one stays.
   */
  #compareEngines(engine: Engine, tookMs: number): void {
    if (this.#tookMs.push(tookMs) < TRIAL) return;
    const usual = this.#tookMs.slice(TRIAL / 3).sort((a, b) => a - b)[TRIAL / 3]!;
    this.#tookMs = [];
    if (this.#engine.decided) return;
    this.#engine.took[engine] = usual;
    const { GPU, CPU } = this.#engine.took;
    const better: Engine = GPU === undefined ? "CPU" : CPU === undefined ? (usual > SLOW_MS ? "CPU" : "GPU") : CPU < GPU ? "CPU" : "GPU";
    if (better === engine) {
      this.#engine.decided = true;
      try { localStorage.setItem(ENGINE, engine); } catch { /* Then it is found out again next time. */ }
      return;
    }
    const old = this.#eye;
    this.#eye = null;
    this.#eyeBusy = false;
    void old?.then((worker) => worker.terminate());
    void this.#openEye(better).catch(() => undefined);
  }

  #openEye(engine: Engine = lastEngine()): Promise<Worker> {
    this.#eye ??= new Promise<Worker>((resolve, reject) => {
      const worker = new Worker(new URL("./eye-worker.ts", import.meta.url), { type: "module", name: "eye" });
      let now = engine;
      const lost = (message: string): void => { worker.terminate(); this.#eye = null; this.#eyeBusy = false; reject(new Error(message)); };
      worker.onerror = (event) => lost(event.message ?? "eye worker failed");
      worker.onmessage = ({ data }: MessageEvent<EyeReply>) => {
        if (data.type === "ready") {
          // It may have fallen back to the processor by itself.
          now = data.engine;
          this.#tookMs = [];
          this.#report.value = { frames: 0, engine: data.engine };
          resolve(worker);
          return;
        }
        this.#eyeBusy = false;
        if (data.type === "failed") { lost(data.message); return; }
        if (this.#phase.value !== "listening") return;
        const time = performance.now();
        this.#looks = [...this.#looks.filter((at) => time - at < 2000), time];
        if (this.#mode === "watch") this.#report.value = { ...this.#report.value, frames: this.#looks.length / 2 };
        this.#hands.value = data.seen.hands.length;
        void this.#mind?.then((mind) => this.#tellMind(mind, { type: "seen", seen: data.seen }));
        this.#compareEngines(now, data.tookMs);
      };
      worker.postMessage({ type: "open", base: new URL(`${__EYE_FILES__}/`, document.baseURI).href, engine } satisfies EyeRequest);
    });
    return this.#eye;
  }
}
