import { describe, expect, test } from 'bun:test';
import { parseMatrizFilter } from '../matriz-filter';

const p = (qs: string) => parseMatrizFilter(new URLSearchParams(qs));

describe('parseMatrizFilter', () => {
  test('a positive integer seller key is accepted', () => expect(p('vendedor=12').vendedor).toBe(12));
  test('blank or missing is null', () => {
    expect(p('vendedor=').vendedor).toBeNull();
    expect(p('').vendedor).toBeNull();
  });
  test('non-numeric, negative, zero and fractional values are null', () => {
    for (const v of ['abc', '-3', '0', '1.5', '1e3']) expect(p(`vendedor=${v}`).vendedor).toBeNull();
  });
  test('a value beyond int32 is null (mssql would throw)', () => {
    expect(p('vendedor=2147483648').vendedor).toBeNull();
    expect(p('vendedor=2147483647').vendedor).toBe(2147483647);
  });
});
