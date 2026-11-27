import { AlertCircle, FlaskConical } from 'lucide-react';
import type { GastosEnTransicion } from '@/types/api';

export default function AnalysisTransitionNotice({ status }: { status?: GastosEnTransicion }) {
  if (status === 'error') return (
    <p role="alert" className="flex items-start gap-2 rounded-xl border border-[var(--risk-border)] bg-[var(--card)] px-3.5 py-3 text-sm text-[var(--risk-text)]">
      <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      Los gastos de la transición no están disponibles. Vuelve a cargar la página para reintentar.
    </p>
  );
  if (status === 'prueba') return (
    <p className="flex items-center gap-2 rounded-xl border border-[var(--border-2)] bg-[var(--card)] px-3.5 py-2.5 text-[13px] font-medium text-[var(--text-2)]">
      <FlaskConical aria-hidden="true" className="size-4 shrink-0 text-[var(--brand-navy)]" />
      Datos de prueba de la transición de gastos
    </p>
  );
  return null;
}
