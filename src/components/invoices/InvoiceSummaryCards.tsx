import { FileText, Wallet, Clock3, CircleCheck, RefreshCw } from 'lucide-react';
import { summaryMoney } from '@/lib/summary-money';
import type { InvoiceSummary } from '@/types/invoice-summary';

export default function InvoiceSummaryCards({ data, loading, error, currency, retry }: {
  data?: InvoiceSummary; loading: boolean; error?: string; currency: string; retry: () => void;
}) {
  const group = data?.currencies.find(g => g.currency === currency);
  const cards = [
    { label: 'Стойност · подадени фактури', icon: FileText, color: 'red',
      value: summaryMoney(group?.total || '0', currency), note: 'С включени кредитни известия' },
    { label: 'Непогасен баланс', icon: Wallet, color: 'amber',
      value: group?.outstanding.length ? group.outstanding.map(b => <span key={b.currency}>{summaryMoney(b.amount, b.currency)}</span>) : 'Няма подадени',
      note: 'По валута на клиентската сметка' },
    { label: 'Просрочени фактури', icon: Clock3, color: 'red', value: group?.overdue ?? 0,
      note: 'По статус от ERPNext' },
    { label: 'Платени фактури', icon: CircleCheck, color: 'green', value: group?.paid ?? 0,
      note: 'По статус „Платена“ от ERPNext' },
  ];
  return <section className="invoice-summary" aria-label="Обобщение за всички достъпни фактури" aria-busy={loading}>
    <div className="summary-caption"><span>Обобщение за всички резултати <b>· {currency}</b></span>
      <span>{loading ? 'Изчисляване от ERPNext…' : error ? 'Обобщението е недостъпно' : `${group?.count ?? 0} документа · ${group?.submitted ?? 0} подадени`}</span></div>
    <div className="stats">{cards.map(card => <div className="stat-card" key={card.label}>
      <div><span className="stat-label">{card.label}</span>
        {loading ? <div className="stat-skeleton skeleton" role="status"><span className="sr-only">Зареждане</span></div> :
          <strong className="stat-value">{error ? '—' : card.value}</strong>}
        <small>{card.note}</small></div>
      <span className={`stat-icon ${card.color}`}><card.icon size={19}/></span>
    </div>)}</div>
    {error && <div className="summary-error error" role="alert"><span>Обобщението не е изчислено: {error}</span>
      <button className="secondary" onClick={retry}><RefreshCw size={14}/> Опитайте отново</button></div>}
  </section>;
}
