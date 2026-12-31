/** Answers like Ollama, on this computer, without a model. Each test decides what the model "writes". */
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export interface Asked { system: string; prompt: string; properties: Record<string, unknown>; options: Record<string, number>; model: string }
export interface FakeOllama { address: string; requests: { route: string; body: Record<string, unknown> }[]; models: object[]; close(): void }

export async function fakeOllama(models: object[], write: (asked: Asked) => unknown | Promise<unknown>): Promise<FakeOllama> {
  const fake: FakeOllama = { address: '', requests: [], models, close: () => { server.closeAllConnections(); server.close(); } };
  const server = http.createServer(async (req, res) => {
    let text = '';
    for await (const chunk of req) text += chunk;
    const body = text ? JSON.parse(text) as Record<string, any> : {};
    fake.requests.push({ route: `${req.method} ${req.url}`, body });
    const send = (...lines: object[]) => { for (const l of lines) res.write(`${JSON.stringify(l)}\n`); res.end(); };
    if (req.url === '/api/tags') return send({ models: fake.models });
    if (req.url !== '/api/chat') return send({ status: 'success' });
    const answer = await write({ system: body['messages'][0].content, prompt: body['messages'][1].content, properties: body['format'].properties, options: body['options'], model: body['model'] });
    if (answer instanceof Error) return send({ error: answer.message });
    const reply = typeof answer === 'string' ? answer : JSON.stringify(answer);
    // Real replies arrive in small pieces, which can also split a letter.
    send({ message: { content: reply.slice(0, 5) } }, { message: { content: reply.slice(5) } }, { message: { content: '' }, done: true, done_reason: typeof answer === 'string' ? 'length' : 'stop' });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  fake.address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return fake;
}

/** The numbered lines of a request, without the number and the speaker. */
export const linesOf = (prompt: string): Record<string, string> => Object.fromEntries([...prompt.matchAll(/^\[(\d+)\] (?:[^:\n]+: )?(.*)$/gm)].map((m) => [m[1]!, m[2]!]));
