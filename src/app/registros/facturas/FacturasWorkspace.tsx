'use client';

import React, { useState } from 'react';
import InvoiceForm from './InvoiceForm';
import InvoiceHistory from './InvoiceHistory';
import InvoicePeriods from './InvoicePeriods';
import type { InvoiceScope } from './invoice-ui';

export default function FacturasWorkspace({ scope }: { scope: InvoiceScope }) {
  const [revision, setRevision] = useState(0);

  return (
    <div className="space-y-4 sm:space-y-5">
      <InvoiceForm scope={scope} refreshHistory={() => setRevision((previous) => previous + 1)} />
      {scope.role === 'admin' && <InvoicePeriods />}
      <InvoiceHistory scope={scope} revision={revision} />
    </div>
  );
}
