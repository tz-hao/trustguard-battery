'use client';

import {useLayoutEffect, useRef} from 'react';

// Positions are relative to the list so scrolling and sidebar resizes never move rows twice.
export function useListMotion<T extends HTMLElement>() {
  const root = useRef<T>(null);
  const last = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const list = root.current;
    if (!list || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      last.current.clear();
      return;
    }
    const rows = [...list.querySelectorAll<HTMLElement>(':scope > [data-row-key]')];
    const keys = rows.map(row => row.dataset.rowKey!);
    if (keys.length === last.current.size && [...last.current.keys()].every((k,i) => keys[i] === k)) return;
    const next = new Map(rows.map((row, i) => [keys[i], row.offsetTop]));
    if (last.current.size && list.offsetWidth) {
      const visible = rows.filter(row => {
        const rect = row.getBoundingClientRect();
        return rect.bottom > 0 && rect.top < innerHeight;
      });
      for (const row of visible) {
        const key = row.dataset.rowKey!;
        const from = last.current.get(key);
        const delta = from === undefined ? 5 : from - next.get(key)!;
        row.getAnimations().filter(a => a.id === 'row-reflow').forEach(a => a.cancel());
        if (!delta) continue;
        row.animate([
          {translate: '0 ' + Math.min(96, Math.max(-96, delta)) + 'px', opacity: from === undefined ? .25 : .85},
          {translate: '0 0', opacity: 1},
        ], {id: 'row-reflow', duration: 220, easing: 'cubic-bezier(.22,.75,.25,1)'});
      }
    }
    last.current = next;
  });
  return root;
}
