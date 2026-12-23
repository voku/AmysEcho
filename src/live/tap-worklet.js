/* Hands the microphone's samples to the page in pieces of about 50 ms. Runs on the audio thread, keeps nothing. */
class Tap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.piece = new Float32Array(Math.round(sampleRate / 20));
    this.filled = 0;
  }

  process(inputs) {
    const channel = inputs[0]?.[0];
    if (channel) {
      for (let i = 0; i < channel.length; i += 1) {
        this.piece[this.filled] = channel[i];
        this.filled += 1;
        if (this.filled === this.piece.length) {
          this.port.postMessage(this.piece, [this.piece.buffer]);
          this.piece = new Float32Array(Math.round(sampleRate / 20));
          this.filled = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor("tap", Tap);
