import { expect, test } from 'vitest';
import type { LiveEvent } from '../../src/core/engine.js';
import { LiveText } from '../../src/core/live.js';
import { LiveFeed } from '../../src/workers/live/feed.js';

const event = (text: string, start: number, end: number, final = true): LiveEvent => ({ text, start, end, final });

test('settled words continue a line until the sentence ends, someone answers or there is a pause', () => {
  const live = new LiveText();
  live.add('me', event('We could', 0, 1), 0);
  live.add('me', event('do it today.', 1.2, 2), 0);
  live.add('me', event('Or tomorrow', 2.2, 3), 0);
  live.add('others', event('Today', 3, 3.5), 0);
  live.add('me', event('fine', 3.6, 4), 0);
  live.add('me', event('then', 7, 8), 0);
  expect(live.lines.map((l) => `${l.track}: ${l.text}`)).toEqual(['me: We could do it today.', 'me: Or tomorrow', 'others: Today', 'me: fine', 'me: then']);
});

test('unsettled words are replaced, and removed once they are settled', () => {
  const live = new LiveText();
  live.add('me', event('We', 1, 1.2, false), 10_000);
  live.add('others', event('Hm', 1, 1.2, false), 10_000);
  live.add('me', event('We are', 1, 1.5, false), 10_000);
  expect(live.snapshot(null).open).toEqual({ me: { startMs: 11_000, text: 'We are' }, others: { startMs: 11_000, text: 'Hm' } });
  live.add('me', event('We are.', 1, 1.5), 10_000);
  expect(live.snapshot(null)).toMatchObject({ lines: [{ startMs: 11_000, endMs: 11_500, text: 'We are.' }], open: { others: { text: 'Hm' } } });
  expect(live.open.me).toBeUndefined();
});

function feed() {
  const log: string[] = [];
  let sessions = 0;
  const f = new LiveFeed(() => { const n = ++sessions; return { push: () => [event(`s${n}`, 0, 0.1)], finish: () => [event(`end${n}`, 0, 0.1)] }; },
    (offset, events) => log.push(...events.filter((e) => e.text).map((e) => `${e.text}@${offset}`)), (from, to) => log.push(`skipped ${from}-${to}`));
  const push = (atMs: number, late = 0) => f.push({ pcm: new Int16Array(1600), atMs, sentAt: 0 }, late);
  return { log, push, f };
}

test('a new part of the recording starts a new session at the right time', () => {
  const { log, push, f } = feed();
  push(0); push(100); push(60_000);
  f.finish();
  expect(log).toEqual(['s1@0', 's1@0', 'end1@0', 's2@60000', 'end2@60000']);
});

test('skips ahead when more than 10 seconds behind, and says what was skipped', () => {
  const { log, push } = feed();
  push(0, 100); push(100, 9000); push(200, 11_000); push(300, 5000); push(400, 600); push(500, 200); push(600, 100);
  expect(log).toEqual(['s1@0', 's1@0', 'end1@0', 'skipped 200-500', 's2@500', 's2@500']);
});
