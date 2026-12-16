import 'server-only';
import { ApiError, erpnextFetch } from '@/lib/erpnext';
import { savedDraft } from '@/lib/drafts/result';
import { manualPaidField, manualPaidValue, type ManualPaymentHistoryEntry, type ManualPaymentMarker } from './manual-payment-marker';

type Field = { fieldname: string; fieldtype: string; allow_on_submit?: number; read_only?: number };
type Meta = { name: string; track_changes?: number; fields?: Field[] };
type Version = { name: string; creation: string; owner: string; data: string };
type DocumentInfo = { permissions?: { write?: boolean | number }; versions?: Version[] };

export async function salesInvoiceManualPaymentMeta() {
  const { docs } = await erpnextFetch<{ docs?: Meta[] }>('method/frappe.desk.form.load.getdoctype?doctype=Sales%20Invoice');
  const meta = docs?.find(doc => doc.name === 'Sales Invoice');
  if (!meta || !Array.isArray(meta.fields)) throw new ApiError(502, 'ERPNext не върна метаданните за Sales Invoice.');
  return { field: meta.fields.find(field => field.fieldname === manualPaidField), tracksChanges: Number(meta.track_changes) === 1 };
}

function markerHistory(versions: Version[] = []): ManualPaymentHistoryEntry[] {
  return versions.flatMap(version => {
    if (!version.name || !version.owner || !version.creation || typeof version.data !== 'string') return [];
    try {
      const { changed } = JSON.parse(version.data) as { changed?: unknown[] };
      const change = Array.isArray(changed) ? changed.find(row => Array.isArray(row) && row[0] === manualPaidField) : undefined;
      if (!Array.isArray(change)) return [];
      const before = manualPaidValue(change[1]);
      const after = manualPaidValue(change[2]);
      return after === undefined || before === after ? []
        : [{ id: version.name, user: version.owner, at: version.creation, marked: after }];
    } catch { return []; }
  });
}

function validateId(id: string) {
  if (!id || id.length > 140 || id === '.' || id === '..' || /[\\/]/.test(id)) throw new ApiError(404, 'Фактурата не е намерена.');
}

export async function readManualPayment(id: string): Promise<ManualPaymentMarker> {
  validateId(id);
  const { invoice } = await savedDraft(id);
  const marked = invoice.manuallyPaid;
  let meta: Awaited<ReturnType<typeof salesInvoiceManualPaymentMeta>>;
  let info: DocumentInfo;
  try {
    meta = await salesInvoiceManualPaymentMeta();
    if (meta.field?.fieldtype !== 'Check') {
      return { marked, canChange: false, reason: `В Sales Invoice е необходимо поле ${manualPaidField} от тип Check.`, history: [] };
    }
    const result = await erpnextFetch<{ docinfo?: DocumentInfo }>(
      `method/frappe.desk.form.load.get_docinfo?${new URLSearchParams({ doctype: 'Sales Invoice', name: id })}`,
    );
    if (!result.docinfo || !Array.isArray(result.docinfo.versions)) throw new ApiError(502, 'ERPNext не върна историята на фактурата.');
    info = result.docinfo;
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) throw error;
    return { marked, canChange: false, history: [], reason: error instanceof ApiError && error.status === 403
      ? 'ERPNext отказа достъп до метаданните или историята на фактурата.'
      : 'Метаданните или историята на фактурата не могат да бъдат проверени в ERPNext.' };
  }
  const history = marked === undefined ? [] : markerHistory(info.versions);
  return { marked, history, canChange: false };
}
