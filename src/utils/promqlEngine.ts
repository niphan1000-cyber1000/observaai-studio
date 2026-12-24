import type {
  PromQLAssistantResponse,
  PromQLDiagnostic,
  PromQLValidation,
  SupportedQueryCategory,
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

const DURATION_TOKEN_RE = /^\d+(ms|s|m|h|d|w|y)(?::\d+(ms|s|m|h|d|w|y)?)?$/;

export const SUPPORTED_QUERY_CATEGORIES: SupportedQueryCategory[] = [
  {
    id: 'cpu',
    label: 'CPU Utilization',
    description: 'Host CPU usage percentages and saturation thresholds.',
    example: 'แสดง Server ที่ใช้ CPU เกิน 80%',
  },
  {
    id: 'memory',
    label: 'Memory / RAM',
    description: 'Available vs total host memory pressure.',
    example: 'Show hosts with memory usage above 85%',
  },
  {
    id: 'disk',
    label: 'Disk / Storage',
    description: 'Persistent filesystem usage excluding tmpfs/overlay.',
    example: 'แสดง Disk ที่ใช้งานเกิน 80%',
  },
  {
    id: 'network',
    label: 'Network Traffic',
    description: 'Inbound receive throughput in Mbps per host.',
    example: 'Show network traffic receive rate over 5m',
  },
  {
    id: 'latency',
    label: 'API Latency',
    description: 'p50/p95/p99 histogram latency with explicit ms or s thresholds.',
    example: 'API p99 latency above 500ms',
  },
  {
    id: 'errors',
    label: 'HTTP 5xx Errors',
    description: 'Server error ratio across HTTP requests.',
    example: 'Show services with HTTP 5xx error rate > 5% in 5m',
  },
  {
    id: 'k8s-restarts',
    label: 'K8s Pod Restarts',
    description: 'Container restart increments per pod and container.',
    example: 'Kubernetes pods restarting more than 3 times in 15m',
  },
  {
    id: 'k8s-crashloop',
    label: 'K8s CrashLoopBackOff',
    description: 'Containers currently waiting in CrashLoopBackOff.',
    example: 'Show pods in CrashLoopBackOff',
  },
  {
    id: 'k8s-readiness',
    label: 'K8s Pod Readiness',
    description: 'Pods whose Ready condition is false.',
    example: 'Show unready Kubernetes pods',
  },
  {
    id: 'k8s-phase',
    label: 'K8s Pod Status / Phase',
    description: 'Pods stuck in Pending, Unknown, or Failed phases.',
    example: 'Show pending Kubernetes pods',
  },
  {
    id: 'availability',
    label: 'Target Availability',
    description: 'Down/unreachable Prometheus scrape targets.',
    example: 'Show down scrape targets',
  },
];

/**
 * Strips quoted string literals so structural regex checks never trip on literal contents.
 */
function stripStringLiterals(input: string): string {
  let out = '';
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    const prev = i > 0 ? input[i - 1] : '';
    if (ch === '"' && !inSingle && prev !== '\\') {
      inDouble = !inDouble;
      out += ' ';
      continue;
    }
    if (ch === "'" && !inDouble && prev !== '\\') {
      inSingle = !inSingle;
      out += ' ';
      continue;
    }
    out += inSingle || inDouble ? ' ' : ch;
  }
  return out;
}

/**
 * Performs basic client-side structural checks on a PromQL string.
 * This is NOT a full Prometheus parser and cannot guarantee server-side validity.
 */
