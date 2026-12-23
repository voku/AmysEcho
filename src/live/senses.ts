/** Opens microphone and camera, as one request, so that people are asked once. */
import type { Settings } from "../data/types.ts";

export interface Senses {
  readonly stream: MediaStream;
  readonly ears: boolean;
  readonly eyes: boolean;
  /** Samples per second of the microphone. */
  readonly rate: number;
  onLost: (() => void) | null;
  /** The microphone runs on, but sends silence: an iPhone does this when something else makes a sound. */
  onDeaf: (() => void) | null;
  close(): void;
}

/** Small pictures are enough for the hand tracker and quicker to pass on. */
const PICTURE_WIDTH = 480;
const DEAF_MS = 1000;

async function openStream(audio: MediaTrackConstraints | false, video: MediaTrackConstraints | false): Promise<MediaStream> {
  if (navigator.mediaDevices?.getUserMedia === undefined) return new MediaStream();
  try {
    return await navigator.mediaDevices.getUserMedia({ audio, video });
  } catch (error) {
    console.warn("Not both senses:", error);
  }
  // One of them is missing or refused: the other alone is still worth a lot.
  for (const one of [{ audio, video: false as const }, { audio: false as const, video }]) {
    if (one.audio === false && one.video === false) continue;
    try {
      return await navigator.mediaDevices.getUserMedia(one);
    } catch {
      // Then the other one, or none.
    }
  }
  return new MediaStream();
}

export interface Receiver {
  hear(samples: Float32Array): void;
  /** Whether a picture would be looked at now. */
  wantsPicture(): boolean;
  /** Takes the picture over and closes it. */
  look(image: ImageBitmap, at: number): void;
}

export async function openSenses(settings: Settings, to: Receiver): Promise<Senses> {
  const context = settings.ears ? new AudioContext({ latencyHint: "interactive" }) : null;
  void context?.resume();
  // Filters made for phone calls remove exactly the unusual sounds that matter here.
  const audio = settings.ears && { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 };
  const video = settings.eyes && { facingMode: settings.camera, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30, max: 30 } };
  const stream = await openStream(audio, video);
  // Now that the microphone is open, sound may also start without a tap.
  void context?.resume();
  const sound = stream.getAudioTracks()[0];
  const picture = stream.getVideoTracks()[0];
  let open = true;

  let ears = false;
  if (context !== null && sound !== undefined) {
    try {
      await context.audioWorklet.addModule(new URL("./tap-worklet.js", import.meta.url).href);
      const tap = new AudioWorkletNode(context, "tap", { numberOfInputs: 1, numberOfOutputs: 1 });
      tap.port.onmessage = (event: MessageEvent<Float32Array>) => { if (open) to.hear(event.data); };
      // Some browsers run a node only when it leads somewhere; it hands on silence.
      context.createMediaStreamSource(stream).connect(tap).connect(context.destination);
      ears = true;
    } catch (error) {
      console.warn("The microphone cannot be read:", error);
    }
  }

  if (picture !== undefined) {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.srcObject = new MediaStream([picture]);
    void video.play().catch(() => undefined);
    let busy = false;
    let last = 0;
    const grab = async (): Promise<void> => {
      if (busy || video.videoWidth === 0 || !to.wantsPicture()) return;
      busy = true;
      try {
        const width = Math.min(PICTURE_WIDTH, Math.max(video.videoWidth, video.videoHeight));
        const scale = width / Math.max(video.videoWidth, video.videoHeight);
        const image = await createImageBitmap(video, { resizeWidth: Math.round(video.videoWidth * scale), resizeHeight: Math.round(video.videoHeight * scale), resizeQuality: "low" })
          // Some browsers cannot make it smaller on the way.
          .catch(() => createImageBitmap(video));
        // The tracker needs a clock that always goes on.
        last = Math.max(last + 1, performance.now());
        if (open && to.wantsPicture()) to.look(image, last);
        else image.close();
      } catch {
        // No picture this time.
      }
      busy = false;
    };
    const next = (): void => {
      if (!open) { video.srcObject = null; return; }
      if ("requestVideoFrameCallback" in video) video.requestVideoFrameCallback(() => { void grab(); next(); });
      else setTimeout(() => { void grab(); next(); }, 33);
    };
    next();
  }

  const senses: Senses = {
    stream, ears, eyes: picture !== undefined, rate: context?.sampleRate ?? 16_000, onLost: null, onDeaf: null,
    close() {
      open = false;
      senses.onLost = senses.onDeaf = null;
      for (const track of stream.getTracks()) track.stop();
      void context?.close().catch(() => undefined);
    },
  };
  for (const track of stream.getTracks()) track.addEventListener("ended", () => senses.onLost?.());
  sound?.addEventListener("mute", () => { setTimeout(() => { if (open && sound.muted) senses.onDeaf?.(); }, DEAF_MS); });
  return senses;
}
