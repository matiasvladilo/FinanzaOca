'use client';

import React, { useState } from 'react';
import type { RecordsBranch } from '@/lib/gestion-locales/invoice-contract';
import type { InvoiceScope } from '../facturas/invoice-ui';
import MermaForm from './MermaForm';
import MermaHistory from './MermaHistory';
import type { MermaQuery } from './merma-ui';

export default function MermaWorkspace({ scope, today }: { scope: InvoiceScope; today: string }) {
  const [query, setQuery] = useState<MermaQuery>({ branch: '', month: '', page: 1 });

  function showSaved(branch: RecordsBranch, date: string) {
    setQuery((current) => ({
      branch: current.branch ? branch : '',
      month: current.month ? date.slice(0, 7) : '',
      page: 1,
    }));
  }

  return (
    <div className="space-y-4 sm:space-y-5">
      <MermaForm scope={scope} today={today} onSaved={showSaved} />
      <MermaHistory scope={scope} today={today} query={query} setQuery={setQuery} />
    </div>
  );
}
