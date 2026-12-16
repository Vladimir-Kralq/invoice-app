export const manualPaidField = 'custom_nota_manually_paid';
export const manualPaidLabel = 'Платена (ръчно отбелязана)';

export function manualPaidValue(value: unknown): boolean | undefined {
  if (value === 1 || value === true || value === '1') return true;
  if (value === 0 || value === false || value === '0' || value === '' || value === null) return false;
  return undefined;
}

export type ManualPaymentHistoryEntry = { id: string; user: string; at: string; marked: boolean };
export type ManualPaymentMarker = {
  marked?: boolean;
  canChange: boolean;
  reason?: string;
  history: ManualPaymentHistoryEntry[];
};
