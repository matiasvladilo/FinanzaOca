import { AlertCircle, LoaderCircle } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import type { InvoiceRecord } from '@/lib/gestion-locales/invoice-contract';
import { TRANSFER_API_PATH, type TransferEvent, type TransferInvoiceSummary, type TransferRecord } from '@/lib/gestion-locales/transfer-contract';
import { errorClass, secondaryButton } from '../facturas/invoice-ui';

export const currency = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP' });
export const timestamp = new Intl.DateTimeFormat('es-CL', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Santiago',
});
export const typeLabel: Record<TransferRecord['tipo'], string> = {
  factura: 'Asociado a factura',
  interno: 'Interno',
};

const states: Record<TransferRecord['estado'], [string, string]> = {
  pendiente: ['Pendiente', 'border-transparent bg-[var(--active-bg)] text-[var(--active-text)]'],
  confirmado: ['Confirmado', 'border-[var(--border-2)] text-green-700'],
  observado: ['Observado', 'border-[var(--risk-border)] text-[var(--risk-text)]'],
  cancelado: ['Cancelado', 'border-[var(--border-2)] text-[var(--text-2)]'],
};

export function calendarDate(value: string) {
  const [year, month, day] = value.split('-');
  return `${day}-${month}-${year}`;
}

export function TransferStatus({ estado }: { estado: TransferRecord['estado'] }) {
  const [label, styles] = states[estado];
  return <span className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-semibold ${styles}`}>{label}</span>;
}

type ResourceRows = { traspasos: TransferRecord; facturas: InvoiceRecord; eventos: TransferEvent; facturaVinculada: TransferInvoiceSummary };
type Result<T> = { kind: 'error'; message: string } | { kind: 'ready'; rows: T[]; more: boolean };
const loadErrors = {
  traspasos: 'No se pudieron cargar los traspasos.',
  facturas: 'No se pudieron cargar las facturas de origen.',
  eventos: 'No se pudo cargar la auditoría.',
  facturaVinculada: 'No se pudo cargar la factura vinculada.',
};

export function useTransferPage<Resource extends keyof ResourceRows>(
  resource: Resource, query: string | null, page: number, revision = 0,
) {
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ key: string; value: Result<ResourceRows[Resource]> }>();
  const params = new URLSearchParams(query ?? '');
  if (page > 1) params.set('pagina', String(page));
  const endpoint = query === null ? null : params.size ? `${TRANSFER_API_PATH}?${params}` : TRANSFER_API_PATH;
  const key = `${endpoint}:${revision}:${retry}`;

  useEffect(() => {
    if (endpoint === null) return;
    const url = endpoint;
    const controller = new AbortController();
    const fallback = loadErrors[resource];
    async function load() {
      try {
        const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
        const body = await response.json().catch(() => null);
        if (controller.signal.aborted) return;
        if (!response.ok || !Array.isArray(body?.[resource])) {
          setResult({ key, value: { kind: 'error', message: body?.message || fallback } });
          return;
        }
        setResult({ key, value: { kind: 'ready', rows: body[resource], more: body.hayMas === true } });
      } catch {
        if (!controller.signal.aborted) setResult({ key, value: { kind: 'error', message: fallback } });
      }
    }
    void load();
    return () => controller.abort();
  }, [endpoint, key, resource]);

  return { result: result?.key === key ? result.value : undefined, reload: () => setRetry((value) => value + 1) };
}

export function TransferAlert({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className={errorClass}>
      <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />{children}
    </p>
  );
}

export function TransferLoadError({ message, reload }: { message: string; reload: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <TransferAlert>{message}</TransferAlert>
      <button type="button" className={secondaryButton} onClick={reload}>Reintentar carga</button>
    </div>
  );
}

export function TransferLoading({ children }: { children: React.ReactNode }) {
  return (
    <p role="status" className="flex items-center gap-2 text-sm text-[var(--text-2)]">
      <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />{children}
    </p>
  );
}
