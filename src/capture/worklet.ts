// Runs on the audio thread: input 0 is the microphone, input 1 the computer's sound. Sends 100 ms blocks of both.
{
  const BLOCK = 1600;
  class Blocks extends AudioWorkletProcessor {
    private me = new Int16Array(BLOCK);
    private others = new Int16Array(BLOCK);
    private filled = 0;

    process([me, others]: Float32Array[][]): boolean {
      for (let i = 0; i < 128; i++) {
        this.me[this.filled] = toInt16(me?.[0]?.[i]);
        this.others[this.filled] = toInt16(others?.[0]?.[i]);
        if (++this.filled === BLOCK) {
          this.port.postMessage({ me: this.me, others: this.others }, [this.me.buffer, this.others.buffer]);
          this.me = new Int16Array(BLOCK);
          this.others = new Int16Array(BLOCK);
          this.filled = 0;
        }
      }
      return true;
    }
  }
  // A source with nothing playing, or none connected, has no samples: record silence so the tracks stay aligned.
  const toInt16 = (v = 0) => Math.round(Math.max(-1, Math.min(1, v)) * 32767);
  registerProcessor('blocks', Blocks);
}

declare class AudioWorkletProcessor { readonly port: MessagePort }
declare function registerProcessor(name: string, processor: new () => AudioWorkletProcessor): void;
