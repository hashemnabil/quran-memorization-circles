import { env, pipeline } from '@huggingface/transformers';
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import runtime from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url';

env.allowLocalModels = false;
if (env.backends.onnx.wasm) {
  env.backends.onnx.wasm.numThreads = 1;
  env.backends.onnx.wasm.wasmPaths = { wasm, mjs: runtime };
}

const load = () => pipeline('automatic-speech-recognition', 'Rayen0/whisper-base-ar-quran-onnx', {
  dtype: 'q8',
  device: 'wasm',
  revision: '5bd7cf8f87512f0f951b0a03b485ff1bb895cc23',
  progress_callback: progress => {
    if (progress.status === 'progress' && progress.file.endsWith('.onnx')) {
      self.postMessage({ kind: 'download', bytes: progress.loaded, file: progress.file });
    }
  },
});
let model: ReturnType<typeof load> | undefined;

self.onmessage = async ({ data }: MessageEvent<{ audio?: Float32Array }>) => {
  try {
    const transcribe = await (model ??= load());
    if (!data.audio) {
      self.postMessage({ kind: 'ready' });
      return;
    }
    const result = await transcribe(data.audio, { language: 'arabic', task: 'transcribe' });
    self.postMessage({ kind: 'transcript', text: (Array.isArray(result) ? result[0] : result)?.text ?? '' });
  } catch {
    self.postMessage({ kind: 'error', stage: data.audio ? 'transcription' : 'loading' });
  }
};
