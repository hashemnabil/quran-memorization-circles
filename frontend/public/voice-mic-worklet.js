class VoiceMicProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.phase = 0;
    this.sum = 0;
    this.count = 0;
    this.offset = 0;
    this.batch = new Float32Array(1600);
  }

  process(inputs) {
    const input = inputs[0]?.[0];
    if (!input) return true;
    for (const value of input) {
      this.sum += value;
      this.count++;
      this.phase += 16000;
      if (this.phase < sampleRate) continue;
      this.phase -= sampleRate;
      this.batch[this.offset++] = this.sum / this.count;
      this.sum = 0;
      this.count = 0;
      if (this.offset === this.batch.length) {
        this.port.postMessage(this.batch, [this.batch.buffer]);
        this.batch = new Float32Array(1600);
        this.offset = 0;
      }
    }
    return true;
  }
}

registerProcessor('voice-mic', VoiceMicProcessor);
