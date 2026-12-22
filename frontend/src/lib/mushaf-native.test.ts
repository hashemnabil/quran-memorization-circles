import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

test('Android resumes a failed download and shares saved fonts across reader sessions', async t => {
    const font = Buffer.from('wOF2 example font fixture');
    const hash = createHash('sha256').update(font).digest('hex');
    const files = new Map<string, string>();
    const preferences = new Map<string, string>();
    const requests: string[] = [];
    let online = true;
    const plugins = {
        CapacitorHttp: {
            get: ({ url }: { url: string }) => {
                requests.push(url);
                if (!online) throw new Error('Offline');
                return { status: 200, data: font.toString('base64') };
            },
        },
        Filesystem: {
            readFile: ({ path }: { path: string }) => {
                const data = files.get(path);
                if (!data) throw new Error('Missing');
                return { data };
            },
            writeFile: ({ path, data }: { path: string; data: string }) => files.set(path, data),
            rename: ({ from, to }: { from: string; to: string }) => {
                files.set(to, files.get(from)!);
                files.delete(from);
            },
            readdir: () => ({ files: [...files].map(([path, base64]) => ({
                name: path.split('/').at(-1),
                size: Buffer.from(base64, 'base64').length,
            })) }),
        },
        Preferences: {
            set: ({ key, value }: { key: string; value: string }) => preferences.set(key, value),
            get: ({ key }: { key: string }) => ({ value: preferences.get(key) ?? null }),
            remove: ({ key }: { key: string }) => preferences.delete(key),
        },
    };
    type BridgeMethod = (options: never) => unknown;
    Object.assign(globalThis, {
        androidBridge: {},
        Capacitor: {
            PluginHeaders: Object.entries(plugins).map(([name, methods]) => ({
                name, methods: Object.keys(methods).map(name => ({ name, rtype: 'promise' })),
            })),
            nativePromise: async (plugin: keyof typeof plugins, method: string, options: never) =>
                (plugins[plugin] as unknown as Record<string, BridgeMethod>)[method](options),
        },
    });
    t.mock.method(globalThis, 'fetch', async (url: string) => {
        if (url.endsWith('android-assets.json')) {
            return Response.json({ origin: 'https://example.test', version: 'test-version', fonts: { 582: hash, 583: hash } });
        }
        return Response.json({ page: Number(url.match(/(\d+)\.json$/)?.[1]), words: [] });
    });

    const { mushafAsset, downloadMushaf, pendingMushafDownload, mushafOfflineBytes } = await import('./mushaf.ts');
    const range = { first: 582, last: 583 };
    await assert.rejects(downloadMushaf(() => { online = false; }, undefined, range), /اتصال الإنترنت/);
    assert.deepEqual(await pendingMushafDownload(), range);
    assert.equal(await mushafOfflineBytes(), font.length);
    const teaching = await mushafAsset('/mushaf/fonts/582.woff2');
    // A fresh module instance has no in-memory download state.
    const restart = await import(String(new URL('./mushaf.ts?restart', import.meta.url))) as typeof import('./mushaf.ts');
    assert.deepEqual(await restart.pendingMushafDownload(), range);
    const reading = await restart.mushafAsset('/mushaf/fonts/582.woff2');
    assert.deepEqual(Buffer.from(await teaching.arrayBuffer()), font);
    assert.deepEqual(Buffer.from(await reading.arrayBuffer()), font);
    online = true;
    const progress: number[] = [];
    await restart.downloadMushaf(n => progress.push(n), undefined, range);
    assert.deepEqual(progress, [1, 2]);
    assert.equal(await pendingMushafDownload(), undefined);
    assert.deepEqual(requests.map(url => url.split('/').at(-1)), ['582.woff2', '583.woff2', '583.woff2']);
    assert.equal(await mushafOfflineBytes(), 2 * font.length);
});
