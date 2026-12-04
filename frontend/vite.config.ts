import { releaseVersion } from './scripts/release-version.mjs';
import { defineConfig, loadEnv, type ProxyOptions } from 'vite';
import { productionCsp } from './src/lib/security-csp';
import { adhanRecordings, adhanRecordingUrl, type AdhanRecording } from './src/lib/adhan-recordings';
import react from '@vitejs/plugin-react';
import path from 'path';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import voiceModel from './voice-model.json';

const BACKEND = process.env.VITE_PROXY_TARGET || 'http://127.0.0.1:3000';

/**
 * A client that navigates away mid-request makes http-proxy emit an unhandled
 * `ECONNRESET`, which would take the whole dev server down. Swallow it.
 */
function proxy(options: ProxyOptions = {}): ProxyOptions {
  return {
    target: BACKEND,
    changeOrigin: true,
    ...options,
    configure: (proxyServer) => {
      proxyServer.on('error', (err) => {
        if ((err as NodeJS.ErrnoException).code !== 'ECONNRESET') {
          console.warn('[proxy]', err.message);
        }
      });
    },
  };
}

export default defineConfig({
  worker: { format: 'es' },
  define: {
    'import.meta.env.VITE_APP_VERSION': JSON.stringify(releaseVersion().version),
    'import.meta.env.VITE_APP_BUILD': JSON.stringify(process.env.ANDROID_VERSION_CODE || process.env.VERSION_CODE || process.env.GITHUB_SHA?.slice(0,12) || 'local'),
    'import.meta.env.VITE_ANDROID_FCM_CONFIGURED': JSON.stringify(
      process.env.VITE_ANDROID_FCM_CONFIGURED === 'true' || existsSync(path.resolve(__dirname, 'android/app/google-services.json')) ? 'true' : 'false',
    ),
    'import.meta.env.VITE_SITE_URL': JSON.stringify((process.env.VITE_SITE_URL || 'https://quran-frontend-sknr.onrender.com').replace(/\/$/, '')),
  },
  plugins: [react(), {
    name: 'production-content-security-policy',
    apply: 'build',
    transformIndexHtml(html) {
      if (!/^\s*<!doctype html>/i.test(html)) throw new Error('index.html must start with the HTML doctype so the browser applies the head content security policy');
      const env = { ...loadEnv('production', process.cwd(), 'VITE_'), ...process.env };
      const siteUrl = (env.VITE_SITE_URL || 'https://quran-frontend-sknr.onrender.com').replace(/\/$/, '');
      return {
        html: html.replace(/__SITE_URL__/g, siteUrl),
        tags: [
          { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: productionCsp(env.VITE_API_URL, env.VITE_SOCKET_URL) }, injectTo: 'head-prepend' as const },
          { tag: 'link', attrs: { rel: 'canonical', href: `${siteUrl}/` } },
          { tag: 'meta', attrs: { property: 'og:url', content: `${siteUrl}/` } },
        ],
      };
    },
  }, {
    name: 'complete-offline-shell',
    generateBundle(_options, bundle) {
      const schoolPhotos = Array.from({ length: 7 }, (_, index) => `/onboarding/school-${index + 1}.webp`);
      const photoDigest = createHash('sha256');
      for (const photo of schoolPhotos) photoDigest.update(readFileSync(path.join(__dirname, 'public', photo)));
      const template = readFileSync(path.resolve(__dirname, 'src/service-worker.template.js'), 'utf8')
        + `\n// School photos: ${photoDigest.digest('hex')}\n`;
      const assets = Object.keys(bundle).filter((name) => /\.(?:js|css|woff2)$/.test(name)).sort().map((name) => `/${name}`);
      const voiceAssets = Object.entries(voiceModel.files).map(([file, bytes]) => {
        const asset = `/voice-model/${voiceModel.revision}/${file}`;
        const info = statSync(path.join(__dirname, 'public', asset), { throwIfNoEntry: false });
        if (!info?.size || (bytes !== null && info.size !== bytes)) {
          throw new Error(`Missing or incomplete bundled model file ${asset}. Run npm run prebuild.`);
        }
        return asset;
      });
      voiceAssets.push('/voice-mic-worklet.js', ...Object.keys(bundle)
        .filter(name => /^assets\/ort-wasm.*\.(?:mjs|wasm)$/.test(name)).map(name => `/${name}`));
      const adhanAssets = (Object.keys(adhanRecordings) as AdhanRecording[]).map(adhanRecordingUrl);
      assets.push(...schoolPhotos);
      const onboardingAssets = ['/onboarding/school-emblem-transparent.png'];
      const digest = createHash('sha256').update(template).update(JSON.stringify([...assets, ...voiceAssets]));
      for (const recording of [...adhanAssets, ...onboardingAssets]) digest.update(recording).update(readFileSync(path.join(__dirname, 'public', recording)));
      digest.update(readFileSync(path.resolve(__dirname, 'public/voice-mic-worklet.js')));
      const worker = template.replace('__SHELL_CACHE_NAME__', `quran-circles-shell-${digest.digest('hex').slice(0, 20)}`)
        .replace('__PRECACHE_ASSETS__', JSON.stringify([...assets, ...voiceAssets, '/theme-init.js', '/favicon.svg', '/manifest.webmanifest', '/brand-logo.png', '/prayer-mosque.jpg', '/icons/icon-192.png', '/icons/icon-512.png', ...onboardingAssets, ...adhanAssets, '/sounds/calm.wav', '/sounds/electronic.wav', '/sounds/clear.wav', '/sounds/school.wav', '/sounds/soft.wav', '/sounds/bright.wav', '/sounds/pulse.wav']));
      this.emitFile({ type: 'asset', fileName: 'service-worker.js', source: worker });
      const siteUrl = (process.env.VITE_SITE_URL || 'https://quran-frontend-sknr.onrender.com').replace(/\/$/, '');
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: `User-agent: *\nAllow: /\nSitemap: ${siteUrl}/sitemap.xml\n` });
      this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${siteUrl}/</loc></url><url><loc>${siteUrl}/about</loc></url><url><loc>${siteUrl}/privacy</loc></url></urlset>\n` });
    },
    writeBundle(options) {
      const output = typeof options.dir === 'string' ? options.dir : path.resolve(__dirname, 'dist');
      const wellKnown = path.resolve(output, '.well-known');
      mkdirSync(wellKnown, { recursive: true });
      writeFileSync(path.resolve(wellKnown, 'assetlinks.json'), readFileSync(path.resolve(__dirname, 'public/.well-known/assetlinks.json')));
    },
  }],
  resolve: {
    alias: { '@': path.resolve(__dirname, './src'), 'onnxruntime-web/webgpu': 'onnxruntime-web/wasm' },
  },
  server: {
    port: 5173,
    // Keeps the dev origin identical to the app origin, so no CORS in development.
    proxy: {
      '/api': proxy(),
      '/uploads': proxy(),
      '/socket.io': proxy({ ws: true }),
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        // Charts and the socket client are heavy and rarely change; keeping them
        // in separate chunks lets the browser cache them across deployments.
        manualChunks: {
          react: ['react', 'react-dom', 'react-router-dom'],
          charts: ['recharts'],
          data: ['@tanstack/react-query', 'axios', 'socket.io-client'],
        },
      },
    },
  },
});
