import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/api/client';
import type { Subscription } from '@/api/billing';
import { AccountPageShell } from '@/features/account/AccountChrome';
import { BillingContent, billingLede } from '@/features/account/BillingContent';
import { BRAND_NAME } from '@/brand';
import { applyPageMeta } from '@/seo';

export default function BillingPage() {
  useEffect(() => {
    applyPageMeta({
      title: `Кабинет – ${BRAND_NAME}`,
      canonicalPath: '/billing',
      noindex: true,
    });
  }, []);

  const { data: sub } = useQuery<Subscription>({
    queryKey: ['subscription'],
    queryFn: () => apiFetch('/billing/subscription'),
  });

  return (
    <AccountPageShell title="Кабинет" lede={billingLede(sub)}>
      <BillingContent />
    </AccountPageShell>
  );
}
