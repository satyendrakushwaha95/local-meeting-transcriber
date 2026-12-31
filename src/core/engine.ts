/** The contract every speech engine implements (docs/DESIGN.md, section 7.1). Audio is 16 kHz mono float. */
export const SAMPLE_RATE = 16000;

/** Times are seconds from the start of the audio that was passed in. */
export interface Segment { start: number; end: number; text: string; /** Only from models that know when each word was said. */ words?: Word[] }
export interface Word { text: string; start: number; end: number }

/** A final event adds settled words. Any other replaces the previous unsettled words. */
export interface LiveEvent { final: boolean; text: string; start: number; end: number }

export interface LiveSession {
  push(audio: Float32Array): LiveEvent[];
  finish(): LiveEvent[];
}

export interface SpeechEngine {
  /** lowPower: fewer updates of unsettled words, for running on battery. */
  openLive?(language: string, lowPower: boolean): LiveSession;
  /** Transcribes one short piece of speech. */
  transcribe(audio: Float32Array, language: string): Promise<Segment[]>;
}
