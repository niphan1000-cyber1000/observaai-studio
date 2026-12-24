import { useEffect, useMemo, useState } from 'react';
import type {
  AlertRuleConfig,
  GrafanaDashboardConfig,
  NavSection,
  PromQLGenerationResult,
  SimulationScenario,
  TimeRange,
} from './types/observability';
import { generateSimulationSnapshot } from './utils/simulation';
import { DEFAULT_ALERT_RULES, DEFAULT_GRAFANA_PANELS } from './utils/defaults';
import { NAV_ITEMS, Sidebar } from './components/layout/Sidebar';
import { TopBar } from './components/layout/TopBar';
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

export default function App() {
  const [activeSection, setActiveSection] = useState<NavSection>(() => readSectionFromHash());
  const [scenario, setScenario] = useState<SimulationScenario>('normal');
  const [timeRange, setTimeRange] = useState<TimeRange>('1h');
  const [tick, setTick] = useState<number>(0);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [savedQueries, setSavedQueries] = useState<PromQLGenerationResult[]>([]);
  const [alertRules, setAlertRules] = useState<AlertRuleConfig[]>(DEFAULT_ALERT_RULES);
  const [dashboardConfig, setDashboardConfig] = useState<GrafanaDashboardConfig>({
    title: 'ObservaAI Production Overview',
    uid: 'observaai-prod-overview',
    description:
      'Generated client-side by ObservaAI Studio. Import with your Prometheus datasource.',
    datasourceName: 'Prometheus',
    refreshInterval: '30s',
    timeFrom: 'now-1h',
    tags: ['observaai', 'prometheus', 'kubernetes'],
    panels: DEFAULT_GRAFANA_PANELS,
  });

  useEffect(() => {
    const onHashChange = () => {
      setActiveSection(readSectionFromHash());
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const navigate = (section: NavSection) => {
    setActiveSection(section);
    window.location.hash = section;
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const snapshot = useMemo(
    () => generateSimulationSnapshot(scenario, timeRange, tick),
    [scenario, timeRange, tick]
  );

  const handleSaveQuery = (item: PromQLGenerationResult) => {
    setSavedQueries((prev) => {
      if (prev.some((q) => q.query.trim() === item.query.trim())) return prev;
      return [item, ...prev];
    });
  };

  return (
    <div className="min-h-screen bg-[#090e1a] text-slate-100 flex">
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
          onScenarioChange={setScenario}
          onTimeRangeChange={setTimeRange}
          onSimulateRefresh={() => setTick((t) => t + 1)}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
        />

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {activeSection === 'overview' && (
            <OverviewView snapshot={snapshot} onNavigate={navigate} />
          )}
          {activeSection === 'infrastructure' && (
            <InfrastructureView snapshot={snapshot} />
          )}
          {activeSection === 'kubernetes' && <KubernetesView snapshot={snapshot} />}
          {activeSection === 'promql' && (
            <PromQLAssistantView
              savedQueries={savedQueries}
              onSaveQuery={handleSaveQuery}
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
            <IncidentAnalysisView snapshot={snapshot} />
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
          {activeSection === 'settings' && <SettingsView />}
        </main>
      </div>
    </div>
  );
}
