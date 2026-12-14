import React, { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { MAX_TRANSFER_REASON, TRANSFER_API_PATH, type TransferAction, type TransferRecord } from '@/lib/gestion-locales/transfer-contract';
import { branchLabel, controlClass, primaryButton, secondaryButton, type InvoiceScope } from '../facturas/invoice-ui';
import TransferAudit from './TransferAudit';
import { calendarDate, currency, timestamp, TransferAlert, TransferLoading, TransferLoadError, useTransferPage } from './transfer-ui';

const actionLabels: Record<TransferAction, [button: string, submit: string, success: string]> = {
  confirmar: ['Confirmar traspaso', 'Guardar confirmación', 'Traspaso confirmado.'],
  observar: ['Observar traspaso', 'Guardar observación', 'Traspaso observado.'],
  reactivar: ['Reactivar traspaso', 'Guardar reactivación', 'Traspaso reactivado.'],
  cancelar: ['Cancelar traspaso', 'Guardar cancelación', 'Traspaso cancelado.'],
};

function availableActions(transfer: TransferRecord, scope: InvoiceScope): TransferAction[] {
  const actions: TransferAction[] = [];
  const admin = scope.role === 'admin';
  const sender = scope.role === 'local' && scope.branch === transfer.origen;
  const receiver = scope.role === 'local' && scope.branch === transfer.destino;
  if (transfer.estado === 'pendiente') {
    if (receiver) actions.push('confirmar');
    if (admin || sender || receiver) actions.push('observar');
  }
  if (transfer.estado === 'observado' && (admin || sender)) actions.push('reactivar');
  if (transfer.estado !== 'cancelado' && admin) actions.push('cancelar');
  return actions;
}

function TransferActionForm({
  action, transfer, admin, back, onSaved, reload,
}: {
  action: TransferAction;
  transfer: TransferRecord;
  admin: boolean;
  back: () => void;
  onSaved: (message: string) => void;
  reload: () => void;
}) {
  const reasonId = useId();
  const reasonField = useRef<HTMLTextAreaElement>(null);
  const submitting = useRef(false);
  const [saving, setSaving] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<{ message: string; code?: string }>();
  const [allowClosed, setAllowClosed] = useState(false);
  const canOverride = admin && error?.code === 'period_closed';
  const requiresRefresh = error?.code === 'stale' || error?.code === 'invalid_state';
  const [label, submitLabel, success] = actionLabels[action];

  useEffect(() => { reasonField.current?.focus(); }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || requiresRefresh || (canOverride && !allowClosed)) return;
    if (!reason.trim()) {
      setError({ message: 'Ingresa un motivo para guardar el cambio.', code: 'missing_reason' });
      reasonField.current?.focus();
      return;
    }
    submitting.current = true;
    setSaving(true);
    const fallback = 'No se pudo confirmar el cambio. Puedes revisar la última versión del traspaso.';
    try {
      const response = await fetch(TRANSFER_API_PATH, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          traspasoId: transfer.id,
          revision: transfer.revision,
          accion: action,
          motivo: reason.trim(),
          autorizarPeriodo: canOverride && allowClosed,
        }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || body?.ok !== true) {
        setError({ message: body?.message || fallback, code: body?.code });
        setAllowClosed(false);
        return;
      }
      onSaved(success);
    } catch {
      setError({ message: fallback });
      setAllowClosed(false);
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-3 rounded-xl border border-[var(--border-2)] bg-[var(--card)] p-3 sm:p-4">
      <p className="text-sm font-bold">{label}</p>
      {action === 'confirmar' && (
        <p className="text-[13px] text-[var(--text-2)]">{currency.format(transfer.monto)} se descontarán del gasto de {branchLabel(transfer.origen)} y se sumarán al gasto de {branchLabel(transfer.destino)}.</p>
      )}
      {action === 'cancelar' && transfer.estado === 'confirmado' && (
        <p className="text-[13px] text-[var(--text-2)]">Se revertirá el ajuste aplicado a los dos locales.</p>
      )}
      <label htmlFor={reasonId} className="block text-[13px] font-semibold">Motivo</label>
      <textarea ref={reasonField} id={reasonId} className={controlClass} value={reason} rows={2}
        onChange={(event) => {
          setReason(event.target.value);
          if (error?.code === 'missing_reason') setError(undefined);
        }}
        maxLength={MAX_TRANSFER_REASON} required disabled={saving || requiresRefresh}
        aria-invalid={error?.code === 'missing_reason' || undefined}
        aria-describedby={error?.code === 'missing_reason' ? `${reasonId}-error` : undefined}
      />
      {error && <div id={`${reasonId}-error`}><TransferAlert>{error.message}</TransferAlert></div>}
      {canOverride && (
        <label className="flex min-h-11 items-center gap-2 text-[13px] font-semibold">
          <input type="checkbox" className="size-4 shrink-0 accent-[var(--brand-navy)]" checked={allowClosed}
            onChange={(event) => setAllowClosed(event.target.checked)} disabled={saving}
          />
          Autorizar ajuste en período cerrado
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        {requiresRefresh ? (
          <button type="button" className={primaryButton} onClick={reload}>Actualizar traspasos</button>
        ) : (
          <button type="submit" className={primaryButton} disabled={saving || (canOverride && !allowClosed)}>
            {saving ? 'Guardando…' : submitLabel}
          </button>
        )}
        <button type="button" className={secondaryButton} onClick={back} disabled={saving}>Volver a acciones</button>
      </div>
    </form>
  );
}

function LinkedInvoice({ transferId }: { transferId: string }) {
  const { result, reload } = useTransferPage('facturaVinculada', `facturaDe=${transferId}`, 1);
  const invoice = result?.kind === 'ready' ? result.rows[0] : undefined;

  return (
    <section aria-label="Factura vinculada" className="space-y-2 rounded-xl border border-[var(--border-2)] bg-[var(--card)] p-3">
      <h4 className="text-sm font-bold">Factura vinculada al solicitar</h4>
      {!result && <TransferLoading>Cargando factura vinculada…</TransferLoading>}
      {result?.kind === 'error' && <TransferLoadError message={result.message} reload={reload} />}
      {invoice && (
        <dl className="grid grid-cols-2 gap-3 text-[13px] wrap-anywhere lg:grid-cols-4">
          <div><dt className="text-[var(--text-2)]">Folio</dt><dd className="font-semibold">{invoice.numeroFactura || 'Sin folio'}</dd></div>
          <div><dt className="text-[var(--text-2)]">Proveedor</dt><dd>{invoice.proveedor}</dd></div>
          <div><dt className="text-[var(--text-2)]">Vencimiento</dt><dd><time dateTime={invoice.fechaEmision}>{calendarDate(invoice.fechaEmision)}</time></dd></div>
          <div><dt className="text-[var(--text-2)]">Total factura</dt><dd className="font-semibold tabular-nums">{currency.format(invoice.totalFactura)}</dd></div>
        </dl>
      )}
    </section>
  );
}

export default function TransferDetail({ transfer, scope, close, onSaved, reload }: {
  transfer: TransferRecord;
  scope: InvoiceScope;
  close: () => void;
  onSaved: (message: string) => void;
  reload: () => void;
}) {
  const [action, setAction] = useState<TransferAction | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();

  useEffect(() => { heading.current?.focus(); }, []);
  const actions = availableActions(transfer, scope);

  return (
    <section aria-labelledby={titleId} className="mt-3 min-w-0 space-y-4 rounded-xl border border-[var(--border-2)] bg-[var(--hover)] p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 ref={heading} tabIndex={-1} id={titleId} className="text-[15px] font-bold">Detalle del traspaso</h3>
        <button type="button" className={secondaryButton} onClick={close}>Cerrar detalle</button>
      </div>
      <dl className="grid gap-3 text-sm wrap-anywhere sm:grid-cols-2">
        <div>
          <dt className="text-[13px] text-[var(--text-2)]">Identificador del traspaso</dt>
          <dd className="mt-0.5">{transfer.id}</dd>
        </div>
        <div>
          <dt className="text-[13px] text-[var(--text-2)]">Registrado por</dt>
          <dd className="mt-0.5 font-semibold">{transfer.creadoPor}</dd>
          <dd><time dateTime={transfer.creadoEn}>{timestamp.format(new Date(transfer.creadoEn))}</time></dd>
        </div>
        {transfer.confirmadoPor && transfer.confirmadoEn && (
          <div>
            <dt className="text-[13px] text-[var(--text-2)]">Confirmado por</dt>
            <dd className="mt-0.5 font-semibold">{transfer.confirmadoPor}</dd>
            <dd><time dateTime={transfer.confirmadoEn}>{timestamp.format(new Date(transfer.confirmadoEn))}</time></dd>
          </div>
        )}
        {transfer.observacion && <div><dt className="text-[13px] text-[var(--text-2)]">Observación del registro</dt><dd className="whitespace-pre-wrap">{transfer.observacion}</dd></div>}
      </dl>
      {transfer.facturaId && <LinkedInvoice transferId={transfer.id} />}
      {action ? (
        <TransferActionForm key={action} action={action} transfer={transfer} admin={scope.role === 'admin'}
          back={() => {
            setAction(null);
            heading.current?.focus();
          }}
          onSaved={onSaved} reload={reload}
        />
      ) : actions.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {actions.map((next) => (
            <button key={next} type="button" className={secondaryButton}
              onClick={() => setAction(next)}
            >
              {actionLabels[next][0]}
            </button>
          ))}
        </div>
      )}
      <TransferAudit id={transfer.id} />
    </section>
  );
}
