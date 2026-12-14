'use client';

import { useEffect, useState } from 'react';

// Recheck an open workspace when the next permission or application expires.
export function useExpiryClock(deadlines: (string | undefined)[]) {
  const [now, setNow] = useState(() => Date.now());
  let next = Infinity;
  for (const value of deadlines) {
    const stamp = value ? Date.parse(value) : NaN;
    if (stamp > now) next = Math.min(next, stamp);
  }
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(1, Math.min(next - Date.now(), 2_147_483_647)));
    return () => clearTimeout(timer);
  }, [next, now]);
  return now;
}
