/* Turns any input into 16 kHz mono frames of 100 ms (1,600 samples), with
   their loudness, for speech-to-text. */
class Recorder extends AudioWorkletProcessor {
  constructor() {
    super();
    this.step = sampleRate / 16000;
    this.pos = 0; this.acc = 0; this.n = 0;
    this.frame = new Float32Array(1600); this.fi = 0;
    this.on = true;
    this.port.onmessage = (e) => { if (e.data === 'pause') this.on = false; if (e.data === 'resume') this.on = true; };
  }
  process(inputs) {
    const ch = inputs[0];
    if (!ch || !ch.length || !this.on) return true;
    const len = ch[0].length;
    for (let i = 0; i < len; i++) {
      let s = 0;
      for (let c = 0; c < ch.length; c++) s += ch[c][i];
      this.acc += s / ch.length; this.n++;
      this.pos += 1;
      if (this.pos >= this.step) {
        this.pos -= this.step;
        this.frame[this.fi++] = this.acc / this.n;
        this.acc = 0; this.n = 0;
        if (this.fi === 1600) {
          let sq = 0;
          for (let k = 0; k < 1600; k++) sq += this.frame[k] * this.frame[k];
          const pcm = this.frame;
          this.port.postMessage({ pcm, rms: Math.sqrt(sq / 1600) }, [pcm.buffer]);
          this.frame = new Float32Array(1600); this.fi = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('cocoon-recorder', Recorder);
