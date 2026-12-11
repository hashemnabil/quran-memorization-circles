import { createHash } from 'node:crypto';
import { lstat, readFile, readdir, realpath, rm, unlink, rmdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const staged = fileURLToPath(new URL('../android/app/src/main/assets/public', import.meta.url));
const root = resolve(staged, 'mushaf');
const fontDir = resolve(root, 'fonts');
const marker = resolve(root, 'android-assets.json');
const source = new URL(process.env.MUSHAF_ASSET_ORIGIN || process.env.VITE_SITE_URL || 'https://quran-frontend-sknr.onrender.com');
if (source.protocol !== 'https:' || source.username || source.password || source.pathname !== '/' || source.search || source.hash) {
    throw Error('Mushaf assets require an HTTPS origin.');
}
for (const path of [staged, root, resolve(staged, 'assets')]) {
    if (resolve(await realpath(path)) !== resolve(path)) throw Error('Unexpected Android staging path.');
}

const pages = Array.from({ length: 604 }, (_, index) => index + 1);
const assets = await lstat(fontDir).catch(error => {
    if (error.code !== 'ENOENT') throw error;
});
if (!assets) {
    const prepared = JSON.parse(await readFile(marker, 'utf8'));
    if (prepared.origin !== source.origin || !pages.every(page => /^[a-f0-9]{64}$/.test(prepared.fonts[page]))) {
        throw Error('Unexpected Mushaf manifest. Run Capacitor sync before staging Android assets.');
    }
    console.log('Android Mushaf assets already prepared.');
} else {
    if (!assets.isDirectory() || assets.isSymbolicLink() || resolve(await realpath(fontDir)) !== fontDir) {
        throw Error('Unexpected Android staging fonts directory.');
    }
    const entries = await readdir(fontDir, { withFileTypes: true });
    if (entries.length !== pages.length || entries.some(entry => !entry.isFile() || !/^[1-9]\d{0,2}\.woff2$/.test(entry.name))) {
        throw Error('Expected exactly 604 staged WOFF2 files.');
    }
    const fonts = {};
    let removedBytes = 0;
    for (const page of pages) {
        const data = await readFile(resolve(fontDir, page + '.woff2'));
        if (data.toString('ascii', 0, 4) !== 'wOF2') throw Error('Invalid WOFF2 page ' + page);
        fonts[page] = createHash('sha256').update(data).digest('hex');
        removedBytes += data.length;
    }
    const version = createHash('sha256').update(JSON.stringify(fonts)).digest('hex').slice(0, 24);
    await writeFile(marker, JSON.stringify({ version, origin: source.origin, fonts }));
    for (const page of pages) await unlink(resolve(fontDir, page + '.woff2'));
    await rmdir(fontDir);
    console.log(`Excluded ${removedBytes.toLocaleString('en-US')} bytes of Mushaf fonts from Android staging.`);
}

// The web build retains voice recitation. Android does not need the model or its worker.
const voiceDir = resolve(staged, 'voice-model');
const voiceAssets = await lstat(voiceDir).catch(error => {
    if (error.code !== 'ENOENT') throw error;
});
if (voiceAssets) {
    if (!voiceAssets.isDirectory() || voiceAssets.isSymbolicLink() || resolve(await realpath(voiceDir)) !== voiceDir) {
        throw Error('Unexpected Android voice model directory.');
    }
    await rm(voiceDir, { recursive: true });
}
await rm(resolve(staged, 'voice-mic-worklet.js'), { force: true });
for (const file of await readdir(resolve(staged, 'assets'))) {
    if (/^(?:voice-recitation\.worker-|ort-wasm-).+\.(?:js|mjs|wasm)$/.test(file)) {
        await unlink(resolve(staged, 'assets', file));
    }
}
