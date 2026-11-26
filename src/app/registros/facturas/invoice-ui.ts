import { RECORDS_BRANCHES, type RecordsBranch } from '@/lib/gestion-locales/invoice-contract';

export type InvoiceScope = { role: 'admin' } | { role: 'local'; branch: RecordsBranch };

export const panelClass = 'min-w-0 rounded-2xl border border-[var(--border)] bg-[var(--card)] shadow-[var(--card-shadow)]';
export const controlClass = 'block min-h-11 w-full min-w-0 rounded-xl border border-[var(--border-2)] bg-white px-3 py-2 text-base text-[var(--text)] outline-none transition-colors focus:border-[var(--brand-navy)] focus:ring-4 focus:ring-[var(--brand-navy)]/10 aria-invalid:border-[var(--risk-text)] sm:text-sm';
export const focusClass = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-navy)]';
export const errorClass = 'flex items-start gap-2.5 rounded-xl border border-[var(--risk-border)] px-3.5 py-3 text-sm text-[var(--risk-text)]';

export function branchLabel(branch: RecordsBranch) {
  return RECORDS_BRANCHES.find(({ id }) => id === branch)?.label ?? branch;
}
export const secondaryButton = 'min-h-11 cursor-pointer rounded-xl border border-[var(--border-2)] px-3.5 py-2 text-[13px] font-semibold text-[var(--brand-navy)] hover:bg-[var(--hover)] disabled:cursor-not-allowed disabled:opacity-60 ' + focusClass;
export const primaryButton = 'min-h-11 cursor-pointer rounded-xl bg-[var(--brand-navy)] px-4 py-2 text-[13px] font-semibold text-white hover:bg-[var(--brand-navy-dark)] disabled:cursor-not-allowed disabled:opacity-60 ' + focusClass;
