/** Format decimal totals without converting the entire sum to a JS Number. */
export function summaryMoney(amount: string, currency: string) {
  const formatter = new Intl.NumberFormat('bg-BG', { style: 'currency', currency });
  const digits = formatter.resolvedOptions().maximumFractionDigits ?? 2;
  const negative = amount.startsWith('-');
  const [whole, fraction = ''] = amount.replace(/^-/, '').split('.');
  const scale = BigInt(10) ** BigInt(digits);
  let units = BigInt(whole) * scale + BigInt(fraction.slice(0, digits).padEnd(digits, '0') || '0');
  if (Number(fraction[digits] || '0') >= 5) units++;
  const integral = units / scale;
  const minor = (units % scale).toString().padStart(digits, '0');
  const signed = negative ? integral === BigInt(0) ? -0 : -integral : integral;
  return formatter.formatToParts(signed).map(part => part.type === 'fraction' ? minor : part.value).join('');
}
