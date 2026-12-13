export type IsoDate = string;
export interface SaleDay { customerCode: string; sku: string; date: IsoDate; units: number }
export interface Customer {
  code: string; name: string; sellerName: string; segmentCode: string | null; route: number | null;
  inactive: boolean; consignmentRoot: { code: string; name: string } | null;
}
export type LineType = 'regular' | 'otros' | 'consignacion';
export interface SuggestedLine { lineType: LineType; customerCode: string; sku: string; deliveryDate: IsoDate; suggested: number;
  average?: number | null; median?: number | null; // regular lines only, over the days the customer was invoiced
}
// customerCode is '' for 'otros' and the chain root code for 'consignacion'.
export interface SkuContext { sku: string; weekly: number; similar: number | null; opportunity: boolean; returnRate: number | null }
export interface PlanCustomer { code: string; name: string; sellerName: string; context: SkuContext[]; reviewed: boolean }
export interface PlanLine extends SuggestedLine { id: number; final: number }
export interface NewPlan {
  bakeDate: IsoDate; deliveryDates: IsoDate[]; dataThrough: IsoDate;
  skus: { code: string; name: string }[];
  errors: Record<string, number | null>; // sku -> typical error, 0.12 = 12%
  chains: { code: string; name: string }[]; // consignment chains behind the 'consignacion' lines
  customers: Omit<PlanCustomer, 'reviewed'>[];
  lines: SuggestedLine[];
}
export interface Plan extends Omit<NewPlan, 'customers' | 'lines'> {
  id: number; status: 'draft' | 'approved'; orderNumber: number | null;
  approvedBy: string | null; approvedAt: number | null;
  customers: PlanCustomer[]; lines: PlanLine[]; flags: { customerCode: string; sku: string }[];
}
