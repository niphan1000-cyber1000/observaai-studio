import type {
  ActiveAlert,
  HealthStatus,
  HostMetric,
  Incident,
  KubernetesNode,
  KubernetesPod,
  ServiceHealth,
  SimulationScenario,
  SimulationSnapshot,
  TimeRange,
  TimeSeriesPoint,
} from '../types/observability';

export const SCENARIO_META: Record<
  SimulationScenario,
  { label: string; description: string; shortLabel: string }
> = {
  normal: {
    label: 'Normal Load',
    shortLabel: 'Normal',
    description: 'Steady production traffic within nominal SLO budgets.',
  },
  cpu_spike: {
    label: 'CPU Spike',
    shortLabel: 'CPU Spike',
    description: 'Runaway batch worker saturating compute nodes in ap-southeast-1.',
  },
  memory_leak: {
    label: 'Memory Leak',
    shortLabel: 'Memory Leak',
    description: 'Progressive heap growth in checkout-service causing OOM restarts.',
  },
  api_outage: {
    label: 'API Outage',
    shortLabel: 'API Outage',
    description: 'Upstream payment gateway timeouts driving 5xx errors and p99 latency spikes.',
  },
};

export const TIME_RANGE_META: Record<
  TimeRange,
  { label: string; points: number; stepMinutes: number }
> = {
  '15m': { label: '15m', points: 16, stepMinutes: 1 },
  '1h': { label: '1h', points: 24, stepMinutes: 2.5 },
  '6h': { label: '6h', points: 24, stepMinutes: 15 },
  '24h': { label: '24h', points: 24, stepMinutes: 60 },
};

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function round(value: number, decimals = 1): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function scenarioSeed(scenario: SimulationScenario): number {
  switch (scenario) {
    case 'normal':
      return 104729;
    case 'cpu_spike':
      return 229103;
    case 'memory_leak':
      return 384917;
    case 'api_outage':
      return 512839;
  }
}

