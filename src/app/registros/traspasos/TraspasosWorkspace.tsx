'use client';

import React, { useState } from 'react';
import type { InvoiceScope } from '../facturas/invoice-ui';
import TransferAdjustments from './TransferAdjustments';
import TransferForm from './TransferForm';
import TransferHistory from './TransferHistory';

export default function TraspasosWorkspace({ scope }: { scope: InvoiceScope }) {
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision((previous) => previous + 1);

  return (
    <div className="space-y-4 sm:space-y-5">
      <TransferForm scope={scope} onCreated={refresh} />
      <TransferHistory scope={scope} revision={revision} onChanged={refresh} />
      <TransferAdjustments scope={scope} revision={revision} />
    </div>
  );
}
