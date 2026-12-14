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
  const [query, setQuery] = useState({ branch: '', month: '', page: 1, pending: false });

  function refreshHistory(branch: CashRecord['sucursal'], date: string) {
    setQuery((current) => ({
      branch: current.branch ? branch : '',
      month: current.month ? date.slice(0, 7) : '',
      page: 1,
      // Registrar un cierre nuevo no crea una solicitud, así que la bandeja
      // de revisión no cambia: se vuelve al historial para ver lo recién creado.
      pending: false,
    }));
  }

  return (
    <div className="space-y-4 sm:space-y-5">
      <CierreCajaForm scope={scope} username={username} today={today} onSaved={refreshHistory} />
      <CierreCajaHistory scope={scope} today={today} query={query} setQuery={setQuery} />
    </div>
  );
}
