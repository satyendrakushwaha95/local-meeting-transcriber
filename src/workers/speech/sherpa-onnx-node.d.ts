// sherpa-onnx-node ships JSDoc only; these are the parts used here.
declare module 'sherpa-onnx-node' {
  interface Stream { acceptWaveform(w: { samples: Float32Array; sampleRate: number }): void; setOption(key: string, value: string): void; inputFinished(): void }
  export class SpeakerEmbeddingExtractor {
    constructor(config: object);
    createStream(): Stream;
    compute(stream: Stream, externalBuffer: boolean): Float32Array;
  }
  export class OfflineRecognizer {
    static createAsync(config: object): Promise<OfflineRecognizer>;
    createStream(): Stream;
    decodeAsync(stream: Stream): Promise<{ text: string }>;
  }
  export class Vad {
    constructor(config: object, bufferSeconds: number);
    acceptWaveform(samples: Float32Array): void;
    isEmpty(): boolean;
    front(externalBuffer: boolean): { start: number; samples: Float32Array };
    pop(): void;
    flush(): void;
  }
}
