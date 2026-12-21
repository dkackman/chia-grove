// A minimal BaseAudioContext stand-in for the sound tests: records every
// node, its connections, param automation and source start/stop, and fires
// onended on demand.
export type Call = [string, ...number[]];
export class FakeParam {
  value = 0;
  calls: Call[] = [];
  setValueAtTime(v: number, t: number) {
    this.calls.push(["set", v, t]);
    return this;
  }
  linearRampToValueAtTime(v: number, t: number) {
    this.calls.push(["linear", v, t]);
    return this;
  }
  exponentialRampToValueAtTime(v: number, t: number) {
    this.calls.push(["exp", v, t]);
    return this;
  }
  setTargetAtTime(v: number, t: number, tau: number) {
    this.calls.push(["target", v, t, tau]);
    return this;
  }
  cancelScheduledValues(t: number) {
    this.calls.push(["cancel", t]);
    return this;
  }
}
export class FakeNode {
  out: FakeNode[] = [];
  disconnected = false;
  constructor(
    public readonly kind: string,
    ctx: FakeContext
  ) {
    ctx.nodes.push(this);
  }
  connect(dest: FakeNode | FakeParam) {
    if (dest instanceof FakeNode) this.out.push(dest);
    return dest;
  }
  disconnect() {
    this.disconnected = true;
    this.out = [];
  }
}
export class FakeSource extends FakeNode {
  startAt: number | null = null;
  stopAt: number | null = null;
  onended: (() => void) | null = null;
  playbackRate = new FakeParam();
  buffer: unknown = null;
  loop = false;
  start(t = 0) {
    this.startAt = t;
  }
  stop(t = 0) {
    this.stopAt = t;
  }
  end() {
    this.onended?.();
  }
}
export class FakeContext {
  nodes: FakeNode[] = [];
  currentTime = 10;
  sampleRate = 8000;
  destination: FakeNode;
  constructor() {
    this.destination = new FakeNode("destination", this);
  }
  createGain() {
    return Object.assign(new FakeNode("gain", this), { gain: new FakeParam() });
  }
  createBufferSource() {
    return new FakeSource("buffer", this);
  }
  createConvolver() {
    return Object.assign(new FakeNode("convolver", this), { buffer: null as unknown });
  }
  createDynamicsCompressor() {
    return Object.assign(new FakeNode("compressor", this), {
      threshold: new FakeParam(),
      knee: new FakeParam(),
      ratio: new FakeParam(),
      attack: new FakeParam(),
      release: new FakeParam(),
    });
  }
  state = "running";
  /** Set false to model a context the browser won't start (no user activation). */
  resumable = true;
  resume() {
    if (this.resumable) this.state = "running";
    return Promise.resolve();
  }
  suspend() {
    this.state = "suspended";
    return Promise.resolve();
  }
  decodeAudioData() {
    return Promise.resolve({});
  }
  createBuffer(channels: number, length: number) {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return { numberOfChannels: channels, length, getChannelData: (i: number) => data[i] };
  }
}
