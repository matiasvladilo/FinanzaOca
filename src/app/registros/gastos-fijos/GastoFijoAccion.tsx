// src/app/registros/gastos-fijos/GastoFijoAccion.tsx
'use client';

import React, { useState } from 'react';
import { GASTO_FIJO_API_PATH, periodoKey, type GastoFijoAction, type GastoFijoRecord } from '@/lib/gestion-locales/gasto-fijo-contract';
import { controlClass, errorClass, primaryButton, secondaryButton } from '../facturas/invoice-ui';
import { montoDesdeTexto } from './gasto-fijo-ui';

const titulos: Record<GastoFijoAction, string> = { corregir: 'Corregir gasto', anular: 'Anular gasto', restaurar: 'Restaurar gasto' };

export default function GastoFijoAccion({ gasto, accion, onCerrar, onHecho }: {
  gasto: GastoFijoRecord; accion: GastoFijoAction; onCerrar: () => void; onHecho: () => void;
}) {
  const [motivo, setMotivo] = useState('');
  const [categoria, setCategoria] = useState(gasto.categoria);
  const [monto, setMonto] = useState(String(gasto.monto));
  const [periodo, setPeriodo] = useState(periodoKey(gasto));
  const [nota, setNota] = useState(gasto.nota ?? '');
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function enviar(evento: React.FormEvent) {
    evento.preventDefault();
    setEnviando(true); setError(null);
    const response = await fetch(GASTO_FIJO_API_PATH, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: gasto.id, revision: gasto.revision, accion, motivo,
        ...(accion === 'corregir' ? { cambios: { categoria, monto: montoDesdeTexto(monto) ?? 0, periodo, nota: nota.trim() || null } } : {}),
      }),
    }).catch(() => null);
    const body: { message?: string } | null = await response?.json().catch(() => null) ?? null;
    setEnviando(false);
    if (!response?.ok) { setError(body?.message ?? 'No se pudo aplicar la acción.'); return; }
    onHecho();
  }

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="gasto-fijo-accion" className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4">
      <form onSubmit={enviar} className="w-full max-w-md space-y-3 rounded-2xl bg-[var(--card)] p-5">
        <h3 id="gasto-fijo-accion" className="text-base font-bold">{titulos[accion]}</h3>
        {accion === 'corregir' && (
          <>
            <label className="block text-sm font-semibold">Categoría<input className={controlClass} value={categoria} onChange={(e) => setCategoria(e.target.value)} /></label>
            <label className="block text-sm font-semibold">Monto<input inputMode="numeric" className={controlClass} value={monto} onChange={(e) => setMonto(e.target.value)} /></label>
            <label className="block text-sm font-semibold">Mes<input type="month" className={controlClass} value={periodo} onChange={(e) => setPeriodo(e.target.value)} /></label>
            <label className="block text-sm font-semibold">Nota<input className={controlClass} value={nota} maxLength={500} onChange={(e) => setNota(e.target.value)} /></label>
          </>
        )}
        <label className="block text-sm font-semibold">Motivo
          <textarea className={controlClass} value={motivo} maxLength={500} required onChange={(e) => setMotivo(e.target.value)} />
        </label>
        {error && <p className={errorClass} role="alert">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className={secondaryButton} onClick={onCerrar}>Cancelar</button>
          <button type="submit" className={primaryButton} disabled={enviando || !motivo.trim()}>Confirmar</button>
        </div>
      </form>
    </div>
  );
}