function formatAxisLabel(index: number, total: number, stepMinutes: number): string {
  const minutesAgo = Math.round((total - 1 - index) * stepMinutes);
  const baseHour = 14;
  const baseMin = 30;
  let totalMinutes = baseHour * 60 + baseMin - minutesAgo;
  while (totalMinutes < 0) totalMinutes += 1440;
  const hh = String(Math.floor(totalMinutes / 60) % 24).padStart(2, '0');
  const mm = String(totalMinutes % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

function statusFromThresholds(
  value: number,
  warning: number,
  critical: number
): HealthStatus {
  if (value >= critical) return 'critical';
  if (value >= warning) return 'degraded';
  return 'healthy';
}

function buildSeries(
  rng: () => number,
  scenario: SimulationScenario,
  timeRange: TimeRange,
  hostBias: { cpu: number; mem: number; disk: number; net: number; primaryHot?: boolean }
): TimeSeriesPoint[] {
  const { points, stepMinutes } = TIME_RANGE_META[timeRange];
  const result: TimeSeriesPoint[] = [];

  for (let i = 0; i < points; i++) {
    const progress = i / Math.max(1, points - 1);
    const wave = Math.sin(progress * Math.PI * 2.5) * 4;
    const jitter = (rng() - 0.5) * 6;

    let cpu = hostBias.cpu + wave + jitter;
    let memory = hostBias.mem + Math.cos(progress * Math.PI * 1.8) * 2.2 + (rng() - 0.5) * 2.5;
    let diskIo = hostBias.disk + (rng() - 0.5) * 14;
    let networkIn = hostBias.net + wave * 12 + (rng() - 0.5) * 40;
    let networkOut = networkIn * 0.78 + (rng() - 0.5) * 20;
    let rps = 1420 + Math.sin(progress * Math.PI * 2) * 240 + (rng() - 0.5) * 130;
    let errorRate = 0.14 + Math.abs(rng() - 0.5) * 0.16;
    let p50 = 38 + (rng() - 0.5) * 8;
    let p95 = 112 + (rng() - 0.5) * 22;
    let p99 = 188 + (rng() - 0.5) * 35;

    if (scenario === 'cpu_spike' && progress > 0.45) {
      const ramp = Math.min(1, (progress - 0.45) / 0.25);
      const hotFactor = hostBias.primaryHot ? 1.0 : 0.42;
      cpu += 46 * ramp * hotFactor + (rng() - 0.3) * 6;
      diskIo += 32 * ramp * hotFactor;
      p95 += 180 * ramp * hotFactor;
      p99 += 340 * ramp * hotFactor;
      errorRate += 1.4 * ramp * hotFactor;
    } else if (scenario === 'memory_leak') {
      const leakFactor = hostBias.primaryHot ? 1.0 : 0.35;
      memory += 34 * progress * leakFactor + (rng() - 0.5) * 1.5;
      if (progress > 0.7 && hostBias.primaryHot) {
        cpu += 18 * (progress - 0.7) * 3;
        p95 += 140 * (progress - 0.7) * 3;
        p99 += 290 * (progress - 0.7) * 3;
        errorRate += 2.1 * (progress - 0.7) * 3;
      }
    } else if (scenario === 'api_outage' && progress > 0.5) {
      const surge = Math.min(1, (progress - 0.5) / 0.18);
      errorRate += 11.8 * surge + (rng() - 0.4) * 1.8;
      p50 += 190 * surge;
      p95 += 940 * surge;
      p99 += 1850 * surge;
      rps -= 360 * surge;
      networkOut *= 1 - 0.22 * surge;
      cpu += 16 * surge * (hostBias.primaryHot ? 1 : 0.5);
    }

    result.push({
      time: formatAxisLabel(i, points, stepMinutes),
      cpu: round(clamp(cpu, 4, 99.4)),
      memory: round(clamp(memory, 18, 98.6)),
      diskIo: round(clamp(diskIo, 8, 99)),
      networkInMbps: round(clamp(networkIn, 40, 2400)),
      networkOutMbps: round(clamp(networkOut, 30, 1950)),
      requestRate: Math.round(clamp(rps, 200, 4000)),
      errorRate: round(clamp(errorRate, 0.02, 24), 2),
      latencyP50Ms: Math.round(clamp(p50, 12, 1200)),
      latencyP95Ms: Math.round(clamp(p95, 35, 2800)),
      latencyP99Ms: Math.round(clamp(p99, 60, 4200)),
    });
  }

  return result;
}

const HOST_BLUEPRINTS = [
  {
    id: 'host-01',
    hostname: 'prod-api-01.ap-se1',
    region: 'ap-southeast-1',
    role: 'API Gateway',
    os: 'Ubuntu 24.04 LTS',
    ip: '10.24.10.11',
    cpuCores: 16,
    memoryTotalGb: 64,
    diskTotalGb: 500,
    baseCpu: 42,
    baseMem: 58,
    baseDisk: 44,
    baseNet: 410,
    uptimeDays: 68,
    primaryHot: true,
  },
  {
    id: 'host-02',
    hostname: 'prod-api-02.ap-se1',
    region: 'ap-southeast-1',
    role: 'API Gateway',
    os: 'Ubuntu 24.04 LTS',
    ip: '10.24.10.12',
    cpuCores: 16,
    memoryTotalGb: 64,
    diskTotalGb: 500,
    baseCpu: 39,
    baseMem: 55,
    baseDisk: 41,
    baseNet: 385,
    uptimeDays: 68,
    primaryHot: true,
  },
  {
    id: 'host-03',
    hostname: 'k8s-worker-01.ap-se1',
    region: 'ap-southeast-1',
    role: 'K8s Worker',
    os: 'Container-Optimized OS',
    ip: '10.24.12.21',
    cpuCores: 32,
    memoryTotalGb: 128,
    diskTotalGb: 1000,
    baseCpu: 48,
    baseMem: 62,
    baseDisk: 52,
    baseNet: 520,
    uptimeDays: 42,
    primaryHot: true,
  },
  {
    id: 'host-04',
    hostname: 'k8s-worker-02.us-e1',
    region: 'us-east-1',
    role: 'K8s Worker',
    os: 'Container-Optimized OS',
    ip: '10.30.12.22',
    cpuCores: 32,
    memoryTotalGb: 128,
    diskTotalGb: 1000,
    baseCpu: 41,
    baseMem: 54,
    baseDisk: 47,
    baseNet: 440,
    uptimeDays: 55,
    primaryHot: false,
  },
  {
    id: 'host-05',
    hostname: 'db-primary-01.ap-se1',
    region: 'ap-southeast-1',
    role: 'PostgreSQL Primary',
    os: 'Debian 12',
    ip: '10.24.20.5',
    cpuCores: 24,
    memoryTotalGb: 192,
    diskTotalGb: 2000,
    baseCpu: 36,
    baseMem: 68,
    baseDisk: 71,
    baseNet: 310,
    uptimeDays: 114,
    primaryHot: false,
  },
  {
    id: 'host-06',
    hostname: 'redis-cache-01.eu-w1',
    region: 'eu-west-1',
    role: 'Redis Cluster',
    os: 'Ubuntu 24.04 LTS',
    ip: '10.40.15.9',
    cpuCores: 8,
    memoryTotalGb: 64,
    diskTotalGb: 250,
    baseCpu: 24,
    baseMem: 61,
    baseDisk: 29,
    baseNet: 290,
    uptimeDays: 93,
    primaryHot: false,
  },
];

export function generateSimulationSnapshot(
  scenario: SimulationScenario,
  timeRange: TimeRange = '1h',
  tick = 0
): SimulationSnapshot {
  const rng = mulberry32(scenarioSeed(scenario) + tick * 7919);

  const hosts: HostMetric[] = HOST_BLUEPRINTS.map((bp) => {
    const series = buildSeries(rng, scenario, timeRange, {
      cpu: bp.baseCpu,
      mem: bp.baseMem,
      disk: bp.baseDisk,
      net: bp.baseNet,
      primaryHot: bp.primaryHot,
    });
    const latest = series[series.length - 1];
    const diskPercent = round(
      clamp(bp.baseDisk + (scenario === 'cpu_spike' && bp.primaryHot ? 14 : 0) + (rng() - 0.5) * 3, 18, 95)
    );
    const loadAvg1m = round((latest.cpu / 100) * bp.cpuCores * 0.92, 2);
    const cpuStatus = statusFromThresholds(latest.cpu, 72, 86);
    const memStatus = statusFromThresholds(latest.memory, 78, 90);
    const diskStatus = statusFromThresholds(diskPercent, 80, 92);

    const status: HealthStatus =
      cpuStatus === 'critical' || memStatus === 'critical' || diskStatus === 'critical'
        ? 'critical'
        : cpuStatus === 'degraded' || memStatus === 'degraded' || diskStatus === 'degraded'
        ? 'degraded'
        : 'healthy';

    return {
      id: bp.id,
      hostname: bp.hostname,
      region: bp.region,
      role: bp.role,
      os: bp.os,
      ip: bp.ip,
      cpuCores: bp.cpuCores,
      memoryTotalGb: bp.memoryTotalGb,
      diskTotalGb: bp.diskTotalGb,
      cpuPercent: latest.cpu,
      memoryPercent: latest.memory,
      diskPercent,
      loadAvg1m,
      networkInMbps: latest.networkInMbps,
      networkOutMbps: latest.networkOutMbps,
      uptimeDays: bp.uptimeDays,
      status,
      series,
    };
  });

  // Aggregate overview time-series across hosts
  const pointCount = hosts[0].series.length;
  const overviewSeries: TimeSeriesPoint[] = Array.from({ length: pointCount }, (_, idx) => {
    const avg = (fn: (p: TimeSeriesPoint) => number) =>
      hosts.reduce((sum, h) => sum + fn(h.series[idx]), 0) / hosts.length;
    const sum = (fn: (p: TimeSeriesPoint) => number) =>
      hosts.reduce((acc, h) => acc + fn(h.series[idx]), 0);

    return {
      time: hosts[0].series[idx].time,
      cpu: round(avg((p) => p.cpu)),
      memory: round(avg((p) => p.memory)),
      diskIo: round(avg((p) => p.diskIo)),
      networkInMbps: round(sum((p) => p.networkInMbps)),
      networkOutMbps: round(sum((p) => p.networkOutMbps)),
      requestRate: Math.round(sum((p) => p.requestRate) / 4.2),
      errorRate: round(avg((p) => p.errorRate), 2),
      latencyP50Ms: Math.round(avg((p) => p.latencyP50Ms)),
      latencyP95Ms: Math.round(avg((p) => p.latencyP95Ms)),
      latencyP99Ms: Math.round(avg((p) => p.latencyP99Ms)),
    };
  });

  const nodes: KubernetesNode[] = [
    {
      name: 'aks-pool-core-01',
      zone: 'ap-southeast-1a',
      instanceType: 'c6i.8xlarge',
      status: scenario === 'memory_leak' ? 'MemoryPressure' : 'Ready',
      cpuAllocatedPercent: scenario === 'cpu_spike' ? 92 : 61,
      memoryAllocatedPercent: scenario === 'memory_leak' ? 94 : 68,
      podsRunning: 34,
      podsCapacity: 48,
      kubeletVersion: 'v1.30.4',
    },
    {
      name: 'aks-pool-core-02',
      zone: 'ap-southeast-1b',
      instanceType: 'c6i.8xlarge',
      status: 'Ready',
      cpuAllocatedPercent: scenario === 'cpu_spike' ? 84 : 54,
      memoryAllocatedPercent: scenario === 'memory_leak' ? 82 : 64,
      podsRunning: 29,
      podsCapacity: 48,
      kubeletVersion: 'v1.30.4',
    },
    {
      name: 'aks-pool-data-01',
      zone: 'us-east-1a',
      instanceType: 'm6i.4xlarge',
      status: 'Ready',
      cpuAllocatedPercent: 49,
      memoryAllocatedPercent: 72,
      podsRunning: 21,
      podsCapacity: 36,
      kubeletVersion: 'v1.30.4',
    },
    {
      name: 'aks-pool-edge-01',
      zone: 'eu-west-1a',
      instanceType: 'c6i.4xlarge',
      status: scenario === 'api_outage' ? 'NotReady' : 'Ready',
      cpuAllocatedPercent: scenario === 'api_outage' ? 88 : 43,
      memoryAllocatedPercent: 56,
      podsRunning: scenario === 'api_outage' ? 14 : 22,
      podsCapacity: 36,
      kubeletVersion: 'v1.30.2',
    },
  ];

  const pods: KubernetesPod[] = [
    {
      name: 'api-gateway-7d9c4b8f-x2k9p',
      namespace: 'ingress',
      node: 'aks-pool-core-01',
      phase: scenario === 'api_outage' ? 'CrashLoopBackOff' : 'Running',
      ready: scenario === 'api_outage' ? '0/1' : '1/1',
      restarts: scenario === 'api_outage' ? 14 : 0,
      cpuMillicores: scenario === 'cpu_spike' ? 1850 : 420,
      memoryMiB: 512,
      age: '12d',
      image: 'registry.internal/api-gateway:2.14.1',
    },
    {
      name: 'api-gateway-7d9c4b8f-m8q1r',
      namespace: 'ingress',
      node: 'aks-pool-core-02',
      phase: 'Running',
      ready: '1/1',
      restarts: scenario === 'api_outage' ? 5 : 0,
      cpuMillicores: scenario === 'cpu_spike' ? 1620 : 395,
      memoryMiB: 498,
      age: '12d',
      image: 'registry.internal/api-gateway:2.14.1',
    },
    {
      name: 'checkout-service-65fb8-z9j4l',
      namespace: 'payments',
      node: 'aks-pool-core-01',
      phase: scenario === 'memory_leak' ? 'CrashLoopBackOff' : 'Running',
      ready: scenario === 'memory_leak' ? '0/1' : '1/1',
      restarts: scenario === 'memory_leak' ? 11 : 1,
      cpuMillicores: scenario === 'memory_leak' ? 980 : 310,
      memoryMiB: scenario === 'memory_leak' ? 3890 : 740,
      age: '4d',
      image: 'registry.internal/checkout-service:4.8.0',
    },
    {
      name: 'checkout-service-65fb8-p4t2w',
      namespace: 'payments',
      node: 'aks-pool-core-02',
      phase: 'Running',
      ready: '1/1',
      restarts: scenario === 'memory_leak' ? 4 : 0,
      cpuMillicores: 325,
      memoryMiB: scenario === 'memory_leak' ? 2940 : 715,
      age: '4d',
      image: 'registry.internal/checkout-service:4.8.0',
    },
    {
      name: 'payment-adapter-84c2d-h7n3s',
      namespace: 'payments',
      node: 'aks-pool-edge-01',
      phase: scenario === 'api_outage' ? 'Pending' : 'Running',
      ready: scenario === 'api_outage' ? '0/1' : '1/1',
      restarts: scenario === 'api_outage' ? 8 : 0,
      cpuMillicores: scenario === 'api_outage' ? 45 : 260,
      memoryMiB: 384,
      age: '8d',
      image: 'registry.internal/payment-adapter:1.9.3',
    },
    {
      name: 'batch-reconciler-59d1a-r2v8c',
      namespace: 'production',
      node: 'aks-pool-core-01',
      phase: 'Running',
      ready: '1/1',
      restarts: scenario === 'cpu_spike' ? 3 : 0,
      cpuMillicores: scenario === 'cpu_spike' ? 3920 : 480,
      memoryMiB: 1420,
      age: '2d',
      image: 'registry.internal/batch-reconciler:3.2.5',
    },
    {
      name: 'auth-service-92b7f-k1m6y',
      namespace: 'production',
      node: 'aks-pool-data-01',
      phase: 'Running',
      ready: '1/1',
      restarts: 0,
      cpuMillicores: 215,
      memoryMiB: 410,
      age: '19d',
      image: 'registry.internal/auth-service:5.1.0',
    },
    {
      name: 'orders-worker-7c34e-w5b9d',
      namespace: 'production',
      node: 'aks-pool-data-01',
      phase: 'Running',
      ready: '1/1',
      restarts: 0,
      cpuMillicores: scenario === 'cpu_spike' ? 1480 : 340,
      memoryMiB: 620,
      age: '7d',
      image: 'registry.internal/orders-worker:2.6.2',
    },
    {
      name: 'prometheus-server-0',
      namespace: 'observability',
      node: 'aks-pool-data-01',
      phase: 'Running',
      ready: '2/2',
      restarts: 0,
      cpuMillicores: 680,
      memoryMiB: 4210,
      age: '31d',
      image: 'prom/prometheus:v2.54.1',
    },
    {
      name: 'grafana-7b9d4c-j6f2x',
      namespace: 'observability',
      node: 'aks-pool-data-01',
      phase: 'Running',
      ready: '1/1',
      restarts: 0,
      cpuMillicores: 190,
      memoryMiB: 540,
      age: '31d',
      image: 'grafana/grafana:11.2.0',
    },
    {
      name: 'alertmanager-main-0',
      namespace: 'observability',
      node: 'aks-pool-core-02',
      phase: 'Running',
      ready: '1/1',
      restarts: 0,
      cpuMillicores: 85,
      memoryMiB: 210,
      age: '31d',
      image: 'prom/alertmanager:v0.27.0',
    },
    {
      name: 'notification-relay-3f81c-q9z4n',
      namespace: 'platform',
      node: 'aks-pool-edge-01',
      phase: 'Running',
      ready: '1/1',
      restarts: 0,
      cpuMillicores: 130,
      memoryMiB: 280,
      age: '15d',
      image: 'registry.internal/notification-relay:1.4.2',
    },
  ];

  const services: ServiceHealth[] = [
    {
      id: 'svc-gateway',
      name: 'api-gateway',
      tier: 'Edge',
      availabilityPercent: scenario === 'api_outage' ? 91.42 : scenario === 'cpu_spike' ? 99.18 : 99.98,
      rps: scenario === 'api_outage' ? 1120 : 1840,
      errorRatePercent: scenario === 'api_outage' ? 11.6 : scenario === 'cpu_spike' ? 1.2 : 0.09,
      p95LatencyMs: scenario === 'api_outage' ? 1140 : scenario === 'cpu_spike' ? 320 : 94,
      p99LatencyMs: scenario === 'api_outage' ? 2380 : scenario === 'cpu_spike' ? 610 : 168,
      owner: 'Platform Edge',
      status: scenario === 'api_outage' ? 'critical' : scenario === 'cpu_spike' ? 'degraded' : 'healthy',
    },
    {
      id: 'svc-checkout',
      name: 'checkout-service',
      tier: 'Core',
      availabilityPercent: scenario === 'memory_leak' ? 96.35 : scenario === 'api_outage' ? 94.1 : 99.95,
      rps: 640,
      errorRatePercent: scenario === 'memory_leak' ? 3.8 : scenario === 'api_outage' ? 8.9 : 0.14,
      p95LatencyMs: scenario === 'memory_leak' ? 490 : scenario === 'api_outage' ? 980 : 128,
      p99LatencyMs: scenario === 'memory_leak' ? 1120 : scenario === 'api_outage' ? 1980 : 210,
      owner: 'Payments SRE',
      status:
        scenario === 'memory_leak' || scenario === 'api_outage' ? 'critical' : 'healthy',
    },
    {
      id: 'svc-payment',
      name: 'payment-adapter',
      tier: 'Core',
      availabilityPercent: scenario === 'api_outage' ? 87.2 : 99.92,
      rps: scenario === 'api_outage' ? 280 : 410,
      errorRatePercent: scenario === 'api_outage' ? 16.4 : 0.21,
      p95LatencyMs: scenario === 'api_outage' ? 1820 : 165,
      p99LatencyMs: scenario === 'api_outage' ? 3420 : 290,
      owner: 'Payments SRE',
      status: scenario === 'api_outage' ? 'critical' : 'healthy',
    },
    {
      id: 'svc-batch',
      name: 'batch-reconciler',
      tier: 'Async',
      availabilityPercent: scenario === 'cpu_spike' ? 98.4 : 99.99,
      rps: 95,
      errorRatePercent: scenario === 'cpu_spike' ? 2.1 : 0.04,
      p95LatencyMs: scenario === 'cpu_spike' ? 840 : 210,
      p99LatencyMs: scenario === 'cpu_spike' ? 1490 : 380,
      owner: 'Data Ops',
      status: scenario === 'cpu_spike' ? 'degraded' : 'healthy',
    },
    {
      id: 'svc-auth',
      name: 'auth-service',
      tier: 'Security',
      availabilityPercent: 99.99,
      rps: 980,
      errorRatePercent: 0.03,
      p95LatencyMs: 42,
      p99LatencyMs: 78,
      owner: 'Identity Team',
      status: 'healthy',
    },
    {
      id: 'svc-orders',
      name: 'orders-worker',
      tier: 'Async',
      availabilityPercent: 99.96,
      rps: 315,
      errorRatePercent: 0.11,
      p95LatencyMs: 118,
      p99LatencyMs: 196,
      owner: 'Fulfillment',
      status: 'healthy',
    },
  ];

  const latestOverview = overviewSeries[overviewSeries.length - 1];
  const avgDiskPercent = round(hosts.reduce((a, h) => a + h.diskPercent, 0) / hosts.length);
  const totalNetworkGbps = round(
    (latestOverview.networkInMbps + latestOverview.networkOutMbps) / 1000,
    2
  );

  // Dynamic simulated alerts
  const alerts: ActiveAlert[] = [];
  if (scenario === 'cpu_spike') {
    alerts.push(
      {
        id: 'al-cpu-01',
        name: 'HostHighCpuSaturation',
        severity: 'critical',
        source: 'Prometheus / node_exporter',
        target: 'prod-api-01.ap-se1',
        value: `${hosts[0].cpuPercent.toFixed(1)}%`,
        threshold: '> 85%',
        startedAt: '14:12 UTC',
        duration: '18m',
        summary: 'Sustained CPU saturation above 85% impacting API gateway thread pool.',
        promql: '100 * (1 - avg by (instance) (rate(node_cpu_seconds_total{mode="idle"}[5m]))) > 85',
      },
      {
        id: 'al-cpu-02',
        name: 'KubeContainerCPUThrottling',
        severity: 'warning',
        source: 'Prometheus / cAdvisor',
        target: 'production/batch-reconciler',
        value: '3920m',
        threshold: '> 2000m',
        startedAt: '14:16 UTC',
        duration: '14m',
        summary: 'Batch reconciler consuming near CPU limit causing CFS throttling.',
        promql: 'sum by (pod) (rate(container_cpu_cfs_throttled_seconds_total[5m])) > 0.25',
      }
    );
  } else if (scenario === 'memory_leak') {
    alerts.push(
      {
        id: 'al-mem-01',
        name: 'PodOOMKilledLoop',
        severity: 'critical',
        source: 'Prometheus / kube-state-metrics',
        target: 'payments/checkout-service-65fb8-z9j4l',
        value: '11 restarts',
        threshold: '> 3 restarts / 15m',
        startedAt: '13:54 UTC',
        duration: '36m',
        summary: 'checkout-service repeatedly terminated by OOMKiller after crossing 3.8 GiB RSS.',
        promql: 'sum by (namespace, pod, container) (increase(kube_pod_container_status_restarts_total{namespace="payments"}[15m])) > 3',
      },
      {
        id: 'al-mem-02',
        name: 'KubeNodeMemoryPressure',
        severity: 'warning',
        source: 'Prometheus / node_exporter',
        target: 'aks-pool-core-01',
        value: '94%',
        threshold: '> 85%',
        startedAt: '14:04 UTC',
        duration: '26m',
        summary: 'Node memory allocation exceeded 85% safety margin on ap-southeast-1a.',
        promql: '(1 - (node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes)) * 100 > 85',
      }
    );
  } else if (scenario === 'api_outage') {
    alerts.push(
      {
        id: 'al-api-01',
        name: 'HighHttp5xxErrorRate',
        severity: 'critical',
        source: 'Prometheus / ingress-nginx',
        target: 'api-gateway / payment-adapter',
        value: `${latestOverview.errorRate.toFixed(2)}%`,
        threshold: '> 5%',
        startedAt: '14:19 UTC',
        duration: '11m',
        summary: 'HTTP 5xx rate breached critical SLO threshold across payment checkout routes.',
        promql: 'sum(rate(http_requests_total{status=~"5.."}[5m])) / sum(rate(http_requests_total[5m])) * 100 > 5',
      },
      {
        id: 'al-api-02',
        name: 'PaymentGatewayLatencyP99',
        severity: 'critical',
        source: 'Prometheus / app-metrics',
        target: 'payments/payment-adapter',
        value: '3420ms',
        threshold: '> 1000ms',
        startedAt: '14:20 UTC',
        duration: '10m',
        summary: 'Upstream payment processor timeout cascade pushing p99 latency above 3.4s.',
        promql: 'histogram_quantile(0.99, sum(rate(http_request_duration_seconds_bucket{service="payment-adapter"}[5m])) by (le)) > 1',
      },
      {
        id: 'al-api-03',
        name: 'KubeNodeNotReady',
        severity: 'warning',
        source: 'Prometheus / kube-state-metrics',
        target: 'aks-pool-edge-01',
        value: 'NotReady',
        threshold: 'Ready == 1',
        startedAt: '14:22 UTC',
        duration: '8m',
        summary: 'Edge worker node stopped reporting heartbeats to control plane.',
        promql: 'kube_node_status_condition{condition="Ready",status="true"} == 0',
      }
    );
  } else {
    alerts.push({
      id: 'al-info-01',
      name: 'DatabaseDiskGrowthForecast',
      severity: 'info',
      source: 'Prometheus / node_exporter',
      target: 'db-primary-01.ap-se1',
      value: '71%',
      threshold: 'Predict < 14d full',
      startedAt: '13:45 UTC',
      duration: '45m',
      summary: 'PostgreSQL primary volume steady at 71%; routine archival scheduled for weekend.',
      promql: 'predict_linear(node_filesystem_avail_bytes{mountpoint="/var/lib/postgresql"}[6h], 14*86400) < 0',
    });
  }

  const incidents: Incident[] = [
    {
      id: 'INC-2409',
      title:
        scenario === 'cpu_spike'
          ? 'API Gateway CPU Saturation via Batch Reconciler'
          : scenario === 'memory_leak'
          ? 'Checkout Service OOM Crash Loop in ap-southeast-1'
          : scenario === 'api_outage'
          ? 'Payment Adapter Timeout Cascade & 5xx Outage'
          : 'Routine PostgreSQL Storage Growth Advisory',
      severity: scenario === 'normal' ? 'info' : 'critical',
      status: scenario === 'normal' ? 'resolved' : 'active',
      service:
        scenario === 'cpu_spike'
          ? 'batch-reconciler'
          : scenario === 'memory_leak'
          ? 'checkout-service'
          : scenario === 'api_outage'
          ? 'payment-adapter'
          : 'db-primary-01',
      startedAt: scenario === 'normal' ? '11:05 UTC' : '14:12 UTC',
      duration: scenario === 'normal' ? '22m (resolved)' : '18m ongoing',
      impactSummary:
        scenario === 'cpu_spike'
          ? 'Elevated p95 latency (+180ms) on ingress endpoints while batch reconciliation shares core nodes.'
          : scenario === 'memory_leak'
          ? 'Intermittent 502 responses for 3.8% of checkout sessions during pod OOM restarts.'
          : scenario === 'api_outage'
          ? '11.6% HTTP 5xx rate affecting payment confirmations; queue depth growing linearly.'
          : 'No customer-facing impact. Storage projection crosses 85% in ~19 days.',
      rootCauseHypothesis:
        scenario === 'cpu_spike'
          ? 'Simulated AI correlation links a 4.8x CPU spike in `batch-reconciler-59d1a-r2v8c` (missing CPU affinity isolation) to noisy-neighbor starvation on `aks-pool-core-01`, pushing `prod-api-01` load average above core capacity.'
          : scenario === 'memory_leak'
          ? 'Simulated AI correlation shows monotonic heap RSS growth inside `checkout-service:4.8.0` (+92 MiB/min) following the 13:45 UTC deployment. Unreleased HTTP keep-alive buffers exhaust the 4 GiB container limit and trigger OOMKills.'
          : scenario === 'api_outage'
          ? 'Simulated AI correlation isolates `payment-adapter` outbound TLS timeouts to upstream gateway latency >3s. Retries amplified inbound concurrency 6x, exhausting ingress worker connections and marking `aks-pool-edge-01` NotReady.'
          : 'Simulated AI trend analysis confirms WAL segment retention grew 4.2% week-over-week after analytics replica lag briefly increased during backup snapshot creation.',
      confidencePercent: scenario === 'normal' ? 89 : 92,
      correlatedSignals:
        scenario === 'cpu_spike'
          ? [
              { label: 'Node CPU (prod-api-01)', value: `${hosts[0].cpuPercent}%`, baseline: '42%', delta: `+${round(hosts[0].cpuPercent - 42)}%` },
              { label: 'Batch Pod CPU', value: '3920m', baseline: '480m', delta: '+716%' },
              { label: 'API p95 Latency', value: '320ms', baseline: '94ms', delta: '+240%' },
              { label: 'Error Rate', value: '1.2%', baseline: '0.09%', delta: '+1.11%' },
            ]
          : scenario === 'memory_leak'
          ? [
              { label: 'checkout-service RSS', value: '3890 MiB', baseline: '740 MiB', delta: '+425%' },
              { label: 'Pod Restarts (15m)', value: '11', baseline: '0', delta: '+11' },
              { label: 'Node Memory (core-01)', value: '94%', baseline: '68%', delta: '+26%' },
              { label: 'Checkout Error Rate', value: '3.8%', baseline: '0.14%', delta: '+3.66%' },
            ]
          : scenario === 'api_outage'
          ? [
              { label: 'HTTP 5xx Rate', value: '11.6%', baseline: '0.09%', delta: '+11.51%' },
              { label: 'Payment p99 Latency', value: '3420ms', baseline: '290ms', delta: '+1079%' },
              { label: 'Node Ready Count', value: '3 / 4', baseline: '4 / 4', delta: '-1' },
              { label: 'Throughput', value: '1120 rps', baseline: '1840 rps', delta: '-39%' },
            ]
          : [
              { label: 'Disk Utilization', value: '71%', baseline: '67%', delta: '+4%' },
              { label: 'WAL Retention', value: '38 GiB', baseline: '32 GiB', delta: '+18%' },
              { label: 'Replica Lag', value: '42ms', baseline: '35ms', delta: '+7ms' },
              { label: 'Query p95', value: '19ms', baseline: '18ms', delta: '+1ms' },
            ],
      recommendedActions:
        scenario === 'cpu_spike'
          ? [
              'Cordon `batch-reconciler` onto a dedicated worker node pool with taints and tolerations.',
              'Apply explicit CPU `resources.limits` (1500m) to prevent CFS starvation of ingress pods.',
              'Scale `api-gateway` HorizontalPodAutoscaler minimum replicas from 2 to 4.',
              'Verify latency recovery using the p95 PromQL check below.',
            ]
          : scenario === 'memory_leak'
          ? [
              'Roll back `checkout-service` deployment from `4.8.0` to previous stable tag `4.7.9`.',
              'Capture a pprof/heap dump from `checkout-service-65fb8-p4t2w` prior to termination.',
              'Audit HTTP client connection pool max-idle settings added in release `4.8.0`.',
              'Add a Prometheus memory growth alert using `predict_linear` over 2h windows.',
            ]
          : scenario === 'api_outage'
          ? [
              'Enable circuit breaker on `payment-adapter` to fail fast after 800ms upstream timeout.',
              'Shift traffic away from `aks-pool-edge-01` until kubelet health stabilizes.',
              'Cap retry attempts to 1 with jittered exponential backoff to stop amplification.',
              'Notify external payment provider liaison and post status page advisory.',
            ]
          : [
              'Verify scheduled pgBackRest retention cleanup ran on `db-primary-01`.',
              'Schedule archival job for historical audit partition older than 180 days.',
              'Review filesystem expansion threshold alert rule in Alert Intelligence.',
            ],
      promqlChecks:
        scenario === 'cpu_spike'
          ? [
              'topk(5, sum by (pod, namespace) (rate(container_cpu_usage_seconds_total[5m])))',
              '100 * (1 - avg by (instance) (rate(node_cpu_seconds_total{mode="idle"}[5m])))',
            ]
          : scenario === 'memory_leak'
          ? [
              'sum by (pod) (container_memory_working_set_bytes{namespace="payments",container!=""}) / 1024 / 1024',
              'sum by (namespace, pod, container) (increase(kube_pod_container_status_restarts_total{namespace="payments"}[30m])) > 3',
              'max by (namespace, pod, container) (kube_pod_container_status_waiting_reason{namespace="payments",reason="CrashLoopBackOff"}) == 1',
            ]
          : scenario === 'api_outage'
          ? [
              'sum(rate(http_requests_total{status=~"5.."}[5m])) by (service) / sum(rate(http_requests_total[5m])) by (service) * 100',
              'histogram_quantile(0.99, sum(rate(http_request_duration_seconds_bucket[5m])) by (le, service))',
            ]
          : [
              '100 * (1 - node_filesystem_avail_bytes{mountpoint="/var/lib/postgresql"} / node_filesystem_size_bytes{mountpoint="/var/lib/postgresql"})',
            ],
      timeline: [
        {
          time: '14:12',
          actor: 'Prometheus Alertmanager',
          detail: `Threshold alert triggered for ${scenario === 'normal' ? 'disk projection' : SCENARIO_META[scenario].label}.`,
          kind: 'detection',
        },
        {
          time: '14:14',
          actor: 'Telemetry Correlator',
          detail: 'Grouped related pod restart, latency, and node pressure metrics into single incident.',
          kind: 'metric',
        },
        {
          time: '14:15',
          actor: 'ObservaAI Simulator',
          detail: 'Generated simulated root cause hypothesis with remediation checklist.',
          kind: 'analysis',
        },
        {
          time: '14:18',
          actor: 'On-Call SRE',
          detail: 'Acknowledged incident and reviewing PromQL verification queries.',
          kind: 'action',
        },
      ],
    },
    {
      id: 'INC-2404',
      title: 'Redis Cluster Eviction Spike in eu-west-1',
      severity: 'warning',
      status: 'resolved',
      service: 'redis-cache-01',
      startedAt: '09:20 UTC',
      duration: '14m (resolved)',
      impactSummary: 'Cache hit ratio dropped from 96.4% to 84.1%, temporarily raising DB read load.',
      rootCauseHypothesis: 'Large session payload TTL misconfiguration caused premature LRU evictions until TTL normalization patch was applied.',
      confidencePercent: 86,
      correlatedSignals: [
        { label: 'Cache Hit Ratio', value: '84.1%', baseline: '96.4%', delta: '-12.3%' },
        { label: 'Evicted Keys / s', value: '412', baseline: '3', delta: '+409' },
      ],
      recommendedActions: [
        'Keep keyspace memory fragmentation alert active above 1.5 ratio.',
        'Enforce max TTL linting rule in CI config pipeline.',
      ],
      promqlChecks: ['rate(redis_evicted_keys_total[5m])'],
      timeline: [
        {
          time: '09:20',
          actor: 'Prometheus Alertmanager',
          detail: 'RedisEvictionsHigh warning fired on eu-west-1.',
          kind: 'detection',
        },
        {
          time: '09:34',
          actor: 'On-Call SRE',
          detail: 'Applied TTL fix; eviction rate returned to baseline.',
          kind: 'action',
        },
      ],
    },
  ];

  const runningPods = pods.filter((p) => p.phase === 'Running').length;
  const unhealthyPods = pods.filter((p) => p.phase !== 'Running').length;
  const avgAvailability = round(
    services.reduce((sum, s) => sum + s.availabilityPercent, 0) / services.length,
    2
  );

  return {
    scenario,
    timeRange,
    tick,
    generatedAt: '14:30:00 UTC',
    summary: {
      clusterAvailability: avgAvailability,
      avgCpuPercent: latestOverview.cpu,
      avgMemoryPercent: latestOverview.memory,
      avgDiskPercent,
      totalNetworkGbps,
      totalRps: latestOverview.requestRate,
      errorRatePercent: latestOverview.errorRate,
      p95LatencyMs: latestOverview.latencyP95Ms,
      p99LatencyMs: latestOverview.latencyP99Ms,
      activeAlertsCount: alerts.length,
      criticalAlertsCount: alerts.filter((a) => a.severity === 'critical').length,
      runningPods,
      totalPods: pods.length,
      unhealthyPods,
    },
    overviewSeries,
    hosts,
    nodes,
    pods,
    services,
    alerts,
    incidents,
  };
}
