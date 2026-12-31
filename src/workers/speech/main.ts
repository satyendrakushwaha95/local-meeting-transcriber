/** Runs one transcription and exits, so the memory of a large model is always returned. */
import type { SpeechMessage, TranscribeJob, VoiceTask } from '../../core/job.js';
import { message } from '../../core/files.js';
import { transcribeMeeting } from './pipeline.js';
import { voiceTask } from './voices.js';

// Started by the app as an Electron utility process, and by tools/evaluate as a plain Node process.
const post = (m: SpeechMessage) => { process.parentPort ? process.parentPort.postMessage(m) : process.send!(m); };
type Work = TranscribeJob | VoiceTask;
const run = (job: Work) => void (async () => { if ('task' in job) voiceTask(job, post); else await transcribeMeeting(job, post); })().catch((e: unknown) => post({ type: 'error', message: message(e) }));

if (process.parentPort) process.parentPort.on('message', ({ data }) => run(data as Work));
else process.on('message', (job) => run(job as Work));
