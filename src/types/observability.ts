export type NavSection =
  | 'overview'
  | 'infrastructure'
  | 'kubernetes'
  | 'promql'
  | 'dashboard-builder'
  | 'alerts'
  | 'incidents'
  | 'chat'
  | 'export'
  | 'settings';

export type SimulationScenario = 'normal' | 'cpu_spike' | 'memory_leak' | 'api_outage';

export type TimeRange = '15m' | '1h' | '6h' | '24h';

export type SeverityLevel = 'critical' | 'warning' | 'info';

export type HealthStatus = 'healthy' | 'degraded' | 'critical';

export type PodPhase = 'Running' | 'Pending' | 'CrashLoopBackOff' | 'Terminating';

export interface TimeSeriesPoint {
  time: string;
  cpu: number;
  memory: number;
  diskIo: number;
  networkInMbps: number;
  networkOutMbps: number;
  requestRate: number;
  errorRate: number;
  latencyP50Ms: number;
  latencyP95Ms: number;
  latencyP99Ms: number;
}

export interface HostMetric {
  id: string;
  hostname: string;
  region: string;
  role: string;
  os: string;
  ip: string;
  cpuCores: number;
  memoryTotalGb: number;
  diskTotalGb: number;
  cpuPercent: number;
  memoryPercent: number;
  diskPercent: number;
  loadAvg1m: number;
  networkInMbps: number;
  networkOutMbps: number;
  uptimeDays: number;
  status: HealthStatus;
  series: TimeSeriesPoint[];
}

export interface KubernetesNode {
  name: string;
  zone: string;
  instanceType: string;
  status: 'Ready' | 'MemoryPressure' | 'NotReady';
  cpuAllocatedPercent: number;
  memoryAllocatedPercent: number;
  podsRunning: number;
  podsCapacity: number;
  kubeletVersion: string;
}

export interface KubernetesPod {
  name: string;
  namespace: string;
  node: string;
  phase: PodPhase;
  ready: string;
  restarts: number;
  cpuMillicores: number;
  memoryMiB: number;
  age: string;
  image: string;
}

export interface ServiceHealth {
  id: string;
  name: string;
  tier: string;
  availabilityPercent: number;
  rps: number;
  errorRatePercent: number;
  p95LatencyMs: number;
  p99LatencyMs: number;
  owner: string;
  status: HealthStatus;
}

export interface ActiveAlert {
  id: string;
  name: string;
  severity: SeverityLevel;
  source: string;
  target: string;
  value: string;
  threshold: string;
  startedAt: string;
  duration: string;
  summary: string;
  promql: string;
}

export interface IncidentTimelineEvent {
  time: string;
  actor: string;
  detail: string;
  kind: 'detection' | 'metric' | 'analysis' | 'action';
}

export interface Incident {
  id: string;
  title: string;
  severity: SeverityLevel;
  status: 'active' | 'investigating' | 'resolved';
  service: string;
  startedAt: string;
  duration: string;
  impactSummary: string;
  rootCauseHypothesis: string;
  confidencePercent: number;
  correlatedSignals: { label: string; value: string; baseline: string; delta: string }[];
  recommendedActions: string[];
  promqlChecks: string[];
  timeline: IncidentTimelineEvent[];
}

export interface PromQLDiagnostic {
  level: 'error' | 'warning' | 'info';
  message: string;
}

export interface PromQLValidation {
  valid: boolean;
  diagnostics: PromQLDiagnostic[];
  metricsDetected: string[];
  functionsUsed: string[];
}

export interface PromQLGenerationResult {
  id: string;
  prompt: string;
  title: string;
  category: string;
  query: string;
  explanation: string;
  recommendedUnit: string;
  alertSuggestion: string;
  validation: PromQLValidation;
  createdAt: string;
}

export type GrafanaPanelType = 'timeseries' | 'stat' | 'gauge' | 'table' | 'barchart';

export interface GrafanaPanelConfig {
  id: string;
  title: string;
  type: GrafanaPanelType;
  promql: string;
  legendFormat: string;
  unit: string;
  gridW: number;
  gridH: number;
  description: string;
  thresholdWarning?: number;
  thresholdCritical?: number;
  enabled: boolean;
}

export interface GrafanaDashboardConfig {
  title: string;
  uid: string;
  description: string;
  datasourceName: string;
  refreshInterval: string;
  timeFrom: string;
  tags: string[];
  panels: GrafanaPanelConfig[];
}

export interface AlertRuleConfig {
  id: string;
  alert: string;
  expr: string;
  forDuration: string;
  severity: SeverityLevel;
  team: string;
  summary: string;
  description: string;
  runbookUrl: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  promql?: string;
  timestamp: string;
  references?: string[];
}

export interface SimulationSnapshot {
  scenario: SimulationScenario;
  timeRange: TimeRange;
  tick: number;
  generatedAt: string;
  summary: {
    clusterAvailability: number;
    avgCpuPercent: number;
    avgMemoryPercent: number;
    avgDiskPercent: number;
    totalNetworkGbps: number;
    totalRps: number;
    errorRatePercent: number;
    p95LatencyMs: number;
    p99LatencyMs: number;
    activeAlertsCount: number;
    criticalAlertsCount: number;
    runningPods: number;
    totalPods: number;
    unhealthyPods: number;
  };
  overviewSeries: TimeSeriesPoint[];
  hosts: HostMetric[];
  nodes: KubernetesNode[];
  pods: KubernetesPod[];
  services: ServiceHealth[];
  alerts: ActiveAlert[];
  incidents: Incident[];
}
