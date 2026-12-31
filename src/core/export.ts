import type { Meeting, Rewrite, RewriteBlock, Transcript, TranscriptSegment } from './meetings.js';
import { clock } from './text.js';

export type ExportFormat = 'md' | 'txt' | 'srt' | 'vtt';
export interface ExportOptions { format: ExportFormat; timestamps: boolean; speakers: boolean }

/** Spoken text is data: characters that Markdown or HTML would act on are escaped. */
const escapeMarkdown = (text: string) => text.replace(/([\\`*_[\]<>#|~&])/g, '\\$1');

export const HEADINGS: Partial<Record<RewriteBlock['kind'], string>> = { overview: 'Overview', decision: 'Decisions', action: 'Action items', question: 'Open questions' };

/** A rewrite as a document. What was flagged and not checked yet stays marked, because it may be read as fact. */
export function exportRewrite(meeting: Meeting, rewrite: Rewrite, transcript: Transcript, { format, timestamps, speakers }: ExportOptions): string {
  if (format === 'srt' || format === 'vtt') throw new Error('Subtitles are made from the transcript. Show the transcript first, or choose Markdown or plain text');
  const md = format === 'md', safe = md ? escapeMarkdown : (text: string) => text, strong = (text: string) => (md ? `**${text}**` : text);
  const start = new Map(transcript.segments.map((s) => [s.id, s.startMs])), open = rewrite.blocks.filter((b) => b.flags.length && !b.checked).length;
  const out: string[] = [];
  let heading: string | undefined;
  for (const b of rewrite.blocks) {
    const title = HEADINGS[b.kind], who = b.kind === 'action' ? b.who : speakers ? b.speaker : null;
    if (title && title !== heading) out.push(md ? `## ${title}` : title.toUpperCase());
    heading = title;
    const label = [timestamps && b.kind !== 'overview' && `[${clock(start.get(b.sourceSegments[0]!) ?? 0)}]`, who && strong(`${safe(who)}:`)].filter(Boolean).join(' ');
    out.push(`${title && b.kind !== 'overview' ? '- ' : ''}${label}${label ? ' ' : ''}${safe(b.text)}${b.due ? ` (${safe(b.due)})` : ''}${b.flags.length && !b.checked ? ' [not checked]' : ''}`);
  }
  const about = [
    `Date: ${meeting.startedAt.slice(0, 16).replace('T', ' ')}`, `Length: ${clock(meeting.durationMs)}`, `${rewrite.style.name}, written by ${rewrite.model.name} from the transcript by ${transcript.model.name}`,
    ...(open ? [`${open} ${open === 1 ? 'passage is' : 'passages are'} marked [not checked] and may differ from what was said`] : []),
  ];
  return `${[...(md ? [`# ${safe(meeting.title)}`, about.map((l) => `- ${safe(l)}`).join('\n')] : [[meeting.title, ...about].join('\n')]), ...out].join('\n\n').replace(/\n\n(?=- )(?<=\n- .*\n\n)/g, '\n')}\n`;
}

/** A readable copy of a transcript, or subtitles for it. Echoes are left out. */
export function exportTranscript(meeting: Meeting, transcript: Transcript, options: ExportOptions): string {
  const segments = transcript.segments.filter((s) => !s.echoOf);
  if (options.format === 'srt' || options.format === 'vtt') return subtitles(segments, options.format, options.speakers);
  const md = options.format === 'md';
  const safe = md ? escapeMarkdown : (text: string) => text;
  const strong = (text: string) => (md ? `**${text}**` : text);

  const lines = segments.map((s) => {
    const label = [options.timestamps && `[${clock(s.startMs)}]`, options.speakers && strong(`${safe(s.speaker)}:`)].filter(Boolean).join(' ');
    return `${label}${label ? ' ' : ''}${safe(s.text)}`;
  });
  const about = [
    `Date: ${meeting.startedAt.slice(0, 16).replace('T', ' ')}`, `Length: ${clock(meeting.durationMs)}`,
    `Transcribed by: ${transcript.model.name}`,
  ];
  const head = md ? [`# ${safe(meeting.title)}`, about.map((l) => `- ${safe(l)}`).join('\n')] : [[meeting.title, ...about].join('\n')];
  return `${[...head, ...lines].join('\n\n')}\n`;
}

/** Two lines of about 42 letters are what players show comfortably. */
const CUE_LETTERS = 84;

/** Long lines become several subtitles, each shown for a share of the time that matches its length. */
function subtitles(segments: readonly TranscriptSegment[], format: 'srt' | 'vtt', speakers: boolean): string {
  const time = (ms: number) => {
    const two = (n: number) => String(Math.floor(n)).padStart(2, '0');
    return `${two(ms / 3600000)}:${two(ms / 60000 % 60)}:${two(ms / 1000 % 60)}${format === 'srt' ? ',' : '.'}${String(ms % 1000).padStart(3, '0')}`;
  };
  // Both formats act on < and &; and a blank line or an arrow would end the subtitle early.
  const safe = (text: string) => (format === 'vtt' ? text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') : text.replace(/-->/g, '→').replace(/</g, '‹').replace(/>/g, '›'));
  const cues = segments.flatMap((s) => {
    const parts: string[] = [];
    for (const word of s.text.split(/\s+/).filter(Boolean)) {
      if (parts.length && parts.at(-1)!.length + word.length < CUE_LETTERS) parts[parts.length - 1] += ` ${word}`;
      else parts.push(word);
    }
    const total = parts.reduce((n, p) => n + p.length, 0);
    let done = 0;
    return parts.map((text) => {
      const at = (letters: number) => Math.round(s.startMs + (Math.max(s.endMs, s.startMs + 500) - s.startMs) * letters / total);
      const cue = { from: at(done), to: at(done += text.length), text: `${speakers ? `${s.speaker}: ` : ''}${text}` };
      return cue;
    });
  });
  const body = cues.map((c, i) => `${format === 'srt' ? `${i + 1}\n` : ''}${time(c.from)} --> ${time(c.to)}\n${safe(c.text)}\n`).join('\n');
  return format === 'vtt' ? `WEBVTT\n\n${body}` : body;
}
