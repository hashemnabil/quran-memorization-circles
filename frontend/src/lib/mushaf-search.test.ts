import assert from 'node:assert/strict';
import test from 'node:test';
import { createMushafSearch } from './mushaf-search.ts';

test('search ignores marks and spacing while preserving original text and page numbers', () => {
  const search = createMushafSearch([[1, 1, 1, 'بِسْمِ ٱللَّهِ'], [3, 2, 1, 'بِسْمِ ٱللَّهِ']]);
  assert.deepEqual(search('  بسم   ٱلله ', 1), [{ page: 1, surah: 1, ayah: 1, text: 'بِسْمِ ٱللَّهِ' }]);
  assert.deepEqual(search('بسم').map(result => result.page), [1, 3]);
  assert.deepEqual(search('ب'), []);
});
