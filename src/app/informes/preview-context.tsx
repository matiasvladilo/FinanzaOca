'use client';

import { createContext, type ReactNode } from 'react';

export const ReportPreviewContext = createContext(false);

export function ReportPreviewProvider({ isolated, children }: { isolated: boolean; children: ReactNode }) {
  return <ReportPreviewContext.Provider value={isolated}>{children}</ReportPreviewContext.Provider>;
}
