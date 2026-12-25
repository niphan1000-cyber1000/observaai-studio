import type {
  PromQLAssistantResponse,
  PromQLDiagnostic,
  PromQLIntent,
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
    description: 'Host CPU usage visualization or saturation alert thresholds.',
    example: 'Show CPU usage over 5m',
  },
  {
    id: 'memory',
    label: 'Memory / RAM',
    description: 'Available vs total host memory utilization or pressure alerts.',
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
    description: 'p50/p95/p99 histogram latency visualization or explicit ms/s thresholds.',
    example: 'API p99 latency above 500ms',
  },
  {
    id: 'http-5xx',
    label: 'HTTP 5xx Errors',
    description: 'Explicit HTTP server error (5xx / 500 / 502 / 503 / 504) ratio.',
    example: 'Show services with HTTP 5xx error rate > 5% in 5m',
  },
  {
    id: 'http-4xx',
    label: 'HTTP 4xx Errors',
    description: 'Explicit HTTP client error (4xx / 404 / 429) ratio.',
    example: 'Show HTTP 4xx error rate over 10m',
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
    description: 'Pods by lifecycle phase or stuck in Pending/Unknown/Failed.',
    example: 'Show pending Kubernetes pods',
  },
  {
    id: 'availability',
    label: 'Target Availability',
    description: 'Down/unreachable Prometheus scrape targets.',
    example: 'Show down scrape targets',
  },
  {
    id: 'metric-discovery',
    label: 'Metric Discovery',
    description: 'Discover available Prometheus metric names by domain.',
    example: 'What Kubernetes pod metrics exist?',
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

  if (/\(\s*\)/.test(unquoted)) {
    diagnostics.push({
      level: 'error',
      message: 'Empty parentheses "()" are not valid in PromQL.',
    });
  }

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

  if (/(?:==|!=|<=|>=|<|>|\*|\/|%)\s*(?:==|!=|<=|>=|<|>|\*|\/|%)/.test(unquoted)) {
    diagnostics.push({
      level: 'error',
      message: 'Consecutive binary or comparison operators detected.',
    });
  }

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
        'Basic client-side checks passed (not a full Prometheus parser). Verify with promtool or a live Prometheus server before alerting.',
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
  const rounded = Math.round(seconds * 1_000_000) / 1_000_000;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

/**
 * Parses latency thresholds strictly by explicit unit (ms vs s) with NO heuristic unit guessing.
 */
export function parseLatencyThresholdSeconds(
  prompt: string,
  fallbackSeconds = 0.5
): { seconds: string; display: string } {
  const cleaned = prompt
    .replace(/\bp(?:50|90|95|99)\b/gi, '')
    .replace(
      /\b(?:in|over|for|last|during|within)\s+\d+\s*(?:m|min|mins|minute|minutes|h|hr|hrs|hour|hours)\b/gi,
      ''
    );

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

function hasExplicitThreshold(prompt: string): boolean {
  const lower = prompt.toLowerCase();
  const withoutWindows = lower
    .replace(/\b[1-5]xx\b/gi, '')
    .replace(/\bp(?:50|90|95|99)\b/gi, '')
    .replace(
      /\b(?:in|over|for|last|during|within|ย้อนหลัง|ในช่วง|ใน)\s*\d+\s*(?:m|min|mins|minute|minutes|h|hr|hrs|hour|hours|s|sec|secs|d|day|days)\b/gi,
      ''
    );

  if (
    /(?:>=|<=|>|<|!=|\balert\b|\btrigger\b|\bfire\b|\bwarn(?:ing)?\b|\bcritical\b|\bthreshold\b|\babove\b|\bover\s+\d|\bexceed\w*|\bmore\s+than\b|\bgreater\s+than\b|\bless\s+than\b|\bbelow\b|เกิน|มากกว่า|น้อยกว่า|ต่ำกว่า|แจ้งเตือน|เตือนเมื่อ)/i.test(
      withoutWindows
    )
  ) {
    return true;
  }

  // Explicit percentage, latency unit, or restart count threshold
  if (/\d+(?:\.\d+)?\s*(?:%|ms|millis|milliseconds?|มิลลิวินาที|s\b|sec\b|secs\b|seconds?\b|วินาที|times\b|ครั้ง)/i.test(withoutWindows)) {
    return true;
  }

  return false;
}

function extractThreshold(prompt: string): number | null {
  const cleaned = prompt
    .replace(/\b[1-5]xx\b/gi, '')
    .replace(/\b(?:404|429|500|502|503|504)\b/g, '')
    .replace(/\bp(?:50|90|95|99)\b/gi, '')
    .replace(/\b\d+\s*(?:ms|s|sec|secs|m|min|mins|minute|minutes|h|hr|hrs|hour|hours)\b/gi, '');

  const unitMatch = cleaned.match(/(\d+(?:\.\d+)?)\s*(%|(?:gb|gib|mb|mib)\b|times\b|ครั้ง)/i);
  if (unitMatch) {
    const n = Number(unitMatch[1]);
    if (Number.isFinite(n) && n > 0) return n;
  }

  const cmpMatch = cleaned.match(
    /(?:>=|<=|>|<|เกิน|มากกว่า|น้อยกว่า|ต่ำกว่า|above|over|exceed\w*|more than|greater than|less than|below)\s*(\d+(?:\.\d+)?)/i
  );
  if (cmpMatch) {
    const n = Number(cmpMatch[1]);
    if (Number.isFinite(n) && n > 0) return n;
  }

  return null;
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

function isMetricDiscoveryPrompt(lower: string): boolean {
  return /(?:what\s+.*metrics?|which\s+.*metrics?|list\s+.*metrics?|find\s+.*metrics?|discover\s+.*metrics?|available\s+.*metrics?|metric\s+names?|metrics?\s+(?:exist|available|for)|มี\s*metric\s*อะไร|ชื่อ\s*metric|หา\s*metric|รายการ\s*metric|metric\s*สำหรับ)/i.test(
    lower
  );
}

function detectDomain(lower: string) {
  return {
    isCpu: /(cpu|ซีพียู|processor|compute\s*load)/i.test(lower),
    isMemory: /\b(mem|memory|ram|oom|heap)\b|(หน่วยความจำ|แรม)/i.test(lower),
    isDisk: /\b(disk|storage|filesystem|nvme|volume)\b|(ดิสก์|พื้นที่)/i.test(lower),
    isCrashLoop: /(crashloop|crash\s*loop|backoff)/i.test(lower),
    isPodRestart: /(restart|รีสตาร์ท|pod.*crash)/i.test(lower),
    isPodReadiness: /(unready|not\s+ready|readiness|pod.*ready|พร้อมรับงาน|ไม่พร้อม)/i.test(lower),
    isPodStatus:
      /(pod.*status|pod.*phase|(?:pending|failed)\s+(?:kubernetes\s+|k8s\s+)?pod|สถานะ\s*pod|pod\s*ล่ม)/i.test(
        lower
      ),
    isK8sGeneral: /\b(k8s|kubernetes|pod|pods|deployment|container)\b/i.test(lower),
    // Explicit HTTP 5xx/4xx matching — never classify generic "error" as HTTP 5xx
    isHttp5xx: /\b(5xx|http\s*5\d\d|500|502|503|504|server\s*error|internal\s*error)\b/i.test(lower),
    isHttp4xx: /\b(4xx|http\s*4\d\d|404|429|client\s*error|rate\s*limit)\b/i.test(lower),
    isLatency: /(latency|p50|p95|p99|response\s*time|ความหน่วง|ช้า)/i.test(lower),
    isNetwork: /(network|traffic|bandwidth|throughput|เน็ตเวิร์ก|ทราฟฟิก)/i.test(lower),
    isAvailability:
      /(uptime|availability|scrape\s*target|\bdown\b|target.*up|พร้อมใช้งาน|เซิร์ฟเวอร์ล่ม)/i.test(
        lower
      ),
    isGenericErrorOnly:
      /\b(errors?|failures?|failed|broken|issue|problem)\b|(ข้อผิดพลาด|ล้มเหลว|พัง|ปัญหา)/i.test(
        lower
      ),
    isHttpContext: /\b(http|api|request|endpoint|service|gateway)\b/i.test(lower),
  };
}

/**
 * Classifies a natural-language observability prompt into one of four explicit intents:
 * visualization, alert_threshold, metric_discovery, or unsupported.
 */
export function classifyPromQLIntent(prompt: string): PromQLIntent {
  const lower = prompt.trim().toLowerCase();
  if (!lower) return 'unsupported';

  const d = detectDomain(lower);

  if (isMetricDiscoveryPrompt(lower)) {
    const hasKnownDomain =
      d.isCpu ||
      d.isMemory ||
      d.isDisk ||
      d.isNetwork ||
      d.isLatency ||
      d.isHttp5xx ||
      d.isHttp4xx ||
      d.isK8sGeneral ||
      d.isAvailability ||
      d.isHttpContext;
    return hasKnownDomain ? 'metric_discovery' : 'unsupported';
  }

  const hasSupportedMetric =
    d.isCpu ||
    d.isMemory ||
    d.isDisk ||
    d.isCrashLoop ||
    d.isPodRestart ||
    d.isPodReadiness ||
    d.isPodStatus ||
    d.isHttp5xx ||
    d.isHttp4xx ||
    d.isLatency ||
    d.isNetwork ||
    d.isAvailability;

  if (!hasSupportedMetric) {
    return 'unsupported';
  }

  // Condition-specific alerts always represent alert_threshold intent
  if (
    d.isCrashLoop ||
    d.isPodReadiness ||
    (d.isPodStatus && /(pending|failed|unknown|ล่ม)/i.test(lower)) ||
    (d.isAvailability && /\b(down|unreachable|ล่ม)\b/i.test(lower)) ||
    hasExplicitThreshold(prompt)
  ) {
    return 'alert_threshold';
  }

  return 'visualization';
}

export function generatePromQLFromPrompt(
  prompt: string,
  idSeed = 'q'
): PromQLAssistantResponse {
  const trimmed = prompt.trim();
  const lower = trimmed.toLowerCase();
  const windowStr = extractWindow(trimmed, '5m');
  const d = detectDomain(lower);
  const intent = classifyPromQLIntent(trimmed);

  // Explicit guard for ambiguous generic error prompts ("Show errors", "เกิดข้อผิดพลาด", etc.)
  if (intent === 'unsupported') {
    const isAmbiguousError = d.isGenericErrorOnly && !d.isHttp5xx && !d.isHttp4xx;
    return {
      supported: false,
      intent: 'unsupported',
      prompt: trimmed,
      reason: isAmbiguousError
        ? 'Generic error prompts are ambiguous and are never automatically mapped to HTTP 5xx. Please specify whether you mean HTTP 5xx server errors, HTTP 4xx client errors, Kubernetes CrashLoopBackOff, pod restarts, or down scrape targets.'
        : 'This client-side demo generator only recognizes supported infrastructure, Kubernetes, HTTP 5xx/4xx, latency, and metric discovery queries. No fallback CPU query was generated.',
      supportedCategories: SUPPORTED_QUERY_CATEGORIES,
      suggestedPrompts: SAMPLE_PROMPTS,
    };
  }

  let title = '';
  let category = '';
  let query = '';
  let explanation = '';
  let recommendedUnit = 'percent';
  let alertSuggestion = '';

  if (intent === 'metric_discovery') {
    let pattern = '';
    let label = '';
    let guidance = '';

    if (d.isCpu) {
      pattern = 'node_cpu_.*|container_cpu_.*';
      label = 'CPU';
      guidance = 'Look for node_cpu_seconds_total (host) and container_cpu_usage_seconds_total (container).';
    } else if (d.isMemory) {
      pattern = 'node_memory_.*|container_memory_.*';
      label = 'Memory';
      guidance = 'Look for node_memory_MemAvailable_bytes, node_memory_MemTotal_bytes, and container_memory_working_set_bytes.';
    } else if (d.isDisk) {
      pattern = 'node_filesystem_.*|node_disk_.*';
      label = 'Disk / Storage';
      guidance = 'Look for node_filesystem_avail_bytes and node_filesystem_size_bytes (exclude tmpfs/overlay).';
    } else if (d.isNetwork) {
      pattern = 'node_network_.*|container_network_.*';
      label = 'Network';
      guidance = 'Look for node_network_receive_bytes_total and node_network_transmit_bytes_total.';
    } else if (d.isK8sGeneral || d.isPodRestart || d.isPodReadiness || d.isPodStatus || d.isCrashLoop) {
      pattern = 'kube_pod_.*|kube_node_.*';
      label = 'Kubernetes';
      guidance = 'Look for kube_pod_status_phase, kube_pod_status_ready, kube_pod_container_status_restarts_total, and kube_pod_container_status_waiting_reason.';
    } else if (d.isHttp5xx || d.isHttp4xx || d.isLatency || d.isHttpContext) {
      pattern = 'http_request.*';
      label = 'HTTP / API';
      guidance = 'Look for http_requests_total and http_request_duration_seconds_bucket.';
    } else {
      pattern = 'up|scrape_.*';
      label = 'Availability';
      guidance = 'Look for up, scrape_duration_seconds, and scrape_samples_scraped.';
    }

    title = `Discover ${label} Metrics`;
    category = 'Metric Discovery';
    query = `count by (__name__) ({__name__=~"${pattern}"})`;
    explanation = `Lists active Prometheus metric names matching ${pattern} along with series counts. ${guidance}`;
    recommendedUnit = 'short';
    alertSuggestion = 'Discovery query — do not use directly as an alert rule.';
  } else if (d.isCrashLoop) {
    title = 'Kubernetes CrashLoopBackOff Containers';
    category = 'Kubernetes';
    query = `max by (namespace, pod, container) (\n  kube_pod_container_status_waiting_reason{reason="CrashLoopBackOff"}\n) == 1`;
    explanation =
      'Queries kube-state-metrics for containers actively waiting with reason CrashLoopBackOff, grouped by namespace, pod, and container.';
    recommendedUnit = 'short';
    alertSuggestion = 'for: 5m, severity: critical when value == 1';
  } else if (d.isPodRestart) {
    const restartWindow = extractWindow(trimmed, '15m');
    const baseExpr = `sum by (namespace, pod, container) (\n  increase(kube_pod_container_status_restarts_total[${restartWindow}])\n)`;
    const threshold = intent === 'alert_threshold' ? extractThreshold(trimmed) : null;
    if (threshold !== null) {
      title = `Kubernetes Pod Restart Spike (> ${threshold})`;
      query = `${baseExpr} > ${threshold}`;
      explanation = `Counts container restart increments per namespace, pod, and container over ${restartWindow} and alerts above ${threshold} restarts.`;
      alertSuggestion = `for: 5m, severity: critical when restarts > ${threshold}`;
    } else {
      title = `Kubernetes Pod Restarts (${restartWindow})`;
      query = baseExpr;
      explanation = `Visualizes container restart increments per namespace, pod, and container over ${restartWindow} without a threshold filter.`;
      alertSuggestion = 'Optional alert: append > 3 with for: 5m.';
    }
    category = 'Kubernetes';
    recommendedUnit = 'short';
  } else if (d.isPodReadiness) {
    title = 'Unready Kubernetes Pods';
    category = 'Kubernetes';
    query = `max by (namespace, pod) (\n  kube_pod_status_ready{condition="true"}\n) == 0`;
    explanation =
      'Identifies Kubernetes pods whose Ready condition ("true") evaluates to 0, meaning they are failing readiness checks and excluded from Service endpoints.';
    recommendedUnit = 'short';
    alertSuggestion = 'for: 5m, severity: warning when value == 0';
  } else if (d.isPodStatus) {
    if (intent === 'alert_threshold') {
      title = 'Non-Running Kubernetes Pods';
      query = `sum by (namespace, phase) (\n  kube_pod_status_phase{phase=~"Pending|Unknown|Failed"} == 1\n) > 0`;
      explanation =
        'Counts active pods whose current lifecycle phase equals Pending, Unknown, or Failed (filtering == 1 avoids counting zero-valued series from healthy pods).';
      alertSuggestion = 'for: 10m, severity: warning';
    } else {
      title = 'Kubernetes Pods by Lifecycle Phase';
      query = `sum by (namespace, phase) (\n  kube_pod_status_phase == 1\n)`;
      explanation =
        'Visualizes active Kubernetes pod counts grouped by namespace and phase (Running, Pending, Failed, Unknown, Succeeded) without a threshold filter.';
      alertSuggestion = 'Optional alert: filter phase=~"Pending|Unknown|Failed" and append > 0.';
    }
    category = 'Kubernetes';
    recommendedUnit = 'short';
  } else if (d.isHttp5xx || d.isHttp4xx) {
    const statusMatcher = d.isHttp4xx && !d.isHttp5xx ? '4..' : '5..';
    const label = d.isHttp4xx && !d.isHttp5xx ? 'HTTP 4xx' : 'HTTP 5xx';
    const baseExpr = `100 * (\n  sum by (service) (rate(http_requests_total{status=~"${statusMatcher}"}[${windowStr}]))\n  /\n  sum by (service) (rate(http_requests_total[${windowStr}]))\n)`;
    const threshold = intent === 'alert_threshold' ? extractThreshold(trimmed) : null;
    category = 'Service Golden Signals';
    recommendedUnit = 'percent';
    if (threshold !== null) {
      title = `${label} Error Rate > ${threshold}%`;
      query = `${baseExpr} > ${threshold}`;
      explanation = `Divides the per-second rate of ${label} responses by total HTTP request rate over ${windowStr}, converts to a percentage, and flags services above ${threshold}%.`;
      alertSuggestion = `for: 5m, severity: ${statusMatcher === '5..' ? 'critical' : 'warning'} when error rate > ${threshold}%`;
    } else {
      title = `${label} Error Rate (%)`;
      query = baseExpr;
      explanation = `Visualizes the percentage of ${label} responses per service over ${windowStr} without a threshold filter.`;
      alertSuggestion = `Optional alert: append > 5 (5xx) or > 10 (4xx) with for: 5m.`;
    }
  } else if (d.isLatency) {
    const quantile = /p99/i.test(lower) ? '0.99' : /p50/i.test(lower) ? '0.50' : '0.95';
    const pLabel = quantile === '0.99' ? 'p99' : quantile === '0.50' ? 'p50' : 'p95';
    const baseExpr = `histogram_quantile(\n  ${quantile},\n  sum by (le, service) (rate(http_request_duration_seconds_bucket[${windowStr}]))\n)`;
    category = 'Service Golden Signals';
    recommendedUnit = 's';
    if (intent === 'alert_threshold') {
      const threshold = parseLatencyThresholdSeconds(trimmed, 0.5);
      title = `API ${pLabel} Latency > ${threshold.display}`;
      query = `${baseExpr} > ${threshold.seconds}`;
      explanation = `Computes the ${pLabel} latency in seconds from histogram buckets over ${windowStr} and alerts above ${threshold.display}.`;
      alertSuggestion = `for: 5m, severity: warning above ${threshold.display}`;
    } else {
      title = `API ${pLabel} Request Latency (s)`;
      query = baseExpr;
      explanation = `Visualizes the ${pLabel} request latency in seconds from histogram buckets over ${windowStr} without a threshold filter.`;
      alertSuggestion = 'Optional alert: append > 0.5 (500ms) or > 1 (1s) with for: 5m.';
    }
  } else if (d.isMemory) {
    const baseExpr = `100 * (\n  1 - (node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes)\n)`;
    const threshold = intent === 'alert_threshold' ? extractThreshold(trimmed) : null;
    category = 'Infrastructure';
    recommendedUnit = 'percent';
    if (threshold !== null) {
      title = `Server Memory Utilization > ${threshold}%`;
      query = `${baseExpr} > ${threshold}`;
      explanation = `Calculates true used memory percentage per host by subtracting MemAvailable from MemTotal and alerts above ${threshold}%.`;
      alertSuggestion = `for: 10m, severity: warning (> ${threshold}%)`;
    } else {
      title = 'Server Memory Utilization (%)';
      query = baseExpr;
      explanation = 'Visualizes true used memory percentage per host using MemAvailable / MemTotal without a threshold filter.';
      alertSuggestion = 'Optional alert: append > 85 with for: 10m.';
    }
  } else if (d.isDisk) {
    const baseExpr = `100 * (\n  1 - (\n    node_filesystem_avail_bytes{fstype!~"tmpfs|overlay"}\n    /\n    node_filesystem_size_bytes{fstype!~"tmpfs|overlay"}\n  )\n)`;
    const threshold = intent === 'alert_threshold' ? extractThreshold(trimmed) : null;
    category = 'Infrastructure';
    recommendedUnit = 'percent';
    if (threshold !== null) {
      title = `Filesystem Disk Usage > ${threshold}%`;
      query = `${baseExpr} > ${threshold}`;
      explanation = `Measures persistent disk utilization excluding ephemeral tmpfs/overlay mounts and alerts above ${threshold}%.`;
      alertSuggestion = `for: 15m, severity: warning (> ${threshold}%)`;
    } else {
      title = 'Filesystem Disk Usage (%)';
      query = baseExpr;
      explanation = 'Visualizes persistent disk utilization excluding ephemeral tmpfs/overlay mounts without a threshold filter.';
      alertSuggestion = 'Optional alert: append > 80 with for: 15m.';
    }
  } else if (d.isNetwork) {
    const baseExpr = `sum by (instance) (\n  rate(node_network_receive_bytes_total{device!="lo"}[${windowStr}]) * 8\n) / 1e6`;
    const threshold = intent === 'alert_threshold' ? extractThreshold(trimmed) : null;
    category = 'Infrastructure';
    recommendedUnit = 'Mbits';
    if (threshold !== null) {
      title = `Network Receive Throughput > ${threshold} Mbps`;
      query = `${baseExpr} > ${threshold}`;
      explanation = `Converts inbound byte counters on non-loopback interfaces over ${windowStr} into Mbps and alerts above ${threshold} Mbps.`;
      alertSuggestion = `for: 5m, severity: warning (> ${threshold} Mbps)`;
    } else {
      title = 'Network Receive Throughput (Mbps)';
      query = baseExpr;
      explanation = `Visualizes inbound traffic in megabits per second (Mbps) across non-loopback interfaces over ${windowStr}.`;
      alertSuggestion = 'Compare against interface capacity baseline.';
    }
  } else if (d.isAvailability) {
    category = 'Availability';
    recommendedUnit = 'short';
    if (intent === 'alert_threshold') {
      title = 'Unreachable Scrape Targets';
      query = `up == 0`;
      explanation =
        'Returns all Prometheus scrape targets currently failing health checks or unreachable from the scraper.';
      alertSuggestion = 'for: 2m, severity: critical';
    } else {
      title = 'Scrape Target Availability';
      query = `up`;
      explanation =
        'Visualizes target scrape health (1 = up, 0 = down) across all configured Prometheus jobs.';
      alertSuggestion = 'Optional alert: use up == 0 with for: 2m.';
    }
  } else {
    const baseExpr = `100 * (\n  1 - avg by (instance) (\n    rate(node_cpu_seconds_total{mode="idle"}[${windowStr}])\n  )\n)`;
    const threshold = intent === 'alert_threshold' ? extractThreshold(trimmed) : null;
    category = 'Infrastructure';
    recommendedUnit = 'percent';
    if (threshold !== null) {
      title = `Servers Using CPU > ${threshold}%`;
      query = `${baseExpr} > ${threshold}`;
      explanation = `Computes average busy CPU percentage over ${windowStr} per instance and alerts on hosts above ${threshold}%.`;
      alertSuggestion = `for: 5m, severity: critical when CPU > ${threshold}%`;
    } else {
      title = 'Host CPU Utilization (%)';
      query = baseExpr;
      explanation = `Visualizes average busy CPU percentage over ${windowStr} across all cores per instance without a threshold filter.`;
      alertSuggestion = 'Optional alert: append > 80 with for: 5m.';
    }
  }

  return {
    supported: true,
    intent,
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
  'Show CPU usage over 5m',
  'แสดง Server ที่ใช้ CPU เกิน 80%',
  'Show services with HTTP 5xx error rate > 5% in 5m',
  'Show HTTP 4xx error rate over 10m',
  'API p99 latency above 500ms',
  'Kubernetes pods restarting more than 3 times in 15m',
  'Show pods in CrashLoopBackOff',
  'What Kubernetes pod metrics exist?',
];
