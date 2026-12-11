export type MushafSearchResult = { page: number; surah: number; ayah: number; text: string };
type Entry = readonly [page: number, surah: number, ayah: number, text: string];

export function normalizeMushafSearch(value: string) {
  return value.replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '').replace(/[أإآٱ]/g, 'ا').trim().replace(/\s+/g, ' ');
}

export function createMushafSearch(entries: readonly Entry[]) {
  const normalized = entries.map(entry => normalizeMushafSearch(entry[3]));
  return (term: string, limit = 60): MushafSearchResult[] => {
    const query = normalizeMushafSearch(term);
    const results: MushafSearchResult[] = [];
    if (query.length < 2) return results;
    for (let i = 0; i < entries.length && results.length < limit; i++) {
      if (!normalized[i].includes(query)) continue;
      const [page, surah, ayah, text] = entries[i];
      results.push({ page, surah, ayah, text });
    }
    return results;
  };
}

let index: Promise<ReturnType<typeof createMushafSearch>> | undefined;
export async function searchMushaf(term: string) {
  index ??= import('virtual:mushaf-search-index').then(({ default: entries }) => createMushafSearch(entries)).catch(error => {
    index = undefined;
    throw error;
  });
  return (await index)(term);
}
