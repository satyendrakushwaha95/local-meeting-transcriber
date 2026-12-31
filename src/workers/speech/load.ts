import path from 'node:path';
import type { ModelEntry } from '../../core/catalogue.js';
import type { SpeechEngine } from '../../core/engine.js';
import { SherpaOffline } from './sherpa.js';
import { TinyAsr } from './tinyasr.js';

/** Loads the engine for a catalogue entry. A new kind of model needs a case here and nothing else. */
export async function loadEngine(model: ModelEntry, dir: string, threads: number): Promise<SpeechEngine> {
  const file = (name: string) => {
    const f = model.files[name];
    if (!f) throw new Error(`${model.name}: the catalogue entry has no "${name}" file`);
    return path.join(dir, f);
  };
  switch (model.architecture) {
    case 'tinyasr': return TinyAsr.load({ wasm: file('wasm'), model: file('model'), vad: file('modelVad') });
    case 'campplus': throw new Error(`${model.name} tells speakers apart and cannot transcribe`);
    case 'whisper': return SherpaOffline.load({ architecture: 'whisper', encoder: file('encoder'), decoder: file('decoder'), tokens: file('tokens') }, threads);
    case 'qwen3-asr': return SherpaOffline.load({ architecture: 'qwen3-asr', convFrontend: file('convFrontend'), encoder: file('encoder'), decoder: file('decoder'), tokenizer: file('tokenizer') }, threads);
  }
}
