import React from 'react';
import { secondaryButton } from './invoice-ui';

export default function InvoicePagination({ label, page, more, change }: {
  label: string;
  page: number;
  more: boolean;
  change: (page: number) => void;
}) {
  if (page === 1 && !more) return null;
  return (
    <nav aria-label={label} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-5">
      <button type="button" className={secondaryButton} disabled={page === 1} onClick={() => change(page - 1)}>Anterior</button>
      <p className="text-[13px] text-[var(--text-2)]">Página {page}</p>
      <button type="button" className={secondaryButton} disabled={!more} onClick={() => change(page + 1)}>Siguiente</button>
    </nav>
  );
}
