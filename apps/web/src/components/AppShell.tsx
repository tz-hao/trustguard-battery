'use client';

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { redirect, usePathname, useRouter } from 'next/navigation';
import {
  Activity,
  ArrowLeftRight,
  Building2,
  ClipboardCheck,
  Cpu,
  FileSearch,
  FlaskConical,
  GitBranch,
  ChevronDown,
  LayoutDashboard,
  LogOut,
  Menu,
  QrCode,
  Search,
  Shield,
  X,
} from 'lucide-react';
import { leaveReceiptView, pendingReceipts } from '@/lib/pending-receipts';
import { useIdentity } from './IdentityProvider';
import { useToast } from './ToastProvider';
import { ORG_PROFILES } from '@/lib/types';
import { TrustGuardBrandLogo } from './Visuals';

import {
  ALL_ROUTES,
  canAccessRoute,
  getAllowedRoutes,
  getDefaultRouteForActor,
  type RoutePath,
} from '@/lib/permissions';

const ROUTE_ICONS: Record<RoutePath, React.ComponentType<{ className?: string }>> = {
  '/enterprise': LayoutDashboard,
  '/pack-journey': GitBranch,
  '/events': ClipboardCheck,
  '/identity': QrCode,
  '/inspections': Activity,
  '/trace': GitBranch,
  '/approvals': ClipboardCheck,
  '/transfers': ArrowLeftRight,
  '/risk': Cpu,
  '/policies': Shield,
  '/lab': FlaskConical,
  '/audit': FileSearch,
  '/investigation-audit': FileSearch,
  '/organizations': Building2,
};

const RecoveredReceipt = React.lazy(() => import('./PendingReceipts'));

