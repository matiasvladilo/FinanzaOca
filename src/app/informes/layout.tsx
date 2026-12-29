import type { ReactNode } from 'react';
import { isIsolatedWorkspace } from '@/lib/gestion-locales/analysis-preview';
import { ReportPreviewProvider } from './preview-context';

export default function InformesLayout({ children }: { children: ReactNode }) {
  return <ReportPreviewProvider isolated={isIsolatedWorkspace()}>{children}</ReportPreviewProvider>;
}
