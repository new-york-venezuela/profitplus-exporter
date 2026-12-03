export type Source = 'actual' | 'legacy';

export interface PurchaseLine {
  source: Source;
  docNum: string;
  renglon: number;
  coArt: string;
  artDes: string;
  coUni: string;
  coMone: string;
  /** YYYY-MM-DD */
  fecEmis: string;
  /** Always BSD in the ERP, even on USD invoices. */
  costUnitBsd: number;
  /** Original-currency cost (USD on USD invoices). */
  costUnitOm: number | null;
  quantity: number;
  supplier: string | null;
}

export type Unidad = 'KG' | 'LTS' | 'UNID';

export interface MappingRow {
  nombre: string;
  categoria: 'Insumo' | 'Empaque';
  unidad: Unidad;
  coArtActual: string[];
  coArtLegacy: string[];
  nota: string;
  precioFijoUsd: number | null;
  gramosPorPieza: number | null;
  unidadesPorPaquete: number | null;
}

export type DiscardReason = 'unidad' | 'atipica' | 'moneda' | 'fecha' | 'sin_tasa';

export interface PricedLine extends PurchaseLine {
  priceUsd: number;
}

/** Bs per 1 USD for the given source and date, or null when unknown. */
export type RateFor = (source: Source, dateKey: string) => number | null;
