import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AlertRuleConfig,
  GrafanaDashboardConfig,
  NavSection,
  PersistedDemoState,
  PromQLGenerationResult,
  SimulationScenario,
  TimeRange,
} from './types/observability';
import { SCENARIO_META, generateSimulationSnapshot } from './utils/simulation';
import {
  clearDemoState,
  getDefaultDemoState,
  loadDemoStateWithWarnings,
  saveDemoState,
} from './utils/storage';
import { NAV_ITEMS, Sidebar } from './components/layout/Sidebar';
import { TopBar } from './components/layout/TopBar';
import { DemoBanner } from './components/layout/DemoBanner';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { OverviewView } from './components/views/OverviewView';
import { InfrastructureView } from './components/views/InfrastructureView';
import { KubernetesView } from './components/views/KubernetesView';
import { PromQLAssistantView } from './components/views/PromQLAssistantView';
import { DashboardBuilderView } from './components/views/DashboardBuilderView';
import { AlertIntelligenceView } from './components/views/AlertIntelligenceView';
import { IncidentAnalysisView } from './components/views/IncidentAnalysisView';
import { AIChatView } from './components/views/AIChatView';
import { ExportCenterView } from './components/views/ExportCenterView';
import { SettingsView } from './components/views/SettingsView';

const VALID_SECTIONS = new Set<NavSection>(NAV_ITEMS.map((n) => n.id));

function readSectionFromHash(): NavSection {
  const hash = window.location.hash.replace(/^#/, '') as NavSection;
  return VALID_SECTIONS.has(hash) ? hash : 'overview';
}

function DashboardLoadingSkeleton() {
  return (
    <div aria-busy="true" aria-label="Refreshing simulated metrics" className="space-y-6">
      <div className="h-12 w-72 bg-slate-800/60 rounded-md" />
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-28 bg-[#0f172a] border border-slate-800 rounded-lg" />
        ))}
      </div>
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <div className="h-72 bg-[#0f172a] border border-slate-800 rounded-lg" />
        <div className="h-72 bg-[#0f172a] border border-slate-800 rounded-lg" />
      </div>
    </div>
  );
}

