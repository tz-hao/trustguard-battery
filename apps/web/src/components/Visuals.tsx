'use client';

import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';

/**
 * Official TrustGuard Battery Brand Logo (智权链 · 锂安溯)
 * Renders the official brand emblem (/brand/logo-mark.png) or full lockup (/brand/logo-full.jpg).
 */
export function TrustGuardBrandLogo({
  size = 'md',
  variant = 'mark',
  className = '',
}: {
  size?: 'sm' | 'md' | 'lg' | 'xl';
  variant?: 'mark' | 'full';
  className?: string;
}) {
  const dim = size === 'xl' ? 116 : size === 'lg' ? 76 : size === 'md' ? 46 : 36;
  const radius = size === 'xl' ? 'rounded-3xl' : size === 'lg' ? 'rounded-2xl' : 'rounded-xl';
  const isMark = variant === 'mark';
  const src = isMark ? '/brand/logo-mark.png' : '/brand/logo-full.jpg';

  return (
    <div
      style={{ width: dim, height: dim }}
      className={`relative flex shrink-0 items-center justify-center ${
        isMark
          ? ''
          : `overflow-hidden ${radius} ring-1 ring-sky-300/35 shadow-md shadow-sky-950/35`
      } ${className}`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt="智权链·锂安溯 TrustGuard Battery"
        width={dim}
        height={dim}
        className={`h-full w-full select-none ${isMark ? 'object-contain' : 'object-cover'}`}
      />
    </div>
  );
}

/**
 * Studio-grade 3D Industrial Product Visuals for Battery PACK / MODULE / CELL
 */
export function BatteryStructureSvg({ type }: { type: 'PACK' | 'MODULE' | 'CELL' | string }) {
  const meta =
    type === 'CELL'
      ? { src: '/visuals/battery-cell.jpg', badge: 'CELL · 方壳单体电芯', accent: 'text-teal-300 border-teal-400/35' }
      : type === 'MODULE'
        ? { src: '/visuals/battery-module.jpg', badge: 'MODULE · 串并联模组总成', accent: 'text-amber-300 border-amber-400/35' }
        : { src: '/visuals/battery-pack.jpg', badge: 'PACK · 车规级动力电池包', accent: 'text-sky-300 border-sky-400/35' };

  return (
    <div className="relative h-36 w-full overflow-hidden rounded-xl border border-[#1f3d61] bg-[#060f1d]">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={meta.src}
        alt={meta.badge}
        className="h-full w-full object-cover object-center select-none"
      />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-[#060f1d]/90 to-transparent" />
      <span
        className={`mono pointer-events-none absolute bottom-2 left-2.5 rounded-full border bg-[#061120]/85 px-2.5 py-0.5 text-[10px] font-semibold backdrop-blur-sm ${meta.accent}`}
      >
        {meta.badge}
      </span>
    </div>
  );
}

/**
 * Reusable Right-Side Detail Drawer (with Escape close & scroll lock)
 */
export function SlideDrawer({
  open,
  onClose,
  title,
  subtitle,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    const opener = document.activeElement;
    if (opener instanceof Element) {
      const bounds = opener.getBoundingClientRect();
      dialog.style.setProperty('--source-y', Math.min(innerHeight, Math.max(0, bounds.y + bounds.height / 2)) + 'px');
    }
    dialog.showModal();
    closeRef.current?.focus({ preventScroll: true });
    return () => {
      dialog.close();
      if (opener?.isConnected && (opener instanceof HTMLElement || opener instanceof SVGElement)) {
        opener.focus({ preventScroll: true });
      }
    };
  }, [open]);

  function dismiss() {
    const dialog = dialogRef.current;
    if (!dialog || dialog.dataset.closing) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return onClose();
    dialog.dataset.closing = 'true';
    const panel = dialog.querySelector('.workspace-drawer-panel');
    const exit = panel?.animate([{transform: 'none', opacity: 1}, {transform: 'translateX(32px) scale(.985)', opacity: 0}],
      {duration: 175, easing: 'cubic-bezier(.4,0,1,1)'});
    if (!exit) { delete dialog.dataset.closing; onClose(); return; }
    exit.onfinish = () => {
      delete dialog.dataset.closing;
      if (dialog.open) onClose();
    };
  }

  if (!open) return null;
  return (
    <dialog
      ref={dialogRef}
      data-workspace-drawer=""
      className="fixed inset-0 z-50 m-0 h-dvh max-h-none w-screen max-w-none justify-end border-0 bg-transparent p-0 text-inherit open:flex backdrop:bg-[#06101e]/65 backdrop:backdrop-blur-[3px]"
      onClick={event => { if (event.target === event.currentTarget) dismiss(); }}
      onCancel={event => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        event.stopPropagation();
        dismiss();
      }}
      onKeyDown={event => {
        const dialog = event.currentTarget;
        if (event.key !== 'Tab' || (event.target as Element).closest('dialog') !== dialog) return;
        const controls = Array.from(dialog.querySelectorAll<HTMLElement>(
          'button, a[href], input, select, textarea, summary, [contenteditable="true"], [tabindex]',
        )).filter(node => node.closest('dialog') === dialog && node.tabIndex >= 0 && !node.matches(':disabled, [hidden]') && node.getClientRects().length && getComputedStyle(node).visibility === 'visible');
        const first = controls[0];
        const last = controls.at(-1);
        if (event.shiftKey && first === document.activeElement) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && last === document.activeElement) {
          event.preventDefault();
          first?.focus();
        }
      }}
      aria-modal="true"
      aria-label={title}
    >
      <div className="workspace-drawer-panel flex h-full w-full max-w-xl flex-col bg-white shadow-2xl">
        <div className="drawer-heading flex items-start justify-between gap-3 border-b border-line bg-white px-4 py-4 text-ink sm:px-6">
          <div className="flex items-start gap-2.5">
            <div>
              <h3 className="text-base font-bold">{title}</h3>
              {subtitle && <p className="mt-1 text-sm text-ink-secondary">{subtitle}</p>}
            </div>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={dismiss}
            className="shrink-0 cursor-pointer rounded-lg p-2 text-ink-secondary transition hover:bg-subtle hover:text-ink"
            aria-label="关闭抽屉"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6">{children}</div>
      </div>
    </dialog>
  );
}

