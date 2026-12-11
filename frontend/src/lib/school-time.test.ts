import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatGazaAppointment, gazaDateTimeToIso, toGazaInputDateTime } from './school-time';

test('committee times round-trip through Gaza winter and summer clock rules', () => {
  assert.equal(toGazaInputDateTime('2026-01-15T09:00:00Z'), '2026-01-15T11:00');
  assert.equal(toGazaInputDateTime('2026-07-15T09:00:00Z'), '2026-07-15T12:00');
  assert.equal(gazaDateTimeToIso('2026-01-15T11:00'), '2026-01-15T09:00:00.000Z');
  assert.equal(gazaDateTimeToIso('2026-07-15T12:00'), '2026-07-15T09:00:00.000Z');
  assert.equal(toGazaInputDateTime('2026-01-15T22:30:00Z'), '2026-01-16T00:30');
  assert.match(formatGazaAppointment('2026-01-15T09:00:00Z'), /بتوقيت غزة$/);
});

test('unchanged appointments preserve exact timestamps and invalid wall times are rejected', () => {
  assert.equal(gazaDateTimeToIso('2026-01-15T11:00', '2026-01-15T09:00:23Z'), '2026-01-15T09:00:23.000Z');
  assert.throws(() => gazaDateTimeToIso('2026-02-30T11:00'));
  assert.throws(() => gazaDateTimeToIso('2024-04-20T02:30'));
});
