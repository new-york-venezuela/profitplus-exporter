export type IsoDate = string;
export interface SaleDay { customerCode: string; sku: string; date: IsoDate; units: number }
export interface Customer {
  code: string; name: string; sellerName: string; segmentCode: string | null; route: number | null;
  inactive: boolean; consignmentRoot: { code: string; name: string } | null;
}
/** A store, or a whole consignment chain. `units` has one value per period, oldest first. */
export interface Buyer { code: string; name: string; sellerName: string; units: number[] }
export interface SkuContext { sku: string; weekly: number; similar: number | null; opportunity: boolean; returnRate: number | null }
export interface Opportunity {
  customerCode: string; name: string; sellerName: string; sku: string; weekly: number; similar: number | null; returnRate: number | null;
}
export interface SuggestedItem { sku: string; periods: number[]; buyers: Buyer[]; suggested: number; error: number | null }
export interface PlanItem extends SuggestedItem { final: number }
export interface NewPlan {
  bakeDate: IsoDate; deliveryDates: IsoDate[]; dataThrough: IsoDate;
  skus: { code: string; name: string }[];
  periodDates: IsoDate[]; // first delivery weekday of each period, oldest first
  items: SuggestedItem[];
  opportunities: Opportunity[];
}
export interface Plan extends Omit<NewPlan, 'items'> {
  id: number; status: 'draft' | 'approved'; orderNumber: number | null;
  approvedBy: string | null; approvedAt: number | null;
  items: PlanItem[]; flags: { customerCode: string; sku: string }[];
}
