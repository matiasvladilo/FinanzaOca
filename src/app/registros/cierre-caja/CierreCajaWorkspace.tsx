'use client';

import React, { useState } from 'react';
import type { CashRecord } from '@/lib/gestion-locales/cash-contract';
import type { InvoiceScope } from '../facturas/invoice-ui';
import CierreCajaForm from './CierreCajaForm';
import CierreCajaHistory from './CierreCajaHistory';

export default function CierreCajaWorkspace({ scope, username, today }: {
  scope: InvoiceScope;
  username: string;
  today: string;
}) {
  const [query, setQuery] = useState({ branch: '', month: '', page: 1 });

  function refreshHistory(branch: CashRecord['sucursal'], date: string) {
    setQuery((current) => ({
      branch: current.branch ? branch : '',
      month: current.month ? date.slice(0, 7) : '',
      page: 1,
    }));
  }

  return (
    <div className="space-y-4 sm:space-y-5">
      <CierreCajaForm scope={scope} username={username} today={today} onSaved={refreshHistory} />
      <CierreCajaHistory scope={scope} today={today} query={query} setQuery={setQuery} />
    </div>
  );
}
