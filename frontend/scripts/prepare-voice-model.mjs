import { createWriteStream } from 'node:fs';
import { mkdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const manifest = JSON.parse(await readFile(new URL('../voice-model.json', import.meta.url), 'utf8'));
const root = fileURLToPath(new URL(`../public/voice-model/${manifest.revision}/`, import.meta.url));
const source = `https://huggingface.co/${manifest.repository}/resolve/${manifest.revision}/`;

async function verify(path, expectedSize) {
  if (expectedSize !== null) {
    if ((await stat(path)).size !== expectedSize) throw new Error('Unexpected model file size');
  } else if (path.includes('.json')) {
    JSON.parse(await readFile(path, 'utf8'));
  } else {
    if (!(await readFile(path, 'utf8')).includes('Apache License')) throw new Error('Unexpected model license');
  }
}

async function stage(file, size) {
  const destination = join(root, file);
  try {
    await verify(destination, size);
    return;
  } catch { /* Missing or incomplete downloads are replaced. */ }
  await mkdir(dirname(destination), { recursive: true });
  const temporary = destination + '.' + process.pid + '.part';
  try {
    const response = await fetch(source + file + '?download=true', { signal: AbortSignal.timeout(600_000) });
    if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
    await pipeline(Readable.fromWeb(response.body), createWriteStream(temporary));
    await verify(temporary, size);
    await rename(temporary, destination);
  } catch (error) {
    throw new Error(`Could not bundle the voice model file ${file}`, { cause: error });
  } finally {
    await rm(temporary, { force: true });
  }
}

const files = await Promise.allSettled(Object.entries(manifest.files).map(([file, size]) => stage(file, size)));
const failed = files.find(result => result.status === 'rejected');
if (failed) throw failed.reason;
console.log('Voice model files are ready for packaging.');
