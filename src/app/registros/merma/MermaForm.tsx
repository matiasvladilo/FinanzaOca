import { AlertCircle, CheckCircle2, LoaderCircle, Store, Trash2 } from 'lucide-react';
import React, { useEffect, useRef, useState, type FormEvent } from 'react';
import { RECORDS_BRANCHES, type RecordsBranch } from '@/lib/gestion-locales/invoice-contract';
import { MERMA_API_PATH } from '@/lib/gestion-locales/merma-contract';
import { Field } from '../facturas/InvoiceFields';
import { branchLabel, errorClass, panelClass, primaryButton, type InvoiceScope } from '../facturas/invoice-ui';
import MermaInputs from './MermaInputs';
import { readMermaFields, type MermaFailure } from './merma-ui';

export default function MermaForm({ scope, today, onSaved }: {
  scope: InvoiceScope;
  today: string;
  onSaved: (branch: RecordsBranch, date: string) => void;
}) {
  const form = useRef<HTMLFormElement>(null);
  const request = useRef<{ fingerprint: string; id: string } | null>(null);
  const submitting = useRef(false);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<MermaFailure>();
  const [success, setSuccess] = useState('');

  useEffect(() => {
    if (failure?.errors) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [failure]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    setSuccess('');
    const values = new FormData(event.currentTarget);
    const branch = scope.role === 'local'
      ? scope.branch
      : RECORDS_BRANCHES.find(({ id }) => id === values.get('sucursal'))?.id;
    const { fields, errors } = readMermaFields(values, today);
    if (!branch) errors.sucursal = 'Elige una sucursal.';
    if (!branch || Object.keys(errors).length) {
      setFailure({ message: 'Revisa los campos indicados.', errors });
      return;
    }

    submitting.current = true;
    setSaving(true);
    setFailure(undefined);
    const payload = { ...fields, ...(scope.role === 'admin' ? { sucursal: branch } : {}) };
    const fallback = 'No se pudo confirmar el registro de merma. Reintenta con los mismos datos.';
    try {
      const fingerprint = JSON.stringify(payload);
      if (request.current?.fingerprint !== fingerprint) request.current = { fingerprint, id: crypto.randomUUID() };
      const response = await fetch(MERMA_API_PATH, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, requestId: request.current.id }),
      });
      const body: (MermaFailure & { id?: string }) | null = await response.json().catch(() => null);
      if (!response.ok || typeof body?.id !== 'string') {
        setFailure({ ...body, message: body?.message || fallback });
        return;
      }
      request.current = null;
      form.current?.reset();
      setSuccess(`Merma guardada en ${branchLabel(branch)}.`);
      onSaved(branch, fields.fecha);
    } catch {
      setFailure({ message: fallback });
    } finally {
      setSaving(false);
      submitting.current = false;
    }
  }

  return (
    <section aria-labelledby="merma-create-title" className={panelClass}>
      <div className="flex items-start gap-3 border-b border-[var(--border)] px-4 py-4 sm:px-5">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-[var(--active-bg)] text-[var(--brand-navy)]">
          <Trash2 aria-hidden="true" className="size-[18px]" />
        </span>
        <div>
          <h2 id="merma-create-title" className="text-[15px] font-bold">Registrar merma</h2>
          <p className="mt-0.5 text-[13px] text-[var(--text-2)]">Ingresa el producto, su categoría y el valor total en pesos.</p>
        </div>
      </div>
      <form ref={form} onSubmit={save} noValidate className="p-4 sm:p-5"
        onChange={() => { setFailure(undefined); setSuccess(''); }}>
        <fieldset disabled={saving} className="min-w-0 space-y-3">
          <MermaInputs today={today} errors={failure?.errors} branchField={scope.role === 'admin'
            ? (
              <Field name="sucursal" label="Sucursal" errors={failure?.errors} required>
                <option value="">Elige una sucursal</option>
                {RECORDS_BRANCHES.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
              </Field>
            ) : (
              <div className="min-w-0">
                <p className="mb-1.5 text-[13px] font-semibold">Sucursal asignada</p>
                <p className="flex min-h-11 items-center gap-2 rounded-xl bg-[var(--hover)] px-3 py-2 text-sm font-medium">
                  <Store aria-hidden="true" className="size-4 shrink-0 text-[var(--brand-navy)]" />
                  {branchLabel(scope.branch)}
                </p>
              </div>
            )} />
          {failure && <p role="alert" className={errorClass}><AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />{failure.message}</p>}
          {success && (
            <p role="status" className="flex items-center gap-2 text-sm font-semibold text-[var(--brand-navy)]">
              <CheckCircle2 aria-hidden="true" className="size-4 shrink-0" />{success}
            </p>
          )}
          <button type="submit" className={`${primaryButton} inline-flex w-full items-center justify-center gap-2 sm:w-auto`}>
            {saving && <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" />}
            {saving ? 'Guardando…' : 'Guardar merma'}
          </button>
        </fieldset>
      </form>
    </section>
  );
}
