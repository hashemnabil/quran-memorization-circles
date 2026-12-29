import assert from 'node:assert/strict';
import { test } from 'node:test';
import { downloadMushaf, type MushafDownloadRange } from './mushaf.ts';

test('a stopped range download checks only the selected pages and can be resumed', async t => {
    const saved = new Map<string, Response>();
    const requested: string[] = [];
    t.mock.method(globalThis, 'fetch', async (url: string) => {
        requested.push(url);
        const page = Number(url.match(/(\d+)\.json$/)?.[1]);
        return Number.isNaN(page) ? new Response('asset') : Response.json({ page, words: [] });
    });
    Object.defineProperty(globalThis, 'caches', {
        configurable: true,
        value: { open: async () => ({
            match: async (url: string) => saved.get(url)?.clone(),
            put: async (url: string, response: Response) => { saved.set(url, response); },
        }) },
    });
    t.after(() => Reflect.deleteProperty(globalThis, 'caches'));

    const controller = new AbortController();
    const range: MushafDownloadRange = { first: 582, last: 583 };
    await downloadMushaf(() => controller.abort(), controller.signal, range);
    assert.deepEqual(requested, ['/mushaf/verse-pages.json', '/mushaf/582.json', '/mushaf/fonts/582.woff2']);
    const progress: number[] = [];
    await downloadMushaf(n => progress.push(n), undefined, range);
    assert.deepEqual(progress, [1, 2]);
    assert.deepEqual(requested.slice(3), ['/mushaf/583.json', '/mushaf/fonts/583.woff2']);
});
