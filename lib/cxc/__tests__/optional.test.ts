import { describe, test, expect } from 'bun:test';
import { orNull } from '../optional';

describe('orNull', () => {
  test('returns the value when the read succeeds', async () => {
    expect(await orNull('x', async () => 5)).toBe(5);
  });
  test('returns null instead of throwing when the read fails (e.g. migrations not applied yet)', async () => {
    const original = console.error;
    const logged: unknown[][] = [];
    console.error = (...a: unknown[]) => { logged.push(a); };
    try {
      expect(await orNull('retención', async () => { throw new Error('Invalid object name'); })).toBeNull();
    } finally {
      console.error = original;
    }
    expect(logged).toHaveLength(1);
  });
});
