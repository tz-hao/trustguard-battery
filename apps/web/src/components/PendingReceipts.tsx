'use client';

import { useLayoutEffect } from 'react';
import { keepVerified, type Pending } from '@/lib/pending-receipts';
import { ALL_ROUTES } from '@/lib/permissions';
import { useCommandReceipt } from '@/lib/use-command-receipt';
import { TxResultBanner } from './Badges';

export default function RecoveredReceipt({scope, row}: {scope:string; row:Pending}) {
  const label = ALL_ROUTES.find(item => item.href === row.route)?.label;
  const {banner} = useCommandReceipt({
    unavailable: false,
    restored: {...row, title: `「${label}」有一笔回执待核对。查询原单不会重复提交。`},
  });
  const ok = banner.result?.ok;
  useLayoutEffect(() => {
    if (ok) return keepVerified(scope, row);
  }, [ok, scope, row]);
  return banner.result && <div className="mb-4"><TxResultBanner {...banner} closeLabel={ok ? '已核对业务记录' : undefined}/></div>;
}