/**
 * Reusable Table Pagination Control
 */
export function PaginationBar({
  page,
  totalPages,
  totalItems,
  onPageChange,
}: {
  page: number;
  totalPages: number;
  totalItems: number;
  onPageChange: (next: number) => void;
}) {
  if (totalItems === 0) return null;
  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-xs text-ink-secondary">
      <span aria-live="polite" aria-atomic="true">
        共 <strong className="mono text-ink">{totalItems}</strong> 条记录 · 第{' '}
        <strong className="mono text-ink">{page}</strong> / {Math.max(1, totalPages)} 页
      </span>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          className="inline-flex min-h-9 cursor-pointer items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-medium text-ink transition hover:border-brand/40 hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-45"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
          上一页
        </button>
        <button
          type="button"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          className="inline-flex min-h-9 cursor-pointer items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-medium text-ink transition hover:border-brand/40 hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-45"
        >
          下一页
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

// Keep the controls above variable-height rows, including when the last page has just one item.
export function PagedRecords<T>({ items, label, size = 6, children }: {
  items: readonly T[];
  label: string;
  size?: number;
  children: (visible: readonly T[], start: number) => React.ReactNode;
}) {
  const [page, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(items.length / size));
  const active = Math.min(page, pages);
  const start = (active - 1) * size;
  return <>
    {pages > 1 && <nav aria-label={label} className="mb-2">
      <PaginationBar page={active} totalPages={pages} totalItems={items.length} onPageChange={setPage} />
    </nav>}
    {children(items.slice(start, start + size), start)}
  </>;
}
