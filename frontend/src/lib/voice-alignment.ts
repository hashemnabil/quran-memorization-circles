export type VoiceIssue = 'omission' | 'word' | 'warning';

export function normalizeRecitation(text: string) {
  return text.normalize('NFKC')
    .replace(/[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
    .replace(/[^\p{Script=Arabic}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean);
}

export function recitationSpellings(text: string) {
  const standard = normalizeRecitation(text).join('');
  const expanded = normalizeRecitation(text.replace(/ـٰ/g, 'ا').replace(/(?<![اىٰ])ٰ/g, 'ا')).join('');
  const spelling = expanded.replace(/و(?=اة)/g, '').replace(/اولايك/g, 'اوليك');
  return new Set([standard, expanded, spelling].filter(Boolean));
}

export function alignVoice(expected: ReadonlySet<string>[], heard: string[], cursor: number) {
  // A new audio window overlaps the previous one. Previously read words may
  // match again without being charged, while the unread suffix stays optional.
  const start = Math.max(0, cursor - 4);
  const end = Math.min(expected.length, cursor + heard.length + 200);
  const width = end - start + 1;
  const omissionCost = 0.8;
  const substitutionCost = 1.25;
  const sameCost = (actual: number, predicted: number) => Math.abs(actual - predicted) < 0.001;
  const costs = Array.from({ length: heard.length + 1 }, () => new Float32Array(width));
  for (let j = 1; j < width; j++) costs[0][j] = Math.max(0, start + j - cursor) * omissionCost;
  for (let i = 1; i <= heard.length; i++) {
    costs[i][0] = i;
    for (let j = 1; j < width; j++) {
      costs[i][j] = Math.min(
        costs[i - 1][j] + 1,
        costs[i][j - 1] + omissionCost,
        costs[i - 1][j - 1] + (expected[start + j - 1].has(heard[i - 1]) ? 0 : substitutionCost),
      );
    }
  }
  let j = Math.min(cursor - start, width - 1);
  for (let k = 0; k < width; k++) {
    if (costs[heard.length][k] < costs[heard.length][j] - 0.001) j = k;
  }
  const matched: number[] = [];
  const issues = new Map<number, VoiceIssue>();
  for (let i = heard.length; i > 0 || start + j > cursor;) {
    const index = start + j - 1;
    const equal = i > 0 && j > 0 && expected[index].has(heard[i - 1]);
    if (equal && sameCost(costs[i][j], costs[i - 1][j - 1])) {
      matched.push(index);
      i--;
      j--;
    } else if (i > 0 && sameCost(costs[i][j], costs[i - 1][j] + 1)) {
      i--;
    } else if (j > 0 && sameCost(costs[i][j], costs[i][j - 1] + omissionCost)) {
      if (index >= cursor) issues.set(index, 'omission');
      j--;
    } else if (i > 0 && j > 0) {
      if (index >= cursor) issues.set(index, 'word');
      i--;
      j--;
    } else break;
  }
  const lastMatch = matched[0] ?? -1;
  for (const index of issues.keys()) {
    if (index >= lastMatch) issues.delete(index);
    else if (matched.length < 2) issues.set(index, 'warning');
  }
  return { matched, issues, cursor: Math.max(cursor, lastMatch + 1) };
}
