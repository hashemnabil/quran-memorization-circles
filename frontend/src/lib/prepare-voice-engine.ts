export function prepareVoiceEngine(onProgress: (mb: number) => void) {
  const engine = new Worker(new URL('./voice-recitation.worker.ts', import.meta.url), { type: 'module' });
  const downloaded = new Map<string, number>();
  let stop = () => {};
  const ready = new Promise<Worker>((resolve, reject) => {
    let timeout: number | undefined;
    stop = () => {
      window.clearTimeout(timeout);
      engine.terminate();
      reject(new Error('Voice model preparation stopped'));
    };
    const resetTimeout = () => {
      window.clearTimeout(timeout);
      timeout = window.setTimeout(() => stop(), 90_000);
    };
    engine.onerror = stop;
    engine.onmessage = ({ data }) => {
      if (data.kind === 'download') {
        resetTimeout();
        downloaded.set(data.file, data.bytes);
        onProgress(Math.floor([...downloaded.values()].reduce((sum, bytes) => sum + bytes, 0) / 1_000_000));
      } else if (data.kind === 'ready') {
        window.clearTimeout(timeout);
        engine.onmessage = null;
        engine.onerror = null;
        resolve(engine);
      } else if (data.kind === 'error') stop();
    };
    resetTimeout();
    const start = () => {
      resetTimeout();
      engine.postMessage({});
    };
    if (navigator.serviceWorker && import.meta.env.PROD && !navigator.serviceWorker.controller && !Capacitor.isNativePlatform()) {
      let active = true;
      const abort = stop;
      stop = () => { active = false; abort(); };
      window.clearTimeout(timeout);
      timeout = window.setTimeout(() => stop(), 600_000);
      void navigator.serviceWorker.ready.then(() => { if (active) start(); });
    } else start();
  });
  return { ready, stop };
}

export type VoicePreparation = ReturnType<typeof prepareVoiceEngine>;
import { Capacitor } from '@capacitor/core';
