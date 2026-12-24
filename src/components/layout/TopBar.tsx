import { ChevronDown, Menu, RefreshCw } from 'lucide-react';
import type { NavSection, SimulationScenario, TimeRange } from '../../types/observability';
import { SCENARIO_META, TIME_RANGE_META } from '../../utils/simulation';
import { NAV_ITEMS } from './Sidebar';

interface TopBarProps {
  activeSection: NavSection;
  scenario: SimulationScenario;
  timeRange: TimeRange;
  onScenarioChange: (scenario: SimulationScenario) => void;
  onTimeRangeChange: (range: TimeRange) => void;
  onSimulateRefresh: () => void;
  onOpenMobileMenu: () => void;
}

export function TopBar({
  activeSection,
  scenario,
  timeRange,
  onScenarioChange,
  onTimeRangeChange,
  onSimulateRefresh,
  onOpenMobileMenu,
}: TopBarProps) {
  const currentNav = NAV_ITEMS.find((n) => n.id === activeSection);
  const sectionLabel = currentNav ? currentNav.label : 'Overview';

  return (
    <header className="sticky top-0 z-30 h-16 bg-[#090e1a]/95 backdrop-blur-sm border-b border-slate-800 px-4 lg:px-8 flex items-center justify-between gap-4">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="lg:hidden p-2 -ml-2 text-slate-300 hover:text-white rounded-md cursor-pointer"
        >
          <Menu className="w-5 h-5" />
        </button>
        <div className="flex items-center gap-2 text-sm min-w-0 whitespace-nowrap">
          <span className="hidden sm:inline text-slate-500">ObservaAI Studio</span>
          <span aria-hidden="true" className="hidden sm:inline text-slate-600">/</span>
          <h1 className="font-semibold text-slate-100 truncate">{sectionLabel}</h1>
        </div>
      </div>

      <div className="flex items-center gap-2 sm:gap-3 shrink-0">
        <label className="sr-only" htmlFor="scenario-select">
          Simulation scenario
        </label>
        <div className="relative">
          <select
            id="scenario-select"
            value={scenario}
            onChange={(e) => onScenarioChange(e.target.value as SimulationScenario)}
            className="appearance-none h-9 pl-3 pr-8 text-xs font-medium bg-[#0f172a] border border-slate-700 rounded-md text-slate-200 hover:border-slate-600 cursor-pointer"
          >
            {(Object.keys(SCENARIO_META) as SimulationScenario[]).map((key) => (
              <option key={key} value={key}>
                {SCENARIO_META[key].label}
              </option>
            ))}
          </select>
          <ChevronDown
            className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2"
            aria-hidden="true"
          />
        </div>

        <div
          role="group"
          aria-label="Time range"
          className="hidden md:flex items-center bg-[#0f172a] border border-slate-800 rounded-md p-0.5"
        >
          {(Object.keys(TIME_RANGE_META) as TimeRange[]).map((range) => (
            <button
              key={range}
              type="button"
              aria-pressed={timeRange === range}
              onClick={() => onTimeRangeChange(range)}
              className={`px-2.5 py-1 text-xs font-mono rounded-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                timeRange === range
                  ? 'bg-slate-800 text-slate-100 font-medium'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {range}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onSimulateRefresh}
          aria-label="Refresh simulated metrics"
          className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-medium bg-orange-600 hover:bg-orange-500 text-white rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span className="hidden sm:inline">Refresh</span>
        </button>
      </div>
    </header>
  );
}
