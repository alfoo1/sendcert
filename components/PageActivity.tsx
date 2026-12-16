'use client';

import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { pageName } from '@/lib/activity';
import { reportStep } from '@/lib/clientEvents';

/** Records visits to the pages of the main flow (mounted in the root layout). */
export default function PageActivity() {
  const pathname = usePathname();
  useEffect(() => {
    const page = pageName(pathname);
    if (page) reportStep('page', { page });
  }, [pathname]);
  return null;
}
