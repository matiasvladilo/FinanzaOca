'use client';

import { usePathname } from 'next/navigation';
import { AREAS_PATH, isRecordsPath } from '@/lib/area-navigation';

export default function LayoutShell({ children, showAreaSwitcher }: {
  children: React.ReactNode;
  showAreaSwitcher: boolean;
}) {
  const pathname = usePathname();
  if (pathname === '/login' || pathname === AREAS_PATH) return <>{children}</>;
  const mobilePadding = showAreaSwitcher && !isRecordsPath(pathname)
    ? 'pb-[calc(8rem+env(safe-area-inset-bottom))]'
    : 'pb-[calc(5rem+env(safe-area-inset-bottom))]';

  return (
    <div className={`ml-0 flex min-h-screen flex-col md:ml-[200px] md:pb-0 ${mobilePadding}`}>
      {children}
    </div>
  );
}
