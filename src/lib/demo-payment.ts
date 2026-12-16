import type { DemoPaymentStatus } from '@/types/demo-invoice';

export const demoPaymentStatuses: Record<DemoPaymentStatus, { label: string; color: string }> = {
  unpaid: { label: 'Неплатена', color: 'red' },
  partial: { label: 'Частично платена', color: 'amber' },
  paid: { label: 'Платена', color: 'green' },
};

export function paymentCurrencyDigits(currency: string) {
  return new Intl.NumberFormat('bg-BG', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
}

export function roundedPaymentUnits(amount: string, digits: number) {
  const [whole, fraction = ''] = amount.split('.');
  return BigInt(whole) * BigInt(`1${'0'.repeat(digits)}`)
    + BigInt(fraction.slice(0, digits).padEnd(digits, '0') || '0')
    + BigInt(fraction.charAt(digits) >= '5' ? 1 : 0);
}

export function paymentUnitsDecimal(units: bigint, digits: number) {
  if (digits === 0) return units.toString();
  const text = units.toString().padStart(digits + 1, '0');
  return `${text.slice(0, -digits)}.${text.slice(-digits)}`;
}
