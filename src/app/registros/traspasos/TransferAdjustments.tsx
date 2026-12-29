import React, { useEffect, useState } from 'react';
import { TRANSFER_API_PATH, type TransferAdjustment } from '@/lib/gestion-locales/transfer-contract';
import { branchLabel, controlClass, errorClass, panelClass, secondaryButton, type InvoiceScope } from '../facturas/invoice-ui';

const clp = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP' });
const monthFormat = new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', timeZone: 'America/Santiago' });
const currency = (text: string) => clp.format(BigInt(text));

type AdjustmentResult = { ajustes: TransferAdjustment[]; neto: string } | { error: string };

function AdjustmentReport({ month, scope, revision }: { month: string; scope: InvoiceScope; revision: number }) {
  const [result, setResult] = useState<AdjustmentResult | null>(null);
  const [attempt, setAttempt] = useState(0);
  let query = '?ajustesMes=' + encodeURIComponent(month);
  if (scope.role === 'local') query += '&sucursal=' + encodeURIComponent(scope.branch);

  useEffect(() => {
    const controller = new AbortController();
    const fallback = 'No se pudieron consultar los ajustes.';
    async function load() {
      try {
        const response = await fetch(TRANSFER_API_PATH + query, { cache: 'no-store', signal: controller.signal });
        const body: { ajustes?: TransferAdjustment[]; neto?: string; message?: string } | null = await response.json().catch(() => null);
        if (controller.signal.aborted) return;
        setResult(response.ok && Array.isArray(body?.ajustes) && typeof body.neto === 'string'
          ? { ajustes: body.ajustes, neto: body.neto } : { error: body?.message || fallback });
      } catch {
        if (!controller.signal.aborted) setResult({ error: fallback });
      }
    }
    void load();
    return () => controller.abort();
  }, [query, revision, attempt]);

  if (result === null) return <p role="status" className="text-sm text-[var(--text-2)]">Cargando ajustes…</p>;
  if ('error' in result) return (
    <div className="flex flex-wrap gap-2">
      <p role="alert" className={errorClass}>{result.error}</p>
      <button type="button" className={secondaryButton} onClick={() => { setResult(null); setAttempt((value) => value + 1); }}>Reintentar ajustes</button>
    </div>
  );
  if (!result.ajustes.length) return <p role="status" className="text-sm text-[var(--text-2)]">No hay traspasos confirmados para este mes.</p>;
  return (
    <div className="space-y-2">
      <p className="text-sm font-semibold text-[var(--brand-navy)]">
        {scope.role === 'admin' ? 'Ajuste neto consolidado' : 'Ajuste neto de la sucursal'} · {currency(result.neto)}
      </p>
      <ul className="divide-y divide-[var(--border-2)] rounded-xl border border-[var(--border-2)]">
        {result.ajustes.map((entry) => (
          <li key={entry.sucursal} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-3 text-[13px] [overflow-wrap:anywhere]">
            <p className="font-semibold">{branchLabel(entry.sucursal)}</p>
            <dl className="flex min-w-0 flex-wrap gap-x-5 gap-y-2 tabular-nums">
              <div><dt className="text-[var(--text-2)]">Recibidos</dt><dd>{currency(entry.recibidos)}</dd></div>
              <div><dt className="text-[var(--text-2)]">Enviados</dt><dd>{currency(entry.enviados)}</dd></div>
              <div><dt className="text-[var(--text-2)]">Ajuste neto</dt><dd className="font-semibold">{currency(entry.neto)}</dd></div>
            </dl>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function TransferAdjustments({ scope, revision }: { scope: InvoiceScope; revision: number }) {
  const [expanded, setExpanded] = useState(false);
  const [month, setMonth] = useState(() => monthFormat.format(new Date()));
  return (
    <section className={panelClass} aria-labelledby="transfer-adjustments-title">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
        <h2 id="transfer-adjustments-title" className="text-[15px] font-bold">Ajustes confirmados</h2>
        <button type="button" aria-expanded={expanded} className={secondaryButton} onClick={() => setExpanded((value) => !value)}>
          {expanded ? 'Ocultar ajustes' : 'Ver ajustes por mes'}
        </button>
      </div>
      {expanded && (
        <div className="space-y-3 border-t border-[var(--border-2)] p-4 sm:p-5">
          <label htmlFor="adjustments-month" className="block max-w-xs text-[13px] font-semibold">
            Mes de imputación
            <input id="adjustments-month" type="month" className={'mt-1.5 ' + controlClass} value={month}
              onChange={(event) => setMonth(event.target.value)} />
          </label>
          {month && <AdjustmentReport key={month + ':' + revision} month={month} scope={scope} revision={revision} />}
        </div>
      )}
    </section>
  );
}