export function validatePromQL(query: string): PromQLValidation {
  const trimmed = query.trim();
  const diagnostics: PromQLDiagnostic[] = [];

  if (!trimmed) {
    return {
      valid: false,
      validationScope: 'basic_client_side',
      authoritative: false,
      diagnostics: [{ level: 'error', message: 'Query cannot be empty.' }],
      metricsDetected: [],
      functionsUsed: [],
    };
  }

  // Check balanced parentheses, braces, brackets and terminated quotes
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

  const unquoted = stripStringLiterals(trimmed);
  const compact = unquoted.replace(/\s+/g, ' ').trim();

  // Check empty parentheses
  if (/\(\s*\)/.test(unquoted)) {
    diagnostics.push({
      level: 'error',
      message: 'Empty parentheses "()" are not valid in PromQL.',
    });
  }

  // Check range vector duration literals inside []
  const bracketMatches = trimmed.match(/\[[^\]]*\]/g) || [];
  for (const m of bracketMatches) {
    const inner = m.slice(1, -1).trim();
    if (!inner) {
      diagnostics.push({
        level: 'error',
        message: 'Empty range vector "[]" detected. Expected a duration such as [5m] or [1h].',
      });
    } else if (!DURATION_TOKEN_RE.test(inner)) {
      diagnostics.push({
        level: 'error',
        message: `Invalid range duration "${m}". Expected e.g. [5m], [1h], or [30s].`,
      });
    } else if (/^0+(?:ms|s|m|h|d|w|y)(?::|$)/.test(inner)) {
      diagnostics.push({
        level: 'error',
        message: `Range duration "${m}" must be greater than zero.`,
      });
    }
  }

  // Check basic label selector matcher syntax inside {}
  const selectorMatches = trimmed.match(/\{[^}]*\}/g) || [];
  for (const sel of selectorMatches) {
    const inner = sel.slice(1, -1).trim();
    if (!inner) continue;
    const parts = inner.split(/,(?=(?:[^"']*"[^"']*"|[^"']*'[^"']*')*[^"']*$)/);
    for (const part of parts) {
      const token = part.trim();
      if (!token) {
        diagnostics.push({
          level: 'error',
          message: `Empty label matcher (trailing comma) inside "${sel}".`,
        });
        continue;
      }
      if (!/^[a-zA-Z_][a-zA-Z0-9_]*\s*(?:=~|!~|=|!=)\s*(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')$/.test(token)) {
        diagnostics.push({
          level: 'error',
          message: `Malformed label matcher "${token}" inside "${sel}". Expected key="value".`,
        });
      }
    }
  }

  // Check leading or trailing binary/comparison operators
  if (/^(?:\*|\/|%|==|!=|<=|>=|<|>|\^)/.test(compact)) {
    diagnostics.push({
      level: 'error',
      message: 'Expression cannot start with a binary or comparison operator.',
    });
  }
  if (/(?:\+|-|\*|\/|%|==|!=|<=|>=|<|>|\^)$/.test(compact)) {
    diagnostics.push({
      level: 'error',
      message: 'Expression ends with an incomplete binary or comparison operator.',
    });
  }

  // Check consecutive duplicate comparison/arithmetic operators
  if (/(?:==|!=|<=|>=|<|>|\*|\/|%)\s*(?:==|!=|<=|>=|<|>|\*|\/|%)/.test(unquoted)) {
    diagnostics.push({
      level: 'error',
      message: 'Consecutive binary or comparison operators detected.',
    });
  }

  // Detect functions and aggregation operators (including `avg by (instance) (...)`)
  const functionsUsed: string[] = [];
  const fnRegex = /\b([a-zA-Z_][a-zA-Z0-9_]*)\s*(?:(?:by|without)\s*\([^)]*\)\s*)?\(/g;
  let match: RegExpExecArray | null;
  while ((match = fnRegex.exec(unquoted)) !== null) {
    const name = match[1];
    if (KNOWN_FUNCTIONS.has(name) && !functionsUsed.includes(name)) {
      functionsUsed.push(name);
    }
  }

  const metricRegex = /\b((?:node|kube|container|http|process|up|redis|pg)[a-zA-Z0-9_]*)\b/g;
  const metricsDetected: string[] = [];
  while ((match = metricRegex.exec(unquoted)) !== null) {
    if (!metricsDetected.includes(match[1])) {
      metricsDetected.push(match[1]);
    }
  }

  // Best-practice hints
  if (/_total\b/.test(unquoted) && !/\b(rate|irate|increase)\s*\(/.test(unquoted)) {
    diagnostics.push({
      level: 'warning',
      message: 'Counter metrics ending in "_total" usually require rate(), irate(), or increase().',
    });
  }

  if (/\bhistogram_quantile\s*\(/.test(unquoted) && !/\bby\s*\([^)]*\ble\b/.test(unquoted)) {
    diagnostics.push({
      level: 'warning',
      message: 'histogram_quantile() typically requires grouping by (le).',
    });
  }

  const hasError = diagnostics.some((d) => d.level === 'error');
  if (!hasError && diagnostics.length === 0) {
    diagnostics.push({
      level: 'info',
      message:
        'Basic client-side checks passed (not a full Prometheus parser). Verify against a real Prometheus server before alerting.',
    });
  }

  return {
    valid: !hasError,
    validationScope: 'basic_client_side',
    authoritative: false,
    diagnostics,
    metricsDetected,
    functionsUsed,
  };
}

function formatDecimalSeconds(seconds: number): string {
  // Round to 6 decimal places to eliminate IEEE-754 drift (e.g. 0.020000000000000004)
  const rounded = Math.round(seconds * 1_000_000) / 1_000_000;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

/**
 * Parses latency thresholds strictly by explicit unit (ms vs s) with NO heuristic unit guessing.
 * Returns both the Prometheus seconds value and a human-readable display string.
 */
export function parseLatencyThresholdSeconds(
  prompt: string,
  fallbackSeconds = 0.5
): { seconds: string; display: string } {
  const cleaned = prompt
    .replace(/\bp(?:50|90|95|99)\b/gi, '')
    .replace(/\b(?:in|over|for|last|during|within)\s+\d+\s*(?:m|min|mins|minute|minutes|h|hr|hrs|hour|hours)\b/gi, '');

  const msMatch = cleaned.match(
    /(\d+(?:\.\d+)?)\s*(?:ms|millis|milliseconds?|มิลลิวินาที)(?=$|\s|[,;.)\]%])/i
  );
  if (msMatch) {
    const msVal = Number(msMatch[1]);
    if (Number.isFinite(msVal) && msVal > 0) {
      const secStr = formatDecimalSeconds(msVal / 1000);
      return { seconds: secStr, display: `${msVal}ms (${secStr}s)` };
    }
  }

  const secMatch = cleaned.match(
    /(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds?|วินาที)(?=$|\s|[,;.)\]%])/i
  );
  if (secMatch) {
    const secVal = Number(secMatch[1]);
    if (Number.isFinite(secVal) && secVal > 0) {
      const secStr = formatDecimalSeconds(secVal);
      return { seconds: secStr, display: `${secStr}s` };
    }
  }

  const fallbackStr = formatDecimalSeconds(fallbackSeconds);
  return { seconds: fallbackStr, display: `${fallbackStr}s` };
}

function extractThreshold(prompt: string, fallback: number): number {
  const cleaned = prompt
    .replace(/\b[1-5]xx\b/gi, '')
    .replace(/\bp(?:50|90|95|99)\b/gi, '')
    .replace(/\b\d+\s*(?:ms|s|sec|secs|m|min|mins|minute|minutes|h|hr|hrs|hour|hours)\b/gi, '');

  const unitMatch = cleaned.match(/(\d+(?:\.\d+)?)\s*(%|(?:gb|gib|mb|mib)\b)/i);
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
  const explicitWindow = prompt.match(
    /(?:in|over|for|last|during|within|ย้อนหลัง|ในช่วง|ใน)\s*(\d+)\s*(m|min|mins|minute|minutes|h|hr|hrs|hour|hours|s|sec|secs)\b/i
  );
  if (explicitWindow) {
    const val = explicitWindow[1];
    const unitRaw = explicitWindow[2].toLowerCase();
    if (unitRaw.startsWith('h')) return `${val}h`;
    if (unitRaw.startsWith('s')) return `${val}s`;
    return `${val}m`;
  }

  const minuteOrHour = prompt.match(/\b(\d+)\s*(m|min|mins|minute|minutes|h|hr|hrs|hour|hours)\b/i);
  if (minuteOrHour) {
    const val = minuteOrHour[1];
    const unitRaw = minuteOrHour[2].toLowerCase();
    if (unitRaw.startsWith('h')) return `${val}h`;
    return `${val}m`;
  }

  return fallback;
}

export function generatePromQLFromPrompt(
  prompt: string,
  idSeed = 'q'
): PromQLAssistantResponse {
  const trimmed = prompt.trim();
  const lower = trimmed.toLowerCase();
  const windowStr = extractWindow(trimmed, '5m');

  const isCpu = /(cpu|ซีพียู|processor|compute load)/i.test(lower);
  const isMemory = /\b(mem|memory|ram|oom|heap)\b|(หน่วยความจำ|แรม)/i.test(lower);
  const isDisk = /\b(disk|storage|filesystem|nvme|volume)\b|(ดิสก์|พื้นที่)/i.test(lower);
  const isCrashLoop = /(crashloop|crash\s*loop|backoff)/i.test(lower);
  const isPodRestart = /(restart|รีสตาร์ท|pod.*crash)/i.test(lower);
  const isPodReadiness = /(unready|not\s+ready|readiness|pod.*ready|พร้อมรับงาน|ไม่พร้อม)/i.test(lower);
  const isPodStatus = /(pod.*status|pod.*phase|(?:pending|failed)\s+(?:kubernetes\s+|k8s\s+)?pod|สถานะ\s*pod|pod\s*ล่ม)/i.test(lower);
  const isErrorRate = /(error\s*rate|http\s*error|5xx|4xx|error|ข้อผิดพลาด|ล้มเหลว)/i.test(lower);
  const isLatency = /(latency|p50|p95|p99|response\s*time|ช้า)/i.test(lower);
  const isNetwork = /(network|traffic|bandwidth|throughput|เน็ตเวิร์ก|ทราฟฟิก)/i.test(lower);
  const isAvailability = /(uptime|availability|scrape\s*target|\bdown\b|target.*up|พร้อมใช้งาน|เซิร์ฟเวอร์ล่ม)/i.test(lower);

  let title = '';
  let category = '';
  let query = '';
  let explanation = '';
  let recommendedUnit = 'percent';
  let alertSuggestion = '';

  if (isCrashLoop) {
    title = 'Kubernetes CrashLoopBackOff Containers';
    category = 'Kubernetes';
    query = `max by (namespace, pod, container) (\n  kube_pod_container_status_waiting_reason{reason="CrashLoopBackOff"}\n) == 1`;
    explanation =
      'Queries kube-state-metrics for containers actively waiting with reason CrashLoopBackOff, grouped by namespace, pod, and container.';
    recommendedUnit = 'short';
    alertSuggestion = 'for: 5m, severity: critical when value == 1';
  } else if (isPodRestart) {
    const threshold = extractThreshold(trimmed, 3);
    const restartWindow = extractWindow(trimmed, '15m');
    title = 'Kubernetes Pod Restart Spike';
    category = 'Kubernetes';
    query = `sum by (namespace, pod, container) (\n  increase(kube_pod_container_status_restarts_total[${restartWindow}])\n) > ${threshold}`;
    explanation = `Counts container restart increments per namespace, pod, and container over ${restartWindow} using increase() and flags entries exceeding ${threshold} restarts.`;
    recommendedUnit = 'short';
    alertSuggestion = `for: 5m, severity: critical when restarts > ${threshold}`;
  } else if (isPodReadiness) {
    title = 'Unready Kubernetes Pods';
    category = 'Kubernetes';
    query = `max by (namespace, pod) (\n  kube_pod_status_ready{condition="true"}\n) == 0`;
    explanation =
      'Identifies Kubernetes pods whose Ready condition ("true") evaluates to 0, meaning they are failing readiness checks and excluded from Service endpoints.';
    recommendedUnit = 'short';
    alertSuggestion = 'for: 5m, severity: warning when value == 0';
  } else if (isPodStatus) {
    title = 'Non-Running Kubernetes Pods';
    category = 'Kubernetes';
    query = `sum by (namespace, phase) (\n  kube_pod_status_phase{phase=~"Pending|Unknown|Failed"} == 1\n) > 0`;
    explanation =
      'Counts active pods whose current lifecycle phase equals Pending, Unknown, or Failed (filtering == 1 avoids counting zero-valued series from healthy pods).';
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
    const threshold = parseLatencyThresholdSeconds(trimmed, 0.5);
    title = `API ${quantile === '0.99' ? 'p99' : quantile === '0.50' ? 'p50' : 'p95'} Request Latency`;
    category = 'Service Golden Signals';
    query = `histogram_quantile(\n  ${quantile},\n  sum by (le, service) (rate(http_request_duration_seconds_bucket[${windowStr}]))\n) > ${threshold.seconds}`;
    explanation = `Computes the ${quantile === '0.99' ? '99th' : quantile === '0.50' ? '50th' : '95th'} percentile latency in seconds from histogram buckets over ${windowStr} and alerts above ${threshold.display}.`;
    recommendedUnit = 's';
    alertSuggestion = `for: 5m, severity: warning above ${threshold.display}`;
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
    recommendedUnit = 'Mbits';
    alertSuggestion = 'Compare against interface capacity baseline';
  } else if (isAvailability) {
    title = 'Unreachable Scrape Targets';
    category = 'Availability';
    query = `up == 0`;
    explanation =
      'Returns all Prometheus scrape targets currently failing health checks or unreachable from the scraper.';
    recommendedUnit = 'short';
    alertSuggestion = 'for: 2m, severity: critical';
  } else if (isCpu) {
    const threshold = extractThreshold(trimmed, 80);
    title = `Servers Using CPU > ${threshold}%`;
    category = 'Infrastructure';
    query = `100 * (\n  1 - avg by (instance) (\n    rate(node_cpu_seconds_total{mode="idle"}[${windowStr}])\n  )\n) > ${threshold}`;
    explanation = `Computes the average idle CPU ratio over ${windowStr} across all cores per instance, subtracts from 1 to get busy percentage, and filters hosts above ${threshold}%.`;
    recommendedUnit = 'percent';
    alertSuggestion = `for: 5m, severity: critical when CPU > ${threshold}%`;
  } else {
    return {
      supported: false,
      prompt: trimmed,
      reason:
        'This client-side demo generator only recognizes supported infrastructure, Kubernetes, and HTTP Golden Signal queries. No fallback CPU query was generated.',
      supportedCategories: SUPPORTED_QUERY_CATEGORIES,
      suggestedPrompts: SAMPLE_PROMPTS,
    };
  }

  return {
    supported: true,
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
  'Show pods in CrashLoopBackOff',
  'Show unready Kubernetes pods',
  'API p99 latency above 500ms',
  'Show hosts with memory usage above 85%',
  'แสดง Disk ที่ใช้งานเกิน 80%',
];
