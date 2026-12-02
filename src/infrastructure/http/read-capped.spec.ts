import { describe, expect, it } from 'vitest';
import { readCapped } from './read-capped.js';

describe('readCapped', () => {
  it('returns the whole body when it fits', async () => {
    expect(await readCapped(new Response('hello'), 10)).toEqual({
      text: 'hello',
      truncated: false,
    });
  });

  it('returns a body exactly at the cap untruncated', async () => {
    expect(await readCapped(new Response('hello'), 5)).toEqual({
      text: 'hello',
      truncated: false,
    });
  });

  it('cuts a longer body at the cap and says so', async () => {
    expect(await readCapped(new Response('hello world'), 5)).toEqual({
      text: 'hello',
      truncated: true,
    });
  });

  it('stops reading a stream that never ends', async () => {
    let pulls = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        controller.enqueue(new TextEncoder().encode('xxxxxxxxxx'));
      },
    });
    const body = await readCapped(new Response(endless), 25);

    expect(body.truncated).toBe(true);
    expect(body.text).toHaveLength(25);
    expect(pulls).toBeLessThan(10);
  });

  it('handles an empty body', async () => {
    expect(await readCapped(new Response(null), 5)).toEqual({ text: '', truncated: false });
  });
});