// Snapshot prior requests only on entry. A new operation keeps the form's
// own progress and read-back controls until the user leaves that view.
function PendingReceipts({scope}:{scope:string}) {
  const [rows] = useState(() => pendingReceipts(scope));
  useLayoutEffect(() => leaveReceiptView, []);
  return rows.length > 0 && <React.Suspense fallback={<p role="status">正在恢复待核对单号…</p>}>
    {rows.map(row => <RecoveredReceipt key={row.requestId} scope={scope} row={row}/>)}
  </React.Suspense>;
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { notify } = useToast();
  const {
    actor,
    identities,
    authenticated,
    loading: identityLoading,
    switching,
    switchActor,
    logout,
  } = useIdentity();

  const [quickCode, setQuickCode] = useState('');
  const mobileMenu = useRef<HTMLDialogElement>(null);
  function closeMenu() { mobileMenu.current?.close(); }
  useEffect(() => {
    const media = matchMedia('(min-width: 1024px)');
    const onChange = () => { if (media.matches) closeMenu(); };
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(true);
  const collapseTimer = useRef<number | undefined>(undefined);
  function cancelCollapse() {
    window.clearTimeout(collapseTimer.current);
  }
  useEffect(() => cancelCollapse, []);

  // A control next to the rail must stay under the pointer until the click ends.
  function deferCollapse(rail: HTMLElement) {
    cancelCollapse();
    function settle() {
      if (!rail.isConnected || rail.matches(':hover') || rail.querySelector(':focus-visible')) return;
      if (document.documentElement.matches(':active')) {
        collapseTimer.current = window.setTimeout(settle, 100);
        return;
      }
      setSidebarCollapsed(true);
    }
    collapseTimer.current = window.setTimeout(settle, 120);
  }

  const allowedSet = useMemo(() => new Set<RoutePath>(getAllowedRoutes(actor)), [actor]);

  const displayedGroups = useMemo(() => {
    const groupsMap = new Map<string, typeof ALL_ROUTES>();
    for (const route of ALL_ROUTES) {
      if (allowedSet.has(route.href) && !(route.parent && allowedSet.has(route.parent))) {
        const list = groupsMap.get(route.group) ?? [];
        list.push(route);
        groupsMap.set(route.group, list);
      }
    }
    return Array.from(groupsMap.entries()).map(([group, items]) => ({ group, items }));
  }, [allowedSet]);

  const desktopNav = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const nav = desktopNav.current;
    const active = nav?.querySelector<HTMLElement>('a[aria-current="page"]');
    if (!nav) return;
    if (!active) {
      nav.removeAttribute('data-indicator');
      return;
    }
    const alignIndicator = () => {
      if (!nav.clientWidth) return;
      nav.style.setProperty('--active-top', `${active.offsetTop}px`);
      nav.style.setProperty('--active-height', `${active.offsetHeight}px`);
      nav.dataset.indicator = 'ready';
    };
    alignIndicator();
    const observer = new ResizeObserver(alignIndicator);
    observer.observe(nav);
    return () => observer.disconnect();
  }, [pathname, displayedGroups, authenticated, identityLoading]);

  if (pathname === '/login' || pathname === '/manage/login' || pathname === '/manage') return <>{children}</>;

  // Strict Session Gate: NEVER flash backend workspace before session verification finishes
  if (identityLoading) {
    return (
      <div className="flex min-h-dvh items-center justify-center gap-3 text-ink-secondary" role="status">
        <TrustGuardBrandLogo size="sm" />
        <span className="text-base">正在核验登录身份…</span>
      </div>
    );
  }

  if (!authenticated) redirect('/login');

  const currentLocation =
    ALL_ROUTES.find(item => pathname.startsWith(item.href)) ??
    ALL_ROUTES[0];
  const activeRoute = currentLocation.parent && allowedSet.has(currentLocation.parent)
    ? currentLocation.parent : currentLocation.href;

  const showRoleSelector = actor?.workspace !== 'management' || identities.length > 1;
  // A role switch can leave a cached page from the previous session on screen.
  if (actor && !canAccessRoute(actor, pathname)) redirect(getDefaultRouteForActor(actor));

  function handleQuickSearch(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = quickCode.trim().toUpperCase();
    if (!cleaned) return;
    router.push(`/identity?code=${encodeURIComponent(cleaned)}`);
  }

  async function handleLogout() {
    closeMenu();
    try { await logout(); }
    catch {
      notify({ tone: 'error', title: '退出未完成，请重试' });
      return;
    }
    notify({ tone: 'info', title: '已退出当前岗位', description: '请重新选择企业与岗位登录' });
    router.push('/login');
  }

  function renderSidebarBody(collapsed: boolean, navRef?: React.Ref<HTMLElement>) {
    return (
      <div className="workspace-sidebar" data-collapsed={collapsed}>
        <div className="min-h-0 overflow-y-auto overflow-x-hidden">
          <div className="rail-brand">
            <Link href={getDefaultRouteForActor(actor)} onClick={closeMenu} aria-label="智权链 · 锂安溯">
              <TrustGuardBrandLogo size="sm" />
              <span className="rail-label"><strong>智权链 · 锂安溯</strong><small>{actor?.workspace === 'management' ? '企业管理工作台' : '动力电池溯源工作台'}</small></span>
            </Link>
          </div>
          <nav ref={navRef} aria-label="主导航">
            {displayedGroups.map(section => (
              <div key={section.group}>
                <div className="rail-group rail-label">{section.group}</div>
                {section.items.map(item => {
                  const Icon = ROUTE_ICONS[item.href];
                  const active = activeRoute === item.href;
                  return (
                    <Link key={item.href} href={item.href} aria-label={item.label} title={collapsed ? item.label : undefined}
                      aria-current={active ? 'page' : undefined} className="rail-item" onClick={closeMenu}>
                      <Icon className="size-[18px] shrink-0" />
                      <span className="rail-label">{item.label}</span>
                    </Link>
                  );
                })}
              </div>
            ))}
          </nav>
        </div>
        <div className="rail-footer">
          <button type="button" className="rail-item" onClick={() => void handleLogout()} aria-label="退出登录" title={collapsed ? "退出登录" : undefined}>
            <LogOut size={18} /><span className="rail-label">退出登录</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen text-ink workspace-shell">
      <aside
        className={`workspace-rail sticky top-0 z-40 hidden h-dvh shrink-0 overflow-hidden lg:block ${sidebarCollapsed ? 'w-[76px]' : 'w-[224px]'}`}
        onPointerEnter={e => {
          if (e.pointerType === 'mouse') { cancelCollapse(); setSidebarCollapsed(false); }
        }}
        onPointerLeave={e => { if (e.pointerType === 'mouse') deferCollapse(e.currentTarget); }}
        onFocusCapture={e => {
          if (e.target.matches(':focus-visible')) { cancelCollapse(); setSidebarCollapsed(false); }
        }}
        onBlurCapture={e => {
          if (!e.currentTarget.contains(e.relatedTarget) && !e.currentTarget.matches(':hover')) deferCollapse(e.currentTarget);
        }}
      >
        {renderSidebarBody(sidebarCollapsed, desktopNav)}
      </aside>

      {/* Mobile Drawer Sidebar */}
      <dialog ref={mobileMenu} aria-label="工作台导航" className="workspace-mobile-nav"
        onClick={e => { if (e.target === e.currentTarget) closeMenu(); }}>
        <div className="relative h-full">
          <button className="mobile-dismiss" type="button" aria-label="关闭菜单" onClick={closeMenu}><X size={18}/></button>
          {renderSidebarBody(false)}
        </div>
      </dialog>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar (64px) */}
        <header className="workspace-toolbar sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-line/85 bg-white/88 px-4 backdrop-blur-md sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => mobileMenu.current?.showModal()}
              className="cursor-pointer rounded-lg border border-line p-1.5 text-ink hover:bg-subtle lg:hidden"
              aria-label="打开菜单"
            >
              <Menu className="h-4 w-4" />
            </button>

            <div className="work-crumbs hidden shrink-0 items-center gap-2 text-base sm:flex">
              <span className="text-ink-secondary">{currentLocation.group}</span>
              <span className="text-ink-muted">/</span>
              <span key={pathname} className="work-crumb font-bold text-navy-900">{currentLocation.label}</span>
            </div>

            {actor && !actor.taskAsset && pathname !== '/identity' && allowedSet.has('/identity') && <form onSubmit={handleQuickSearch} className="hidden min-w-0 items-center gap-1.5 md:flex">
              <div className="relative w-40 min-w-0 transition-[width] duration-200 lg:w-48 xl:w-64 xl:focus-within:w-80">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-ink-muted" />
                <input
                  type="text"
                  value={quickCode}
                  onChange={e => setQuickCode(e.target.value.toUpperCase())}
                  aria-label="快速检索电池编码"
                  placeholder="24 位电池编码"
                  className="mono h-10 w-full rounded-lg border border-line bg-canvas px-8 text-sm text-ink outline-none transition focus:border-brand focus:bg-white focus:ring-2 focus:ring-brand/15"
                />
                {quickCode && (
                  <button
                    type="button"
                    onClick={() => setQuickCode('')}
                    aria-label="清空编码"
                    className="absolute top-1/2 right-0 -translate-y-1/2 cursor-pointer rounded p-2 text-ink-secondary hover:text-ink"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <button
                type="submit"
                className="work-primary shrink-0"
              >
                查询
              </button>
            </form>}
          </div>

          {/* Right Tools & Current Role */}
          <div className="flex items-center gap-2">
            {/* Role Selector */}
            <div className="workspace-role" aria-busy={switching}>
              <span className="workspace-role-caption" aria-hidden={showRoleSelector}>
                <span className="workspace-role-org">{ORG_PROFILES.find(org => org.mspId === actor?.mspId)?.shortName}</span>
                <strong key={actor?.name}>{actor?.roleLabel ?? '加载中…'}</strong>
              </span>
              <span key={actor?.name} aria-hidden={showRoleSelector} className="workspace-role-code">{actor?.name}</span>
              {showRoleSelector && <><select
                className="workspace-role-select"
                aria-label="切换服务端 mTLS 白名单身份"
                disabled={switching || identities.length === 0}
                value={actor?.name ?? ''}
                onChange={e => {
                  if (e.target.value) {
                    const nextId = identities.find(i => i.name === e.target.value);
                    void switchActor(e.target.value).then(() => {
                      if (!nextId) return;
                      notify({
                        tone: 'info',
                        title: `已切换身份：${nextId.roleLabel}`,
                        description: nextId.orgLabel.split(' ')[0],
                      });
                    }).catch(() => notify({ tone: 'error', title: '岗位切换未完成', description: '请核对当前企业和岗位后重试。' }));
                  }
                }}
              >
                {!actor && <option value="">加载中...</option>}
                {actor?.taskAsset && <option value={actor.name}>{actor.roleLabel} · {actor.name} · 任务岗位</option>}
                {identities.map(i=><option key={i.name} value={i.name}>{i.roleLabel} · {i.name}</option>)}
              </select>
              <ChevronDown aria-hidden="true" className="workspace-role-chevron" /></>}
            </div>
          </div>
        </header>

        <main data-route={pathname} className="workspace-content mx-auto w-full max-w-[1600px] flex-1 p-4 sm:p-6">
          <div key={pathname} className="animate-page-in">
            {switching ? <p role="status">正在切换岗位…</p> : <React.Fragment key={actor?.receiptScope ?? actor?.name}>
              {actor?.receiptScope && <PendingReceipts scope={actor.receiptScope} />}
              {children}
            </React.Fragment>}
          </div>
        </main>
      </div>
    </div>
  );
}
