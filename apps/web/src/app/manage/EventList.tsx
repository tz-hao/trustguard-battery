'use client';

import {useSyncExternalStore, type ReactNode} from 'react';
import {PaginationBar} from '@/components/Visuals';
import {useListMotion} from '@/components/useListMotion';

function subscribe(onResize: () => void) {
  window.addEventListener('resize', onResize);
  return () => window.removeEventListener('resize', onResize);
}
function pageCapacity() {
  if (window.innerWidth <= 740) return 2;
  return window.innerHeight < 760 ? 4 : 6;
}

// Selection is the source of truth, including after following a link or resizing.
export function EventList<T extends {id: string}>({items, selected, onSelect, label, children}: {
  items: T[];
  selected?: T;
  onSelect: (id: string) => void;
  label: string;
  children: (item: T) => ReactNode;
}) {
  const rows = useListMotion<HTMLDivElement>();
  const capacity = useSyncExternalStore(subscribe, pageCapacity, () => 6);
  const pages = Math.max(1, Math.ceil(items.length / capacity));
  const size = Math.max(1, Math.ceil(items.length / pages));
  const index = selected ? items.findIndex(item => item.id === selected.id) : 0;
  const page = Math.floor(Math.max(0, index) / size) + 1;
  const start = (page - 1) * size;
  return <div className="ev-browser">
    {pages > 1 && <nav aria-label={label+'分页'}>
      <PaginationBar page={page} totalItems={items.length} totalPages={pages}
        onPageChange={next => onSelect(items[(next - 1) * size].id)} />
    </nav>}
    <div ref={rows} className="ev-list" role="group" aria-label={label}>
      {items.slice(start, start + size).map(item =>
        <button type="button" key={item.id} data-row-key={item.id} aria-pressed={item.id === selected?.id}
          onClick={() => onSelect(item.id)}>{children(item)}</button>)}
    </div>
  </div>;
}
