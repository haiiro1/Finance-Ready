import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cachedFetch, clearApiCache, setCacheOwner } from './apiCache';

const server = vi.fn<typeof fetch>();
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const read = async (url = '/cards') => (await cachedFetch(url)).json();

beforeEach(() => {
  clearApiCache();
  server.mockReset();
  server.mockImplementation(async () => reply({ n: server.mock.calls.length }));
  vi.stubGlobal('fetch', server);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('repeats and simultaneous reads ask the server once', async () => {
  await Promise.all([read(), read()]);
  expect(await read()).toEqual({ n: 1 });
  expect(server).toHaveBeenCalledTimes(1);
});

test('saving anything, another person signing in and time passing all ask again', async () => {
  await read();
  await cachedFetch('/loans', { method: 'POST' });
  expect(await read()).toEqual({ n: 3 });

  setCacheOwner(1);
  await read();
  setCacheOwner(1);
  await read();
  setCacheOwner(2);
  expect(await read()).toEqual({ n: 5 });

  vi.useFakeTimers({ now: Date.now() + 3 * 60 * 1000 });
  expect(await read()).toEqual({ n: 6 });
});

test('a read that was on its way while something was saved is not kept', async () => {
  let arrive: (response: Response) => void = () => undefined;
  server.mockImplementationOnce(() => new Promise((resolve) => (arrive = resolve)));
  const old = read();
  await cachedFetch('/loans', { method: 'PATCH' });
  arrive(reply({ n: 'before the change' }));
  await old;
  expect(await read()).not.toEqual({ n: 'before the change' });
});

test('failures and partial answers are asked again', async () => {
  server.mockResolvedValueOnce(reply({}, 500));
  server.mockResolvedValueOnce(reply({ errors: { cards: 'x' } }));
  await read();
  await read();
  expect(await read()).toEqual({ n: 3 });
});
