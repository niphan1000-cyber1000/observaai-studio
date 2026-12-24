import { useEffect } from 'react';
import {
  Activity,
  BellRing,
  Blocks,
  Boxes,
  FileDown,
  LayoutDashboard,
  MessageSquareCode,
  Server,
  Settings,
  ShieldAlert,
  Terminal,
  X,
} from 'lucide-react';
import type { NavSection } from '../../types/observability';

export interface NavItemDef {
  id: NavSection;
  label: string;
  group: 'Monitor' | 'AI Copilot' | 'Workspace';
  icon: typeof LayoutDashboard;
}

export const NAV_ITEMS: NavItemDef[] = [
  { id: 'overview', label: 'Overview', group: 'Monitor', icon: LayoutDashboard },
  { id: 'infrastructure', label: 'Infrastructure', group: 'Monitor', icon: Server },
  { id: 'kubernetes', label: 'Kubernetes', group: 'Monitor', icon: Boxes },
  { id: 'promql', label: 'AI Query Assistant', group: 'AI Copilot', icon: Terminal },
  { id: 'dashboard-builder', label: 'Dashboard Builder', group: 'AI Copilot', icon: Blocks },
  { id: 'alerts', label: 'Alert Intelligence', group: 'AI Copilot', icon: BellRing },
  { id: 'incidents', label: 'Incident Analysis', group: 'AI Copilot', icon: ShieldAlert },
  { id: 'chat', label: 'AI Chat', group: 'AI Copilot', icon: MessageSquareCode },
  { id: 'export', label: 'Export Center', group: 'Workspace', icon: FileDown },
  { id: 'settings', label: 'Settings', group: 'Workspace', icon: Settings },
];

interface SidebarProps {
  activeSection: NavSection;
  onSelect: (section: NavSection) => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  alertCount: number;
}

export function Sidebar({
  activeSection,
  onSelect,
  mobileOpen,
  onCloseMobile,
  alertCount,
}: SidebarProps) {
  const groups: Array<'Monitor' | 'AI Copilot' | 'Workspace'> = [
    'Monitor',
    'AI Copilot',
    'Workspace',
  ];

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onCloseMobile();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen, onCloseMobile]);

  const handleNavClick = (id: NavSection) => {
    onSelect(id);
    onCloseMobile();
  };

  const navContent = (
    <div className="flex flex-col h-full bg-[#0b1120] border-r border-slate-800">
      <div className="flex items-center justify-between px-5 h-16 border-b border-slate-800 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-md bg-orange-500/15 border border-orange-500/30 flex items-center justify-center shrink-0">
            <Activity className="w-4 h-4 text-orange-400" aria-hidden="true" />
          </div>
          <span className="font-semibold text-[15px] tracking-tight text-slate-100 whitespace-nowrap font-[var(--font-display)]">
            ObservaAI Studio
          </span>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation menu"
          className="lg:hidden p-1.5 text-slate-400 hover:text-slate-100 rounded-md cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav aria-label="Primary navigation" className="flex-1 overflow-y-auto px-3 py-5 space-y-6">
        {groups.map((group) => (
          <div key={group}>
            <p className="px-3 mb-2 text-[11px] font-medium text-slate-500 tracking-wide">
              {group}
            </p>
            <ul className="space-y-0.5">
              {NAV_ITEMS.filter((item) => item.group === group).map((item) => {
                const Icon = item.icon;
                const isActive = activeSection === item.id;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => handleNavClick(item.id)}
                      aria-current={isActive ? 'page' : undefined}
                      className={`w-full flex items-center justify-between gap-2.5 px-3 py-2 text-sm rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                        isActive
                          ? 'bg-orange-500/12 text-orange-300 font-medium'
                          : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/50'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0 truncate">
                        <Icon
                          className={`w-4 h-4 shrink-0 ${
                            isActive ? 'text-orange-400' : 'text-slate-500'
                          }`}
                          aria-hidden="true"
                        />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {item.id === 'alerts' && alertCount > 0 && (
                        <span
                          aria-label={`${alertCount} active simulated alerts`}
                          className="text-xs font-mono tabular text-amber-400 shrink-0"
                        >
                          {alertCount}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="px-5 py-4 border-t border-slate-800 text-xs text-slate-400 space-y-1 shrink-0">
        <p className="font-medium text-slate-300">Demo Mode Active</p>
        <p className="text-slate-500 leading-relaxed">
          Simulated Prometheus &amp; Grafana data. Saved locally in browser only.
        </p>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block w-64 shrink-0 h-screen sticky top-0">
        {navContent}
      </aside>

      {mobileOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
          className="fixed inset-0 z-50 lg:hidden flex"
        >
          <button
            type="button"
            aria-label="Dismiss navigation backdrop"
            onClick={onCloseMobile}
            className="fixed inset-0 bg-black/60 backdrop-blur-xs cursor-pointer"
          />
          <aside className="relative z-10 w-64 max-w-[80vw] h-full shadow-2xl">
            {navContent}
          </aside>
        </div>
      )}
    </>
  );
}
