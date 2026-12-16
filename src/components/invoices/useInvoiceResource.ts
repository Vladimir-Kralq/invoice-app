'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/client';

/** Keyed state prevents old-filter values flashing while the next request starts. */
export function useInvoiceResource<T>(url: string, revision: number) {
  const key = `${url}#${revision}`;
  const [state, setState] = useState<{ key: string; data?: T; error?: string }>();
  useEffect(() => {
    const controller = new AbortController();
    api<T>(url, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setState({ key, data });
    }).catch((error: Error) => {
      if (!controller.signal.aborted) setState({ key, error: error.message });
    });
    return () => controller.abort();
  }, [url, key]);
  const current = state?.key === key ? state : undefined;
  return { data: current?.data, error: current?.error, loading: !current };
}
