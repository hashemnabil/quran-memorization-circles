import assert from 'node:assert/strict';
import { test } from 'node:test';
import { alignVoice, normalizeRecitation, recitationSpellings } from './voice-alignment.ts';

const expected = ['ٱلْحَمْدُ', 'لِلَّهِ', 'رَبِّ', 'ٱلْعَـٰلَمِينَ'].map(recitationSpellings);

test('an omission and a substitution attach to the correct mushaf word', () => {
  const omitted = alignVoice(expected, normalizeRecitation('الحمد رب العالمين'), 0);
  assert.deepEqual([...omitted.issues], [[1, 'omission']]);
  assert.equal(omitted.cursor, 4);
  const changed = alignVoice(expected, normalizeRecitation('الحمد على رب العالمين'), 0);
  assert.deepEqual([...changed.issues], [[1, 'word']]);
});

test('repeats, orthography, overlapping audio and stopping early do not deduct points', () => {
  const partial = alignVoice(expected, normalizeRecitation('الحمد الحمد لله'), 0);
  assert.equal(partial.cursor, 2);
  assert.equal(partial.issues.size, 0);
  const complete = alignVoice(expected, normalizeRecitation('الحمد لله رب العالمين'), partial.cursor);
  assert.equal(complete.cursor, 4);
  assert.equal(complete.issues.size, 0);
  assert.equal(alignVoice(expected, normalizeRecitation('العالمين'), 0).cursor, 0);
});
