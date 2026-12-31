import * as sherpa from 'sherpa-onnx-node';
import { SAMPLE_RATE, type Segment, type SpeechEngine } from '../../core/engine.js';

export type SherpaFiles =
  | { architecture: 'qwen3-asr'; convFrontend: string; encoder: string; decoder: string; tokenizer: string }
  | { architecture: 'whisper'; encoder: string; decoder: string; tokens: string };

const QWEN_LANGUAGES: Record<string, string> = {
  en: 'English', hi: 'Hindi', zh: 'Chinese', de: 'German', fr: 'French', es: 'Spanish', pt: 'Portuguese', it: 'Italian', ja: 'Japanese', ko: 'Korean', ru: 'Russian', ar: 'Arabic',
};

/** Offline models that run in sherpa-onnx. They give no word times, so a piece becomes one segment. */
export class SherpaOffline implements SpeechEngine {
  private constructor(private readonly recognizer: sherpa.OfflineRecognizer, private readonly architecture: SherpaFiles['architecture']) {}

  static async load({ architecture, ...files }: SherpaFiles, threads: number): Promise<SherpaOffline> {
    const model = architecture === 'whisper'
      ? { whisper: { ...files, task: 'transcribe' }, tokens: (files as { tokens: string }).tokens }
      : { qwen3Asr: files, tokens: '' };
    return new SherpaOffline(await sherpa.OfflineRecognizer.createAsync({
      featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
      modelConfig: { ...model, numThreads: threads, provider: 'cpu', debug: 0 },
    }), architecture);
  }

  async transcribe(audio: Float32Array, language: string): Promise<Segment[]> {
    const stream = this.recognizer.createStream();
    if (this.architecture === 'whisper') {
      stream.setOption('language', language);
      stream.setOption('max_tokens_per_second', '20'); // the default of 6 cuts off fast speech
      stream.setOption('max_context_tokens', '440');
    } else {
      const name = QWEN_LANGUAGES[language];
      if (!name) throw new Error(`Qwen3-ASR does not support the language "${language}"`);
      stream.setOption('language', name);
      stream.setOption('max_new_tokens', '448'); // the default of 128 can cut off a long piece
      stream.setOption('max_total_len', '1024');
    }
    stream.acceptWaveform({ samples: audio, sampleRate: SAMPLE_RATE });
    const text = (await this.recognizer.decodeAsync(stream)).text.trim();
    return text ? [{ start: 0, end: audio.length / SAMPLE_RATE, text }] : [];
  }
}
