import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';

interface PageWord {
  kind: string;
  surah: number;
  ayah: number;
  text: string;
}

export function mushafSearchIndex(mushafDir: string): Plugin {
  const id = 'virtual:mushaf-search-index';
  const resolved = '\0' + id;
  return {
    name: 'mushaf-search-index',
    resolveId(source) {
      return source === id ? resolved : undefined;
    },
    load(source) {
      if (source !== resolved) return;
      const index: [number, number, number, string][] = [];
      for (let page = 1; page <= 604; page++) {
        const file = resolve(mushafDir, page + '.json');
        this.addWatchFile(file);
        const { words } = JSON.parse(readFileSync(file, 'utf8')) as { words: PageWord[] };
        const verses = new Map<string, PageWord[]>();
        for (const word of words) {
          if (word.kind !== 'word') continue;
          const key = word.surah + ':' + word.ayah;
          const verse = verses.get(key);
          if (verse) verse.push(word);
          else verses.set(key, [word]);
        }
        for (const verse of verses.values()) {
          index.push([page, verse[0].surah, verse[0].ayah, verse.map(word => word.text).join(' ')]);
        }
      }
      return 'export default ' + JSON.stringify(index);
    },
  };
}
