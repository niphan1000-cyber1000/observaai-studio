import type {
  PromQLDiagnostic,
  PromQLGenerationResult,
  PromQLValidation,
} from '../types/observability';

const KNOWN_FUNCTIONS = new Set([
  'rate',
  'irate',
  'increase',
  'sum',
  'avg',
  'min',
  'max',
  'count',
  'topk',
  'bottomk',
  'histogram_quantile',
  'predict_linear',
  'clamp_min',
  'clamp_max',
  'abs',
  'round',
  'changes',
  'delta',
  'sort_desc',
]);

export function validatePromQL(query: string): PromQLValidation {
  const trimmed = query.trim();
  const diagnostics: PromQLDiagnostic[] = [];

  if (!trimmed) {
    return {
      valid: false,
      diagnostics: [{ level: 'error', message: 'Query cannot be empty.' }],
      metricsDetected: [],
      functionsUsed: [],
    };
  }

  // Check balanced parentheses, braces, brackets
  const pairs: Record<string, string> = { '(': ')', '{': '}', '[': ']' };
  const closers = new Set([')', '}', ']']);
  const stack: string[] = [];
  let inSingle = false;
  let inDouble = false;

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    const prev = i > 0 ? trimmed[i - 1] : '';

    if (ch === '"' && !inSingle && prev !== '\\') {
      inDouble = !inDouble;
      continue;
    }
    if (ch === "'" && !inDouble && prev !== '\\') {
      inSingle = !inSingle;
      continue;
    }
    if (inSingle || inDouble) continue;

    if (ch in pairs) {
      stack.push(pairs[ch]);
    } else if (closers.has(ch)) {
      const expected = stack.pop();
      if (expected !== ch) {
        diagnostics.push({
          level: 'error',
          message: `Unmatched closing delimiter "${ch}" at position ${i + 1}.`,
        });
        break;
      }
    }
  }

  if (inDouble || inSingle) {
    diagnostics.push({
      level: 'error',
      message: 'Unterminated string literal detected.',
    });
  }

  if (stack.length > 0) {
    diagnostics.push({
      level: 'error',
      message: `Unclosed delimiter: expected "${stack[stack.length - 1]}".`,
    });
  }

  // Check invalid range vectors inside []
  const bracketMatches = trimmed.match(/\[[^\]]*\]/g) || [];
  for (const m of bracketMatches) {
    const inner = m.slice(1, -1).trim();
    if (!/^\d+(ms|s|m|h|d|w|y)(:\d+(ms|s|m|h|d|w|y)?)?$/.test(inner)) {
      diagnostics.push({
        level: 'error',
        message: `Invalid range duration "${m}". Expected e.g. [5m], [1h], or [30s].`,
      });
    }
  }

  // Detect functions and aggregation operators (including `avg by (instance) (...)`)
  const functionsUsed: string[] = [];
  const fnRegex = /\b([a-zA-Z_][a-zA-Z0-9_]*)\s*(?:(?:by|without)\s*\([^)]*\)\s*)?\(/g;
  let match: RegExpExecArray | null;
  while ((match = fnRegex.exec(trimmed)) !== null) {
    const name = match[1];
    if (KNOWN_FUNCTIONS.has(name) && !functionsUsed.includes(name)) {
      functionsUsed.push(name);
    }
  }

  const metricRegex = /\b((?:node|kube|container|http|process|up|redis|pg)[a-zA-Z0-9_]*)\b/g;
  const metricsDetected: string[] = [];
  while ((match = metricRegex.exec(trimmed)) !== null) {
    if (!metricsDetected.includes(match[1])) {
      metricsDetected.push(match[1]);
    }
  }

  // Best-practice hints
  if (/_total\b/.test(trimmed) && !/\b(rate|irate|increase)\s*\(/.test(trimmed)) {
    diagnostics.push({
      level: 'warning',
      message: 'Counter metrics ending in "_total" usually require rate(), irate(), or increase().',
    });
  }

  if (/\bhistogram_quantile\s*\(/.test(trimmed) && !/\bby\s*\([^)]*\ble\b/.test(trimmed)) {
    diagnostics.push({
      level: 'warning',
      message: 'histogram_quantile() typically requires grouping by (le).',
    });
  }

  const hasError = diagnostics.some((d) => d.level === 'error');
  if (!hasError && diagnostics.length === 0) {
    diagnostics.push({
      level: 'info',
      message: 'Syntax looks balanced and ready to test against a Prometheus server.',
    });
  }

  return {
    valid: !hasError,
    diagnostics,
    metricsDetected,
    functionsUsed,
  };
}

function extractThreshold(prompt: string, fallback: number): number {
  // Strip HTTP class tokens, percentile tags, and duration windows so they aren't parsed as thresholds
  const cleaned = prompt
    .replace(/\b[1-5]xx\b/gi, '')
    .replace(/\bp(?:50|90|95|99)\b/gi, '')
    .replace(/\b\d+\s*(?:ms|s|sec|m|min|mins|minute|minutes|h|hr|hrs|hour|hours)\b/gi, (m) =>
      /ms|s|sec/i.test(m) && /(latency|ช้า|response|time|above|over|>)/i.test(prompt) ? m : ''
    );

  const unitMatch = cleaned.match(/(\d+(?:\.\d+)?)\s*(%|(?:ms|gb|gib|mb|mib)\b)/i);
  if (unitMatch) {
    const n = Number(unitMatch[1]);
    if (Number.isFinite(n) && n > 0) return n;
  }

  const cmpMatch = cleaned.match(/(?:>|>=|เกิน|มากกว่า|above|over|exceed\w*|more than)\s*(\d+(?:\.\d+)?)/i);
  if (cmpMatch) {
    const n = Number(cmpMatch[1]);
    if (Number.isFinite(n) && n > 0) return n;
  }

  const genericMatch = cleaned.match(/\b(\d+(?:\.\d+)?)\b/);
  if (genericMatch) {
    const n = Number(genericMatch[1]);
    if (Number.isFinite(n) && n > 0) return n;
  }

  return fallback;
}

function extractWindow(prompt: string, fallback = '5m'): string {
  const match = prompt.match(/\b(\d+)\s*(m|min|mins|minute|minutes|h|hr|hrs|hour|hours|s|sec)\b/i);
  if (match) {
    const val = match[1];
    const unitRaw = match[2].toLowerCase();
    if (unitRaw.startsWith('h')) return `${val}h`;
    if (unitRaw.startsWith('s')) return `${val}s`;
    return `${val}m`;
  }
  return fallback;
}

export function generatePromQLFromPrompt(prompt: string, idSeed = 'q'): PromQLGenerationResult {
  const trimmed = prompt.trim();
  const lower = trimmed.toLowerCase();
  const windowStr = extractWindow(trimmed, '5m');

  let title = 'Node CPU Utilization';
  let category = 'Infrastructure';
  let query = '';
  let explanation = '';
  let recommendedUnit = 'percent';
  let alertSuggestion = '';

  const isCpu = /(cpu|ซีพียู|processor|compute)/i.test(lower);
  const isMemory = /(mem|memory|ram|หน่วยความจำ|แรม|oom)/i.test(lower);
  const isDisk = /(disk|storage|filesystem|ดิสก์|พื้นที่)/i.test(lower);
  const isPodRestart = /(restart|crash|pod.*restart|รีสตาร์ท|crashloop)/i.test(lower);
  const isPodStatus = /(pod.*status|pending|not ready|สถานะ pod|pod ล่ม)/i.test(lower);
  const isErrorRate = /(error|5xx|err|ล้มเหลว|ข้อผิดพลาด)/i.test(lower);
  const isLatency = /(latency|p95|p99|slow|ช้า|response time)/i.test(lower);
  const isNetwork = /(network|traffic|bandwidth|เน็ตเวิร์ก|ทราฟฟิก)/i.test(lower);
  const isAvailability = /(uptime|availability|down|server.*up|ล่ม|พร้อมใช้งาน)/i.test(lower);

  if (isPodRestart) {
    const threshold = extractThreshold(trimmed, 3);
    title = 'Kubernetes Pod Restart Spike';
    category = 'Kubernetes';
    query = `sum by (namespace, pod) (\n  increase(kube_pod_container_status_restarts_total[${windowStr === '5m' ? '15m' : windowStr}])\n) > ${threshold}`;
    explanation = `Counts container restart increments per pod over ${windowStr === '5m' ? '15m' : windowStr} using increase() and filters pods exceeding ${threshold} restarts.`;
    recommendedUnit = 'short';
    alertSuggestion = `for: 5m, severity: critical when restarts > ${threshold}`;
  } else if (isPodStatus) {
    title = 'Non-Running Kubernetes Pods';
    category = 'Kubernetes';
    query = `sum by (namespace, phase) (\n  kube_pod_status_phase{phase=~"Pending|Unknown|Failed"}\n) > 0`;
    explanation = 'Returns the count of pods currently stuck in Pending, Unknown, or Failed phases grouped by namespace.';
    recommendedUnit = 'short';
    alertSuggestion = 'for: 10m, severity: warning';
  } else if (isErrorRate) {
    const threshold = extractThreshold(trimmed, 5);
    title = 'HTTP 5xx Error Rate (%)';
    category = 'Service Golden Signals';
    query = `100 * (\n  sum by (service) (rate(http_requests_total{status=~"5.."}[${windowStr}]))\n  /\n  sum by (service) (rate(http_requests_total[${windowStr}]))\n) > ${threshold}`;
    explanation = `Divides the per-second rate of 5xx responses by total HTTP request rate over ${windowStr}, converts to a percentage, and flags services above ${threshold}%.`;
    recommendedUnit = 'percent';
    alertSuggestion = `for: 5m, severity: critical when error rate > ${threshold}%`;
  } else if (isLatency) {
    const quantile = /p99/i.test(lower) ? '0.99' : /p50/i.test(lower) ? '0.50' : '0.95';
    const thresholdMs = extractThreshold(trimmed, 500);
    const thresholdSec = thresholdMs > 20 ? (thresholdMs / 1000).toFixed(2) : thresholdMs.toString();
    title = `API ${quantile === '0.99' ? 'p99' : quantile === '0.50' ? 'p50' : 'p95'} Request Latency`;
    category = 'Service Golden Signals';
    query = `histogram_quantile(\n  ${quantile},\n  sum by (le, service) (rate(http_request_duration_seconds_bucket[${windowStr}]))\n) > ${thresholdSec}`;
    explanation = `Computes the ${quantile === '0.99' ? '99th' : quantile === '0.50' ? '50th' : '95th'} percentile latency from histogram buckets over ${windowStr} and alerts when exceeding ${thresholdSec}s.`;
    recommendedUnit = 's';
    alertSuggestion = `for: 5m, severity: warning above ${thresholdSec}s`;
  } else if (isMemory) {
    const threshold = extractThreshold(trimmed, 85);
    title = `Server Memory Utilization > ${threshold}%`;
    category = 'Infrastructure';
    query = `100 * (\n  1 - (node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes)\n) > ${threshold}`;
    explanation = `Calculates true used memory percentage per host by subtracting MemAvailable from MemTotal, returning instances above ${threshold}%.`;
    recommendedUnit = 'percent';
    alertSuggestion = `for: 10m, severity: warning (> ${threshold}%)`;
  } else if (isDisk) {
    const threshold = extractThreshold(trimmed, 80);
    title = `Filesystem Disk Usage > ${threshold}%`;
    category = 'Infrastructure';
    query = `100 * (\n  1 - (\n    node_filesystem_avail_bytes{fstype!~"tmpfs|overlay"}\n    /\n    node_filesystem_size_bytes{fstype!~"tmpfs|overlay"}\n  )\n) > ${threshold}`;
    explanation = `Measures persistent disk utilization excluding ephemeral tmpfs/overlay mounts and flags volumes above ${threshold}%.`;
    recommendedUnit = 'percent';
    alertSuggestion = `for: 15m, severity: warning (> ${threshold}%)`;
  } else if (isNetwork) {
    title = 'Network Receive Throughput (Mbps)';
    category = 'Infrastructure';
    query = `sum by (instance) (\n  rate(node_network_receive_bytes_total{device!="lo"}[${windowStr}]) * 8\n) / 1e6`;
    explanation = `Converts inbound byte counters on non-loopback interfaces over ${windowStr} into megabits per second (Mbps) per host.`;
    recommendedUnit = 'Mbps';
    alertSuggestion = 'Compare against interface capacity baseline';
  } else if (isAvailability) {
    title = 'Unreachable Scrape Targets';
    category = 'Availability';
    query = `up == 0`;
    explanation = 'Returns all Prometheus scrape targets currently failing health checks or unreachable from the scraper.';
    recommendedUnit = 'short';
    alertSuggestion = 'for: 2m, severity: critical';
  } else if (isCpu || trimmed.length > 0) {
    const threshold = extractThreshold(trimmed, 80);
    title = `Servers Using CPU > ${threshold}%`;
    category = 'Infrastructure';
    query = `100 * (\n  1 - avg by (instance) (\n    rate(node_cpu_seconds_total{mode="idle"}[${windowStr}])\n  )\n) > ${threshold}`;
    explanation = `Computes the average idle CPU ratio over ${windowStr} across all cores per instance, subtracts from 1 to get busy percentage, and filters hosts above ${threshold}%.`;
    recommendedUnit = 'percent';
    alertSuggestion = `for: 5m, severity: critical when CPU > ${threshold}%`;
  }

  return {
    id: `${idSeed}-${Math.abs(hashString(prompt + query)).toString(36)}`,
    prompt: trimmed,
    title,
    category,
    query,
    explanation,
    recommendedUnit,
    alertSuggestion,
    validation: validatePromQL(query),
    createdAt: new Date().toISOString().slice(11, 19) + ' UTC',
  };
}

function hashString(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  return hash;
}

export const SAMPLE_PROMPTS = [
  'แสดง Server ที่ใช้ CPU เกิน 80%',
  'Show services with HTTP 5xx error rate > 5% in 5m',
  'Kubernetes pods restarting more than 3 times in 15m',
  'Show hosts with memory usage above 85%',
  'API p99 latency above 500ms',
  'แสดง Disk ที่ใช้งานเกิน 80%',
];
