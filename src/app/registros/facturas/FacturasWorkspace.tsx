'use client';

import { ClipboardList } from 'lucide-react';
import React, { useRef, useState } from 'react';
import InvoiceForm from './InvoiceForm';
import InvoicePeriods from './InvoicePeriods';
import InvoiceReviewDialog from './InvoiceReviewDialog';
import { secondaryButton, type InvoiceScope } from './invoice-ui';

export default function FacturasWorkspace({ scope }: { scope: InvoiceScope }) {
  const [revision, setRevision] = useState(0);
  const [reviewing, setReviewing] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);

  function refreshHistory() {
    setRevision((previous) => previous + 1);
  }

  return (
    <div className="space-y-4 sm:space-y-5">
      <InvoiceForm scope={scope} refreshHistory={refreshHistory} reviewAction={
        <button type="button" ref={trigger} aria-haspopup="dialog"
          onClick={() => { refreshHistory(); setReviewing(true); }}
          className={`${secondaryButton} inline-flex shrink-0 items-center gap-2`}>
          <ClipboardList aria-hidden="true" className="size-4" /> Revisar facturas
        </button>
      } />
      {scope.role === 'admin' && <InvoicePeriods />}
      <InvoiceReviewDialog open={reviewing} scope={scope} revision={revision} onInvoiceChanged={refreshHistory}
        close={() => { setReviewing(false); trigger.current?.focus(); }} />
    </div>
  );
}
