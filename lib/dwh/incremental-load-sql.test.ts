import { describe, expect, test } from 'bun:test';
import { INCREMENTAL_LOAD } from './incremental-load-sql';

describe('INCREMENTAL_LOAD', () => {
  test('a failing or not-yet-installed purchase price load must not stop the rest of the nightly batch', () => {
    expect(INCREMENTAL_LOAD).toMatch(/BEGIN TRY\s+EXEC dwh\.Load_Fact_PurchasePrice;\s+END TRY\s+BEGIN CATCH[\s\S]*RAISERROR[\s\S]*END CATCH/);
  });
  test('it still runs after the purchases fact', () => {
    expect(INCREMENTAL_LOAD.indexOf('Load_Fact_Purchases;')).toBeLessThan(INCREMENTAL_LOAD.indexOf('Load_Fact_PurchasePrice'));
  });
});
