import { describe, test, expect } from 'bun:test';
import { clientesQuery } from '../retention-queries';

describe('clientesQuery', () => {
  test('entidad: left-joins Dim_LegalEntity so a customer without a legal entity is still listed, as its own group', () => {
    const q = clientesQuery('cliente_entidad');
    expect(q).toContain('LEFT JOIN dim.Dim_LegalEntity le ON le.LegalEntityKey = c.LegalEntityKey');
    expect(q).not.toMatch(/(?<!LEFT )JOIN dim\.Dim_LegalEntity/);
    expect(q).toContain("ISNULL(CAST(le.LegalEntityKey AS varchar(20)), 'c' + CAST(c.CustomerKey AS varchar(20))) AS GroupKey");
    expect(q).toContain('ISNULL(le.LegalEntityName, ISNULL(c.CustomerName, c.CustomerCode)) AS GroupName');
  });

  test('tienda: unchanged, one group per store', () => {
    const q = clientesQuery('cliente_tienda');
    expect(q).not.toContain('Dim_LegalEntity');
    expect(q).toContain('CAST(c.CustomerKey AS varchar(20)) AS GroupKey');
  });
});