export default function App() {
  const initialLoaded = useMemo(() => loadDemoStateWithWarnings(), []);
  const initialState = initialLoaded.state;
  const [storageWarnings, setStorageWarnings] = useState<string[]>(initialLoaded.warnings);

  const [activeSection, setActiveSection] = useState<NavSection>(() => readSectionFromHash());
  const [scenario, setScenario] = useState<SimulationScenario>(initialState.scenario);
  const [timeRange, setTimeRange] = useState<TimeRange>(initialState.timeRange);
  const [tick, setTick] = useState<number>(0);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [announcement, setAnnouncement] = useState('');

  const [savedQueries, setSavedQueries] = useState<PromQLGenerationResult[]>(
    initialState.savedQueries
  );
  const [alertRules, setAlertRules] = useState<AlertRuleConfig[]>(initialState.alertRules);
  const [dashboardConfig, setDashboardConfig] = useState<GrafanaDashboardConfig>(
    initialState.dashboardConfig
  );
  const [completedIncidentActions, setCompletedIncidentActions] = useState<
    Record<string, boolean>
  >(initialState.completedIncidentActions);

  const refreshTimerRef = useRef<number | null>(null);

  useEffect(() => {
    saveDemoState({
      version: 1,
      scenario,
      timeRange,
      savedQueries,
      dashboardConfig,
      alertRules,
      completedIncidentActions,
    });
  }, [
    scenario,
    timeRange,
    savedQueries,
    dashboardConfig,
    alertRules,
    completedIncidentActions,
  ]);

  useEffect(() => {
    const onHashChange = () => {
      setActiveSection(readSectionFromHash());
    };
    window.addEventListener('hashchange', onHashChange);
    return () => {
      window.removeEventListener('hashchange', onHashChange);
      if (refreshTimerRef.current !== null) {
        window.clearTimeout(refreshTimerRef.current);
      }
    };
  }, []);

  const announce = useCallback((text: string) => {
    setAnnouncement(text);
  }, []);

  const navigate = (section: NavSection) => {
    setActiveSection(section);
    window.location.hash = section;
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const triggerSimulatedRefresh = (nextTick: number, message: string) => {
    setIsRefreshing(true);
    setTick(nextTick);
    if (refreshTimerRef.current !== null) {
      window.clearTimeout(refreshTimerRef.current);
    }
    refreshTimerRef.current = window.setTimeout(() => {
      setIsRefreshing(false);
      announce(message);
    }, 180);
  };

  const handleScenarioChange = (next: SimulationScenario) => {
    setScenario(next);
    triggerSimulatedRefresh(tick, `Switched simulated scenario to ${SCENARIO_META[next].label}.`);
  };

  const handleRefresh = () => {
    triggerSimulatedRefresh(tick + 1, 'Simulated metrics refreshed.');
  };

  const snapshot = useMemo(
    () => generateSimulationSnapshot(scenario, timeRange, tick),
    [scenario, timeRange, tick]
  );

  const handleSaveQuery = (item: PromQLGenerationResult) => {
    setSavedQueries((prev) => {
      if (prev.some((q) => q.query.trim() === item.query.trim())) return prev;
      announce(`Saved "${item.title}" to export pack.`);
      return [item, ...prev];
    });
  };

  const handleDeleteSavedQuery = (id: string) => {
    setSavedQueries((prev) => prev.filter((q) => q.id !== id));
    announce('Removed saved query from export pack.');
  };

  const handleToggleIncidentAction = (key: string) => {
    setCompletedIncidentActions((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleResetDemoData = () => {
    clearDemoState();
    const defaults = getDefaultDemoState();
    setScenario(defaults.scenario);
    setTimeRange(defaults.timeRange);
    setSavedQueries(defaults.savedQueries);
    setAlertRules(defaults.alertRules);
    setDashboardConfig(defaults.dashboardConfig);
    setCompletedIncidentActions(defaults.completedIncidentActions);
    setStorageWarnings([]);
    setTick(0);
    announce('All local demo data and saved artifacts have been reset to defaults.');
  };

  const currentDemoState = useMemo<PersistedDemoState>(
    () => ({
      version: 1,
      scenario,
      timeRange,
      savedQueries,
      dashboardConfig,
      alertRules,
      completedIncidentActions,
    }),
    [
      scenario,
      timeRange,
      savedQueries,
      dashboardConfig,
      alertRules,
      completedIncidentActions,
    ]
  );

  const handleImportDemoState = (imported: PersistedDemoState) => {
    setScenario(imported.scenario);
    setTimeRange(imported.timeRange);
    setSavedQueries(imported.savedQueries);
    setAlertRules(imported.alertRules);
    setDashboardConfig(imported.dashboardConfig);
    setCompletedIncidentActions(imported.completedIncidentActions);
    setStorageWarnings([]);
    setTick(0);
    announce('Imported project configuration validated and applied.');
  };

  return (
    <div className="min-h-screen bg-[#090e1a] text-slate-100 flex">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:px-4 focus:py-2 focus:bg-orange-600 focus:text-white focus:text-xs focus:font-medium focus:rounded-md"
      >
        Skip to main content
      </a>

      <div aria-live="polite" className="sr-only">
        {announcement}
      </div>

      <Sidebar
        activeSection={activeSection}
        onSelect={navigate}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        alertCount={snapshot.alerts.length}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <TopBar
          activeSection={activeSection}
          scenario={scenario}
          timeRange={timeRange}
          onScenarioChange={handleScenarioChange}
          onTimeRangeChange={setTimeRange}
          onSimulateRefresh={handleRefresh}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
        />

        <DemoBanner />

        <main
          id="main-content"
          tabIndex={-1}
          className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto focus:outline-none"
        >
          <ErrorBoundary onResetDemoData={handleResetDemoData}>
            {isRefreshing &&
            (activeSection === 'overview' ||
              activeSection === 'infrastructure' ||
              activeSection === 'kubernetes') ? (
              <DashboardLoadingSkeleton />
            ) : (
              <>
                {activeSection === 'overview' && (
                  <OverviewView snapshot={snapshot} onNavigate={navigate} />
                )}
                {activeSection === 'infrastructure' && (
                  <InfrastructureView snapshot={snapshot} />
                )}
                {activeSection === 'kubernetes' && (
                  <KubernetesView snapshot={snapshot} />
                )}
                {activeSection === 'promql' && (
                  <PromQLAssistantView
                    savedQueries={savedQueries}
                    onSaveQuery={handleSaveQuery}
                    onDeleteSavedQuery={handleDeleteSavedQuery}
                  />
                )}
                {activeSection === 'dashboard-builder' && (
                  <DashboardBuilderView
                    config={dashboardConfig}
                    onChange={setDashboardConfig}
                  />
                )}
                {activeSection === 'alerts' && (
                  <AlertIntelligenceView
                    rules={alertRules}
                    onChangeRules={setAlertRules}
                  />
                )}
                {activeSection === 'incidents' && (
                  <IncidentAnalysisView
                    snapshot={snapshot}
                    completedActions={completedIncidentActions}
                    onToggleAction={handleToggleIncidentAction}
                  />
                )}
                {activeSection === 'chat' && <AIChatView snapshot={snapshot} />}
                {activeSection === 'export' && (
                  <ExportCenterView
                    snapshot={snapshot}
                    dashboardConfig={dashboardConfig}
                    alertRules={alertRules}
                    savedQueries={savedQueries}
                  />
                )}
                {activeSection === 'settings' && (
                  <SettingsView
                    currentDemoState={currentDemoState}
                    storageWarnings={storageWarnings}
                    savedQueriesCount={savedQueries.length}
                    alertRulesCount={alertRules.length}
                    panelCount={dashboardConfig.panels.length}
                    onImportDemoState={handleImportDemoState}
                    onResetDemoData={handleResetDemoData}
                  />
                )}
              </>
            )}
          </ErrorBoundary>
        </main>
      </div>
    </div>
  );
}
