import { isWorkingDay } from '@/lib/seguimiento/month-pace';
import { parseIso } from '@/lib/seguimiento/iso-date';
import type { IsoDate } from './types';

export interface NewPlanRequest { bakeDate: IsoDate; deliveryDates: IsoDate[]; skus: { code: string; name: string }[] }
export type Patch =
  | { action: 'lines'; changes: { lineId: number; final: number }[] }
  | { action: 'reviewed'; customerCodes: string[]; reviewed: boolean }
  | { action: 'flag'; customerCode: string; sku: string; on: boolean }
  | { action: 'approve' }
  | { action: 'reopen' };

type Invalid = { error: string };

const MAX_SKUS = 200;
const MAX_UNITS = 100_000;
const CODE = /^[A-Za-z0-9._\- ]{1,30}$/;

const record = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? v as Record<string, unknown> : {});
const isCode = (v: unknown): v is string => typeof v === 'string' && CODE.test(v);
const isDate = (v: unknown): v is IsoDate => {
  if (typeof v !== 'string') return false;
  try { parseIso(v); return true; } catch { return false; }
};
const unique = (values: string[]) => new Set(values).size === values.length;

export function parseNewPlan(body: unknown): NewPlanRequest | Invalid {
  const { bakeDate, deliveryDates, skus } = record(body);
  if (!isDate(bakeDate)) return { error: 'Fecha de horneado inválida' };
  if (!Array.isArray(deliveryDates) || deliveryDates.length === 0 || deliveryDates.length > 7) return { error: 'Elige las fechas de entrega' };
  if (!deliveryDates.every(d => isDate(d) && d > bakeDate && isWorkingDay(d))) {
    return { error: 'Las entregas deben ser días hábiles posteriores al horneado' };
  }
  if (!unique(deliveryDates)) return { error: 'Fechas de entrega repetidas' };
  if (!Array.isArray(skus) || skus.length === 0 || skus.length > MAX_SKUS) return { error: 'Elige al menos un SKU' };
  const parsed = skus.map(record);
  if (!parsed.every(s => isCode(s.code) && typeof s.name === 'string')) return { error: 'SKU inválido' };
  const list = parsed.map(s => ({ code: s.code as string, name: (s.name as string).slice(0, 120) }));
  if (!unique(list.map(s => s.code))) return { error: 'SKUs repetidos' };
  return { bakeDate, deliveryDates: deliveryDates as IsoDate[], skus: list };
}

export function parsePatch(body: unknown): Patch | Invalid {
  const b = record(body);
  const invalid = { error: 'Datos inválidos' };
  switch (b.action) {
    case 'approve':
    case 'reopen':
      return { action: b.action };
    case 'flag':
      return isCode(b.customerCode) && isCode(b.sku) && typeof b.on === 'boolean'
        ? { action: 'flag', customerCode: b.customerCode, sku: b.sku, on: b.on } : invalid;
    case 'reviewed':
      return Array.isArray(b.customerCodes) && b.customerCodes.length > 0 && b.customerCodes.length <= 2000
        && b.customerCodes.every(isCode) && typeof b.reviewed === 'boolean'
        ? { action: 'reviewed', customerCodes: b.customerCodes, reviewed: b.reviewed } : invalid;
    case 'lines': {
      if (!Array.isArray(b.changes) || b.changes.length === 0 || b.changes.length > 5000) return invalid;
      const changes = b.changes.map(record);
      const valid = changes.every(c => Number.isInteger(c.lineId) && (c.lineId as number) > 0
        && Number.isInteger(c.final) && (c.final as number) >= 0 && (c.final as number) <= MAX_UNITS);
      return valid
        ? { action: 'lines', changes: changes.map(c => ({ lineId: c.lineId as number, final: c.final as number })) }
        : { error: 'La cantidad debe ser un entero de 0 o más' };
    }
    default:
      return invalid;
  }
}
