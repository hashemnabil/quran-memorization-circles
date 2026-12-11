import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Preferences } from '@capacitor/preferences';

export interface MushafWord {
    id: string;
    surah: number;
    ayah: number;
    position: number;
    line: number;
    text: string;
    glyph: string;
    kind: string;
}
export interface MushafPage {
    page: number;
    words: MushafWord[];
    lines?: {
        number: number;
        type: string;
        surah?: number;
        centered?: boolean;
    }[];
}

export interface MushafDownloadRange {
    first: number;
    last: number;
}

export const fullMushafRange = { first: 1, last: 604 };
const cacheName = 'halaqat-mushaf-v2-1';
const downloadKey = 'mushaf.pending-download';
const pageError = 'تعذر تحميل صفحة المصحف. تحقق من اتصال الإنترنت ثم أعد المحاولة.';
const storageError = 'تعذر حفظ صفحة المصحف. تحقق من المساحة المتاحة على الجهاز.';
const directory = Directory.Data;
const fontMime = 'font/woff2';

interface AndroidAssets {
    origin: string;
    version: string;
    fonts: Record<string, string>;
}

let androidAssets: Promise<AndroidAssets | undefined> | undefined;
function getAndroidAssets() {
    if (Capacitor.getPlatform() !== 'android') return Promise.resolve(undefined);
    return androidAssets ??= fetch('/mushaf/android-assets.json').then(async response => {
        const body = response.ok ? (await response.text()).trimStart() : '';
        if (body.startsWith('{')) return JSON.parse(body) as AndroidAssets;
        // Development and older builds still contain their bundled fonts.
        return undefined;
    }).catch(error => {
        androidAssets = undefined;
        throw error;
    });
}

const fontPath = (page: number) => '/mushaf/fonts/' + page + '.woff2';
const nativeFolder = (assets: AndroidAssets) => 'mushaf-fonts/' + assets.version;
const nativeDownloads = new Map<number, Promise<Uint8Array<ArrayBuffer>>>();

function fontBytes(base64: string) {
    return Uint8Array.from(atob(base64), char => char.charCodeAt(0));
}

async function matchesFont(bytes: Uint8Array<ArrayBuffer>, expected: string) {
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    return hash === expected;
}

async function getNativeFont(assets: AndroidAssets, page: number) {
    const path = nativeFolder(assets) + '/' + page + '.woff2';
    try {
        const saved = await Filesystem.readFile({ path, directory });
        if (typeof saved.data === 'string') {
            const bytes = fontBytes(saved.data);
            if (await matchesFont(bytes, assets.fonts[page])) return bytes;
        }
    } catch { /* Missing or unreadable local file. */ }

    let base64: string;
    let bytes: Uint8Array<ArrayBuffer>;
    try {
        const response = await CapacitorHttp.get({
            url: assets.origin + fontPath(page),
            responseType: 'arraybuffer',
            connectTimeout: 15_000,
            readTimeout: 25_000,
        });
        if (response.status !== 200 || typeof response.data !== 'string') throw Error();
        base64 = response.data;
        bytes = fontBytes(base64);
        if (!(await matchesFont(bytes, assets.fonts[page]))) throw Error();
    } catch {
        throw Error(pageError);
    }

    // Publish only complete files, so a process killed mid-write can retry safely.
    const temporary = path + '.part';
    try {
        await Filesystem.writeFile({ path: temporary, directory, data: base64, recursive: true });
        await Filesystem.rename({ from: temporary, to: path, directory });
    } catch {
        throw Error(storageError);
    }
    return bytes;
}

export async function mushafAsset(url: string): Promise<Response> {
    const match = /^\/mushaf\/fonts\/(\d+)\.woff2$/.exec(url);
    if (match && Capacitor.getPlatform() === 'android') {
        const assets = await getAndroidAssets();
        if (assets) {
            const page = Number(match[1]);
            let pending = nativeDownloads.get(page);
            if (!pending) {
                pending = getNativeFont(assets, page).finally(() => nativeDownloads.delete(page));
                nativeDownloads.set(page, pending);
            }
            return new Response(await pending, { headers: { 'Content-Type': fontMime } });
        }
    }

    const cache = !Capacitor.isNativePlatform() && typeof caches !== 'undefined'
        ? await caches.open(cacheName)
        : undefined;
    const saved = await cache?.match(url);
    if (saved) return saved;
    const response = await fetch(url).catch(() => { throw Error(pageError); });
    if (!response.ok) throw Error(pageError);
    await cache?.put(url, response.clone());
    return response;
}

export async function loadMushafPage(page: number): Promise<MushafPage> {
    const data = await (await mushafAsset('/mushaf/' + page + '.json')).json();
    if (data.page !== page || !Array.isArray(data.words)) throw Error('بيانات صفحة المصحف غير صالحة.');
    return data;
}

const fonts = new Map<number, Promise<void>>();
export function loadMushafFont(page: number): Promise<void> {
    if (!fonts.has(page)) {
        fonts.set(page, (async () => {
            const response = await mushafAsset(fontPath(page));
            const font = new FontFace('MushafPage' + page, await response.arrayBuffer());
            await font.load().catch(() => { throw Error(pageError); });
            document.fonts.add(font);
        })().catch(error => {
            fonts.delete(page);
            throw error;
        }));
    }
    return fonts.get(page)!;
}

function validRange(range: MushafDownloadRange) {
    return Number.isInteger(range.first) && Number.isInteger(range.last)
        && range.first >= 1 && range.last <= 604 && range.first <= range.last;
}

export async function pendingMushafDownload(): Promise<MushafDownloadRange | undefined> {
    if (!Capacitor.isNativePlatform()) return;
    const { value } = await Preferences.get({ key: downloadKey });
    const range = JSON.parse(value ?? 'null');
    if (range && validRange(range)) return range;
}

export async function mushafOfflineBytes() {
    if (Capacitor.isNativePlatform()) {
        const assets = await getAndroidAssets();
        if (!assets) return 0;
        const listing = await Filesystem.readdir({ path: nativeFolder(assets), directory }).catch(() => undefined);
        return listing?.files.reduce((bytes, file) =>
            bytes + (/^\d+\.woff2$/.test(file.name) ? file.size : 0), 0) ?? 0;
    }
    if (typeof caches === 'undefined') return 0;
    const cache = await caches.open(cacheName);
    let bytes = 0;
    for (const request of await cache.keys()) {
        const response = await cache.match(request);
        if (response) bytes += (await response.blob()).size;
    }
    return bytes;
}

export async function downloadMushaf(
    onProgress: (n: number) => void,
    signal?: AbortSignal,
    range = fullMushafRange,
) {
    if (!validRange(range)) throw Error('نطاق صفحات المصحف غير صالح.');
    const native = Capacitor.isNativePlatform();
    if (native) await Preferences.set({ key: downloadKey, value: JSON.stringify(range) });
    if (signal?.aborted) return;
    await mushafAsset('/mushaf/verse-pages.json');
    for (let page = range.first; page <= range.last; page++) {
        if (signal?.aborted) return;
        await loadMushafPage(page);
        if (signal?.aborted) return;
        await mushafAsset(fontPath(page));
        if (!signal?.aborted) onProgress(page - range.first + 1);
    }
    if (native && !signal?.aborted) await Preferences.remove({ key: downloadKey });
}
