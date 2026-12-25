import type {
  ComparisonOperator,
  ParsedThreshold,
  PromQLAssistantResponse,
  PromQLDiagnostic,
  PromQLIntent,
  PromQLValidation,
  SupportedQueryCategory,
  ThresholdUnit,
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

// Compound durations such as 1h30m, plus subqueries such as 30m: or 1h:5m.
const DURATION_TOKEN_RE = /^(?:\d+(?:ms|s|m|h|d|w|y))+(?::(?:\d+(?:ms|s|m|h|d|w|y))*)?$/;

// Functions and modifiers that may legitimately be followed by "()".
const EMPTY_PARENS_ALLOWED = new Set([
  'time', 'pi', 'start', 'end', 'on', 'ignoring', 'by', 'without', 'group_left', 'group_right',
  'hour', 'minute', 'month', 'year', 'day_of_month', 'day_of_week', 'day_of_year', 'days_in_month',
]);

const PROMQL_KEYWORDS = new Set([
  'and', 'or', 'unless', 'by', 'without', 'on', 'ignoring', 'group_left', 'group_right',
  'bool', 'offset', 'atan2',
]);

/** Returns range-vector functions that were called without a [range] argument. */
function findMissingRanges(unquoted: string): string[] {
  const missing: string[] = [];
  const re = /\b(rate|irate|increase|delta|changes|predict_linear)\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(unquoted)) !== null) {
    let depth = 1;
    let i = re.lastIndex;
    while (i < unquoted.length && depth > 0) {
      if (unquoted[i] === '(') depth++;
      else if (unquoted[i] === ')') depth--;
      i++;
    }
    if (depth === 0 && !unquoted.slice(re.lastIndex, i).includes('[')) missing.push(m[1]);
  }
  return missing;
}

/** Detects "foo bar" (two operands with no operator) and a trailing keyword. */
function findOperandError(unquoted: string): string | undefined {
  const reduced = unquoted
    .replace(/#.*$/gm, ' ')
    .replace(/\{[^}]*\}|\[[^\]]*\]/g, ' ')
    .replace(/\b(?:by|without|on|ignoring|group_left|group_right)\s*\([^)]*\)/gi, ' ) ');
  const tokens = reduced.match(/\d[\w.]*|[a-zA-Z_:][a-zA-Z0-9_:]*|\S/g) || [];
  const isOperand = (t: string) => /^[\w:]/.test(t) && !PROMQL_KEYWORDS.has(t.toLowerCase());
  for (let i = 1; i < tokens.length; i++) {
    if (isOperand(tokens[i - 1]) && isOperand(tokens[i])) {
      return `Missing operator between "${tokens[i - 1]}" and "${tokens[i]}".`;
    }
  }
  const last = tokens[tokens.length - 1];
  if (last && PROMQL_KEYWORDS.has(last.toLowerCase())) {
    return `Expression ends with an incomplete "${last}" clause.`;
  }
  return undefined;
}

const BYTE_MULTIPLIERS: Record<string, number> = {
  b: 1,
  byte: 1,
  bytes: 1,
  kb: 1_000,
  kib: 1_024,
  mb: 1_000_000,
  mib: 1_048_576,
  gb: 1_000_000_000,
  gib: 1_073_741_824,
  tb: 1_000_000_000_000,
  tib: 1_099_511_627_776,
};

const MBPS_MULTIPLIERS: Record<string, number> = {
  bps: 0.000001,
  kbps: 0.001,
  mbps: 1,
  mbits: 1,
  gbps: 1_000,
  gbits: 1_000,
};

// A status code is only a status code when it is not being used as a threshold value.
const STATUS_CODE_RE =
  /(?<!(?:>|<|=|\babove|\bbelow|\bover|\bunder|\bthan|\bexceed(?:s|ed|ing)?|\bleast|\bmost|เกิน|กว่า|ตั้งแต่|เท่ากับ)\s*)\b(?:404|429|500|502|503|504)\b(?!\s*(?:%|ms\b|[kmg]?bps\b|mbits\b|[kmgt]i?b\b|bytes?\b|times\b|ครั้ง|มิลลิวินาที))/gi;

/**
 * Operator patterns ordered strictly from longest/most-specific to shortest
 * so "ไม่เกิน" matches "<=" before "เกิน" matches ">", and ">=" matches before ">".
 */
const OPERATOR_RULES: Array<{ pattern: RegExp; operator: ComparisonOperator }> = [
  { pattern: /(?:<=|\bat\s+most\b|\bno\s+more\s+than\b|\bnot\s+exceed(?:ing)?\b|\bnot\s+(?:above|over|more\s+than|greater\s+than)\b|n['’]t\s+exceed|ไม่เกิน|ไม่มากกว่า|ไม่สูงกว่า)/i, operator: '<=' },
  { pattern: /(?:>=|\bat\s+least\b|\bno\s+less\s+than\b|\bnot\s+(?:below|under|less\s+than)\b|ตั้งแต่|อย่างน้อย|ไม่ต่ำกว่า|ไม่น้อยกว่า)/i, operator: '>=' },
  { pattern: /(?:==|\bequal\s+to\b|\bequals\b|เท่ากับ)/i, operator: '==' },
  { pattern: /(?:<|\bbelow\b|\bless\s+than\b|\bunder\b|ต่ำกว่า|น้อยกว่า)/i, operator: '<' },
  { pattern: /(?:>|\babove\b|\bgreater\s+than\b|\bmore\s+than\b|\bexceed(?:s|ed|ing)?\b|\bover\b|สูงกว่า|มากกว่า|เกิน)/i, operator: '>' },
];

export const SUPPORTED_QUERY_CATEGORIES: SupportedQueryCategory[] = [
  {
    id: 'cpu',
    label: 'CPU Utilization (%)',
    description: 'Host CPU utilization percentage or threshold alerts (>, >=, <, <=, ==).',
    example: 'Show CPU usage over 5m',
  },
  {
    id: 'memory-pct',
    label: 'Memory Utilization (%)',
    description: 'Host memory utilization percentage calculated from MemAvailable / MemTotal.',
    example: 'Show hosts with memory usage >= 85%',
  },
  {
    id: 'memory-bytes',
    label: 'Memory Used / Available (bytes)',
    description: 'Host memory used or available bytes with B/KB/KiB/MB/MiB/GB/GiB normalization.',
    example: 'Alert when memory available < 2GiB',
  },
  {
    id: 'disk-pct',
    label: 'Disk Utilization (%)',
    description: 'Persistent filesystem usage percentage excluding tmpfs/overlay.',
    example: 'แสดง Disk ที่ใช้งานเกิน 80%',
  },
  {
    id: 'disk-bytes',
    label: 'Disk Available (bytes)',
    description: 'Available persistent disk space normalized to bytes.',
    example: 'Alert when disk available < 10GiB',
  },
  {
    id: 'network',
    label: 'Network Throughput (Mbps)',
    description: 'Inbound receive throughput in megabits per second per host.',
    example: 'Show network throughput over 5m',
  },
  {
    id: 'latency',
    label: 'API Latency (s)',
    description: 'p50/p95/p99 histogram latency with explicit ms or s thresholds.',
    example: 'API p99 latency above 500ms',
  },
  {
    id: 'http-5xx',
    label: 'HTTP 5xx Errors (%)',
    description: 'Explicit HTTP server error (5xx / 500 / 502 / 503 / 504) ratio.',
    example: 'Show services with HTTP 5xx error rate > 5% in 5m',
  },
  {
    id: 'http-4xx',
    label: 'HTTP 4xx Errors (%)',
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

  const hasBadEmptyParens = [...unquoted.matchAll(/([a-zA-Z_][a-zA-Z0-9_]*)?\s*\(\s*\)/g)].some(
    (m) => !EMPTY_PARENS_ALLOWED.has((m[1] || '').toLowerCase())
  );
  if (hasBadEmptyParens) {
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

  const selectorMatches =
    trimmed.match(/\{(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^}"'])*\}/g) || [];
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

  for (const fn of findMissingRanges(unquoted)) {
    diagnostics.push({
      level: 'error',
      message: `${fn}() requires a range vector such as metric[5m].`,
    });
  }
  const operandError = findOperandError(unquoted);
  if (operandError) {
    diagnostics.push({ level: 'error', message: operandError });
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

function formatDecimal(num: number): string {
  const rounded = Math.round(num * 1_000_000) / 1_000_000;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

const COMPOUND_WINDOW_RE = /\b\d+h\d+m\b/gi;

/** An explicit alert hold time ("for 10 minutes", "นาน 10 นาที"), distinct from the query window. */
const HOLD_DURATION_RE =
  /(?:\bfor\s+|(?:นาน|ติดต่อกัน)(?:เกิน)?\s*)(\d+)\s*(seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|วินาที|นาที|ชั่วโมง|ชม\.?)(?![a-zA-Z])/i;

function toPromDuration(value: string, unit: string): string {
  const u = unit.toLowerCase();
  if (u.startsWith('h') || u === 'ชั่วโมง' || u.startsWith('ชม')) return `${value}h`;
  if (u.startsWith('s') || u === 'วินาที') return `${value}s`;
  return `${value}m`;
}

/**
 * Removes English and Thai time-window phrases so "over 5m", "15 นาที",
 * "1 ชั่วโมง", and "ย้อนหลัง 30 นาที" are never mistaken for threshold values/operators.
 */
function stripTimeWindows(input: string): string {
  return input
    .replace(COMPOUND_WINDOW_RE, ' ')
    // English window phrases: "over 5m", "in last 15 minutes", "for 1h", "last 30s"
    .replace(
      /\b(?:in|over|for|last|during|within)\s+(?:the\s+)?(?:last\s+)?\d+\s*(?:ms|millis|milliseconds?|s|sec|secs|seconds?|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days|w|week|weeks)\b/gi,
      ' '
    )
    // Thai window phrases with optional prefix: "ย้อนหลัง 30 นาที", "ในช่วง 1 ชั่วโมง", "15 นาที", "1 ชม."
    .replace(
      /(?:ย้อนหลัง|ในช่วง|ภายใน|ใน)?\s*\d+\s*(?:วินาที|นาที|ชั่วโมง|ชม\.?|วัน|สัปดาห์)/gi,
      ' '
    )
    // Standalone English minute/hour/day window tokens (never bare "ms" or "s" which may be latency thresholds)
    .replace(/\b\d+\s*(?:m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days|w|week|weeks)\b/gi, ' ');
}

export function extractWindow(prompt: string, fallback = '5m'): string {
  const compound = prompt.match(new RegExp(COMPOUND_WINDOW_RE.source, 'i'));
  if (compound) return compound[0].toLowerCase();

  // Thai time windows: ย้อนหลัง 30 นาที, 15 นาที, 1 ชั่วโมง, 1 ชม., 30 วินาที, 2 วัน
  const thMatch = prompt.match(
    /(?:ย้อนหลัง|ในช่วง|ภายใน|ใน)?\s*(\d+)\s*(วินาที|นาที|ชั่วโมง|ชม\.?|วัน|สัปดาห์)/i
  );
  if (thMatch) {
    const val = thMatch[1];
    const unit = thMatch[2];
    if (unit === 'วินาที') return `${val}s`;
    if (unit === 'นาที') return `${val}m`;
    if (unit === 'ชั่วโมง' || unit.startsWith('ชม')) return `${val}h`;
    if (unit === 'วัน') return `${val}d`;
    if (unit === 'สัปดาห์') return `${val}w`;
  }

  const enExplicit = prompt.match(
    /\b(?:in|over|for|last|during|within)\s+(?:the\s+)?(?:last\s+)?(\d+)\s*(w|week|weeks|d|day|days|h|hr|hrs|hour|hours|m|min|mins|minute|minutes|s|sec|secs|seconds?)\b/i
  );
  if (enExplicit) {
    const val = enExplicit[1];
    const unitRaw = enExplicit[2].toLowerCase();
    if (unitRaw.startsWith('w')) return `${val}w`;
    if (unitRaw.startsWith('d')) return `${val}d`;
    if (unitRaw.startsWith('h')) return `${val}h`;
    if (unitRaw.startsWith('s')) return `${val}s`;
    return `${val}m`;
  }

  const enStandalone = prompt.match(
    /\b(\d+)\s*(w|week|weeks|d|day|days|h|hr|hrs|hour|hours|m|min|mins|minute|minutes)\b/i
  );
  if (enStandalone) {
    const val = enStandalone[1];
    const unitRaw = enStandalone[2].toLowerCase();
    if (unitRaw.startsWith('w')) return `${val}w`;
    if (unitRaw.startsWith('d')) return `${val}d`;
    if (unitRaw.startsWith('h')) return `${val}h`;
    return `${val}m`;
  }

  return fallback;
}

/**
 * Parses latency thresholds strictly by explicit unit (ms vs s) with NO heuristic unit guessing.
 */
export function parseLatencyThresholdSeconds(
  prompt: string,
  fallbackSeconds = 0.5
): { seconds: string; display: string } {
  const cleaned = stripTimeWindows(prompt).replace(/\bp(?:50|90|95|99)\b/gi, '');

  const msMatch = cleaned.match(
    /(\d+(?:\.\d+)?)\s*(?:ms|millis|milliseconds?|มิลลิวินาที)(?=$|\s|[,;.)\]%])/i
  );
  if (msMatch) {
    const msVal = Number(msMatch[1]);
    if (Number.isFinite(msVal) && msVal > 0) {
      const secStr = formatDecimal(msVal / 1000);
      return { seconds: secStr, display: `${msVal}ms (${secStr}s)` };
    }
  }

  const secMatch = cleaned.match(
    /(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds?|วินาที)(?=$|\s|[,;.)\]%])/i
  );
  if (secMatch) {
    const secVal = Number(secMatch[1]);
    if (Number.isFinite(secVal) && secVal > 0) {
      const secStr = formatDecimal(secVal);
      return { seconds: secStr, display: `${secStr}s` };
    }
  }

  const fallbackStr = formatDecimal(fallbackSeconds);
  return { seconds: fallbackStr, display: `${fallbackStr}s` };
}

function detectOperator(cleanedPrompt: string): ComparisonOperator | undefined {
  // Inequality is unsupported: never let "not equal" fall through to "==".
  if (/!=|\bnot\s+equals?\b|ไม่เท่ากับ/i.test(cleanedPrompt)) return undefined;
  for (const rule of OPERATOR_RULES) {
    if (rule.pattern.test(cleanedPrompt)) {
      return rule.operator;
    }
  }
  return undefined;
}

/**
 * Structured threshold parser returning numeric value, normalized unit, comparison operator,
 * and parsing status ('parsed' | 'missing' | 'invalid'). Never guesses or defaults operators silently
 * when a threshold comparison fails to parse.
 */
export function parseStructuredThreshold(
  prompt: string,
  allowedUnits?: ThresholdUnit[]
): ParsedThreshold {
  const cleaned = stripTimeWindows(prompt)
    .replace(/\b[1-5]xx\b/gi, ' ')
    .replace(STATUS_CODE_RE, ' ')
    .replace(/\bp(?:50|90|95|99)\b/gi, ' ');

  const detectedOperator = detectOperator(cleaned);
  const hasAlertIntentWord = /\b(?:alert|trigger|fire|threshold|warn(?:ing)?|critical)\b|แจ้งเตือน|เตือนเมื่อ/i.test(
    cleaned
  );

  // Match number + optional unit (explicitly checking longest unit tokens first: Mbps/Mbits before MB/MiB/GB/GiB/B, ms/s, %, times/ครั้ง)
  const valueUnitRegex =
    /(-?\d+(?:\.\d+)?)\s*(gbps\b|gbits\b|kbps\b|bps\b|mbps\b|mbits\b|tib\b|tb\b|gib\b|gb\b|mib\b|mb\b|kib\b|kb\b|bytes?\b|b\b|millis\b|milliseconds?\b|ms\b|มิลลิวินาที|seconds?\b|secs?\b|sec\b|วินาที|s\b|%|percent\b|เปอร์เซ็นต์|times\b|ครั้ง)?/i;

  // Prefer value immediately following an operator phrase if present
  let candidateMatch: RegExpMatchArray | null = null;
  for (const rule of OPERATOR_RULES) {
    const combined = new RegExp(
      `(?:${rule.pattern.source})\\s*${valueUnitRegex.source}`,
      'i'
    );
    const m = cleaned.match(combined);
    if (m) {
      candidateMatch = [m[0], m[1], m[2]];
      break;
    }
  }

  if (!candidateMatch) {
    // Otherwise look for a number with an explicit unit anywhere in the cleaned prompt
    const explicitUnitMatch = cleaned.match(
      /(-?\d+(?:\.\d+)?)\s*(gbps\b|gbits\b|kbps\b|bps\b|mbps\b|mbits\b|tib\b|tb\b|gib\b|gb\b|mib\b|mb\b|kib\b|kb\b|bytes?\b|millis\b|milliseconds?\b|ms\b|มิลลิวินาที|seconds?\b|secs?\b|sec\b|วินาที|s\b|%|percent\b|เปอร์เซ็นต์|times\b|ครั้ง)/i
    );
    if (explicitUnitMatch) {
      candidateMatch = explicitUnitMatch;
    }
  }

  if (!candidateMatch) {
    if (detectedOperator || hasAlertIntentWord) {
      return {
        status: 'invalid',
        operator: detectedOperator,
        reason: detectedOperator
          ? `Found comparison operator "${detectedOperator}" but could not parse a valid numeric threshold.`
          : 'Threshold or alert condition was requested without a valid numeric threshold.',
      };
    }
    return { status: 'missing' };
  }

  const rawNum = Number(candidateMatch[1]);
  const rawUnit = (candidateMatch[2] || '').trim();
  const unitLower = rawUnit.toLowerCase();

  if (!Number.isFinite(rawNum) || rawNum < 0) {
    return {
      status: 'invalid',
      operator: detectedOperator,
      rawUnit: rawUnit || undefined,
      reason: `Threshold value "${candidateMatch[1]}" must be a non-negative finite number.`,
    };
  }

  let unit: ThresholdUnit = 'none';
  let value = rawNum;
  let displayValue = formatDecimal(rawNum);

  if (unitLower in BYTE_MULTIPLIERS) {
    unit = 'bytes';
    const mult = BYTE_MULTIPLIERS[unitLower];
    value = rawNum * mult;
    displayValue = `${formatDecimal(rawNum)} ${rawUnit} (${value} bytes)`;
  } else if (unitLower in MBPS_MULTIPLIERS) {
    unit = 'mbps';
    value = rawNum * MBPS_MULTIPLIERS[unitLower];
    displayValue = `${formatDecimal(value)} Mbps`;
  } else if (
    unitLower === 'ms' ||
    unitLower === 'millis' ||
    unitLower.startsWith('millisecond') ||
    unitLower === 'มิลลิวินาที'
  ) {
    unit = 'seconds';
    value = Number(formatDecimal(rawNum / 1000));
    displayValue = `${formatDecimal(rawNum)}ms (${formatDecimal(value)}s)`;
  } else if (
    unitLower === 's' ||
    unitLower === 'sec' ||
    unitLower === 'secs' ||
    unitLower.startsWith('second') ||
    unitLower === 'วินาที'
  ) {
    unit = 'seconds';
    displayValue = `${formatDecimal(value)}s`;
  } else if (unitLower === '%' || unitLower === 'percent' || unitLower === 'เปอร์เซ็นต์') {
    unit = 'percent';
    displayValue = `${formatDecimal(rawNum)}%`;
  } else if (unitLower === 'times' || unitLower === 'ครั้ง') {
    unit = 'count';
    displayValue = `${formatDecimal(rawNum)} ${unitLower === 'ครั้ง' ? 'ครั้ง' : 'times'}`;
  }

  // Unit compatibility check against target metric
  if (allowedUnits && allowedUnits.length > 0) {
    const isCompatible =
      allowedUnits.includes(unit) ||
      (unit === 'none' &&
        (allowedUnits.includes('percent') ||
          allowedUnits.includes('count') ||
          allowedUnits.includes('mbps')));

    if (!isCompatible) {
      return {
        status: 'invalid',
        operator: detectedOperator,
        value,
        displayValue,
        unit,
        rawUnit: rawUnit || undefined,
        reason: `Incompatible threshold unit "${rawUnit || unit}" for this metric. Expected ${allowedUnits.join(' or ')}.`,
      };
    }

    // Percentage bounds validation
    if (allowedUnits.includes('percent') && (unit === 'percent' || unit === 'none') && rawNum > 100) {
      return {
        status: 'invalid',
        operator: detectedOperator,
        value,
        displayValue,
        unit: 'percent',
        rawUnit: rawUnit || undefined,
        reason: `Percentage threshold ${rawNum}% exceeds 100%.`,
      };
    }

    if (unit === 'none' && allowedUnits.length === 1) {
      unit = allowedUnits[0];
      if (unit === 'percent') displayValue = `${formatDecimal(rawNum)}%`;
    }
  }

  // Never silently invent `>` when no comparison operator was given — only treat bare unit value as `>`? No:
  // If user wrote e.g. "API p99 latency 500ms" or "CPU 80%" without operator keyword, mark invalid or require explicit operator when ambiguous?
  // For usability, if an alert keyword was present without operator (e.g. "alert CPU 80%"), use '>' ONLY if alert keyword? Wait: prompt explicitly said:
  // "Never hardcode `>` for every alert. If a user explicitly requests a threshold but parsing fails, return an unsupported result rather than silently generating a visualization query."
  if (!detectedOperator) {
    return {
      status: 'invalid',
      value,
      displayValue,
      unit,
      rawUnit: rawUnit || undefined,
      reason: `Found threshold value "${displayValue}" but no comparison operator (>, >=, <, <=, ==, above, below, เกิน, ตั้งแต่, ไม่เกิน, ต่ำกว่า).`,
    };
  }

  return {
    status: 'parsed',
    value,
    displayValue,
    unit,
    rawUnit: rawUnit || undefined,
    operator: detectedOperator,
  };
}

function isMetricDiscoveryPrompt(lower: string): boolean {
  return /(?:what\s+.*metrics?|which\s+.*metrics?|list\s+.*metrics?|find\s+.*metrics?|discover\s+.*metrics?|available\s+.*metrics?|metric\s+names?|metrics?\s+(?:exist|available|for)|มี\s*metric\s*อะไร|ชื่อ\s*metric|หา\s*metric|รายการ\s*metric|metric\s*สำหรับ)/i.test(
    lower
  );
}

function hasStatusCode(text: string, family: '4' | '5'): boolean {
  return (text.match(STATUS_CODE_RE) || []).some((code) => code.startsWith(family));
}

function detectDomain(lower: string) {
  const isMemory = /\b(mem|memory|ram|oom|heap)\b|(หน่วยความจำ|แรม)/i.test(lower);
  const isDisk = /\b(disk|storage|filesystem|nvme|volume)\b|(ดิสก์|พื้นที่)/i.test(lower);
  const asksAvailable = /\b(available|free|remaining|left)\b|(ว่าง|คงเหลือ|เหลือ)/i.test(lower);
  const asksUsed = /\b(used|consumed|allocated)\b|(ใช้ไป)/i.test(lower);
  const asksByteUnit = /(?:^|[^a-zA-Z])(tib|tb|gib|gb|mib|mb|kib|kb|bytes?)\b/i.test(lower);
  const asksPercentMetricWord = /\b(utilization|usage|ratio)\b|(การใช้งาน|สัดส่วน)/i.test(lower);

  // Explicit unit-semantics disambiguation for memory & disk:
  // Do not let a threshold "%" symbol flip an available-bytes metric into a percentage metric.
  const isMemoryAvailableBytes =
    isMemory && asksAvailable && !asksPercentMetricWord;
  const isMemoryUsedBytes =
    isMemory && !asksAvailable && ((asksUsed && asksByteUnit) || (asksByteUnit && !asksPercentMetricWord));
  const isDiskAvailableBytes =
    isDisk && asksAvailable && !asksPercentMetricWord;

  return {
    isCpu: /(cpu|ซีพียู|processor|compute\s*load)/i.test(lower),
    isMemory,
    isMemoryAvailableBytes,
    isMemoryUsedBytes,
    isDisk,
    isDiskAvailableBytes,
    isCrashLoop: /(crashloop|crash\s*loop|backoff)/i.test(lower),
    isPodRestart: /(restart|รีสตาร์ท|pod.*crash)/i.test(lower),
    isPodReadiness: /(unready|not\s+ready|readiness|pod.*ready|พร้อมรับงาน|ไม่พร้อม)/i.test(lower),
    isPodStatus:
      /(pod.*status|pod.*phase|(?:pending|failed)\s+(?:kubernetes\s+|k8s\s+)?pod|สถานะ\s*pod|pod\s*ล่ม)/i.test(
        lower
      ),
    isK8sGeneral: /\b(k8s|kubernetes|pod|pods|deployment|container)\b/i.test(lower),
    isHttp5xx: hasStatusCode(lower, '5') || /\b(5xx|http\s*5\d\d|server\s*error|internal\s*error)\b/i.test(lower),
    isHttp4xx: hasStatusCode(lower, '4') || /\b(4xx|http\s*4\d\d|client\s*error|rate\s*limit)\b/i.test(lower),
    isLatency: /(latency|p50|p95|p99|response\s*time|ความหน่วง|ช้า)/i.test(lower),
    isNetwork: /(network|traffic|bandwidth|throughput|เน็ตเวิร์ก|ทราฟฟิก)/i.test(lower),
    isAvailability:
      /(uptime|availability|scrape\s*target|\bdown\b|target.*up|พร้อมใช้งาน|(?:เซิร์ฟเวอร์|เครื่อง|server|target|service|เซอร์วิส)\s*ล่ม)/i.test(
        lower
      ),
    isGenericErrorOnly:
      /\b(errors?|failures?|failed|broken|issue|problem)\b|(ข้อผิดพลาด|ล้มเหลว|พัง|ปัญหา)/i.test(
        lower
      ),
    isHttpContext: /\b(http|api|request|endpoint|service|gateway)\b/i.test(lower),
  };
}

function hasExplicitThresholdOrAlertCue(prompt: string): boolean {
  const cleaned = stripTimeWindows(prompt)
    .replace(/\b[1-5]xx\b/gi, ' ')
    .replace(STATUS_CODE_RE, ' ')
    .replace(/\bp(?:50|90|95|99)\b/gi, ' ');

  if (detectOperator(cleaned)) return true;
  if (/\b(?:alert|trigger|fire|threshold|warn(?:ing)?|critical)\b|แจ้งเตือน|เตือนเมื่อ/i.test(cleaned)) {
    return true;
  }
  if (
    /\d+(?:\.\d+)?\s*(?:%|gbps\b|gbits\b|kbps\b|bps\b|mbps\b|mbits\b|tib\b|tb\b|gib\b|gb\b|mib\b|mb\b|kib\b|kb\b|bytes?\b|ms\b|millis\b|milliseconds?\b|มิลลิวินาที|s\b|sec\b|secs\b|seconds?\b|วินาที|times\b|ครั้ง)/i.test(
      cleaned
    )
  ) {
    return true;
  }
  return false;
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

  if (
    d.isCrashLoop ||
    d.isPodReadiness ||
    (d.isPodStatus && /(pending|failed|unknown|ล่ม)/i.test(lower)) ||
    (d.isAvailability && /\b(?:down|unreachable)\b|ล่ม/i.test(lower)) ||
    hasExplicitThresholdOrAlertCue(prompt)
  ) {
    return 'alert_threshold';
  }

  return 'visualization';
}

function unsupportedResult(prompt: string, reason: string): PromQLAssistantResponse {
  return {
    supported: false,
    intent: 'unsupported',
    prompt,
    reason,
    supportedCategories: SUPPORTED_QUERY_CATEGORIES,
    suggestedPrompts: SAMPLE_PROMPTS,
  };
}

export function generatePromQLFromPrompt(
  prompt: string,
  idSeed = 'q'
): PromQLAssistantResponse {
  const original = prompt.trim();
  const intent = classifyPromQLIntent(original);
  const hold = intent === 'alert_threshold' ? original.match(HOLD_DURATION_RE) : null;
  // The hold time becomes "for:" and must not leak into the rate window.
  const trimmed = hold ? original.replace(hold[0], ' ').trim() : original;
  const lower = trimmed.toLowerCase();
  const windowStr = extractWindow(trimmed, '5m');
  const d = detectDomain(lower);

  if (/\d+\s*(?:months?\b|years?\b|เดือน|ปี)/i.test(original)) {
    return unsupportedResult(
      original,
      'Month and year windows are not supported. Please use seconds, minutes, hours, days, or weeks.'
    );
  }

  if (intent === 'unsupported') {
    const isAmbiguousError = d.isGenericErrorOnly && !d.isHttp5xx && !d.isHttp4xx;
    return unsupportedResult(
      trimmed,
      isAmbiguousError
        ? 'Generic error prompts are ambiguous and are never automatically mapped to HTTP 5xx. Please specify whether you mean HTTP 5xx server errors, HTTP 4xx client errors, Kubernetes CrashLoopBackOff, pod restarts, or down scrape targets.'
        : 'This client-side demo generator only recognizes supported infrastructure, Kubernetes, HTTP 5xx/4xx, latency, and metric discovery queries. No fallback CPU query was generated.'
    );
  }

  let title = '';
  let category = '';
  let query = '';
  let explanation = '';
  let recommendedUnit = 'percent';
  let alertSuggestion = '';
  let parsedThreshold: ParsedThreshold | undefined;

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
    category = 'Kubernetes';
    recommendedUnit = 'short';
    if (intent === 'alert_threshold') {
      const th = parseStructuredThreshold(trimmed, ['count']);
      if (th.status !== 'parsed' || th.operator === undefined || th.value === undefined) {
        return unsupportedResult(
          trimmed,
          th.reason || 'Could not parse a valid pod restart threshold and comparison operator.'
        );
      }
      parsedThreshold = th;
      title = `Kubernetes Pod Restart Spike (${th.operator} ${formatDecimal(th.value)})`;
      query = `${baseExpr} ${th.operator} ${formatDecimal(th.value)}`;
      explanation = `Counts container restart increments per namespace, pod, and container over ${restartWindow} and compares ${th.operator} ${formatDecimal(th.value)}.`;
      alertSuggestion = `for: 5m, severity: critical when restarts ${th.operator} ${formatDecimal(th.value)}`;
    } else {
      title = `Kubernetes Pod Restarts (${restartWindow})`;
      query = baseExpr;
      explanation = `Visualizes container restart increments per namespace, pod, and container over ${restartWindow} without a threshold filter.`;
      alertSuggestion = 'Optional alert: append > 3 with for: 5m.';
    }
  } else if (d.isPodReadiness) {
    title = 'Unready Kubernetes Pods';
    category = 'Kubernetes';
    query = `max by (namespace, pod) (\n  kube_pod_status_ready{condition="true"}\n) == 0`;
    explanation =
      'Identifies Kubernetes pods whose Ready condition ("true") evaluates to 0, meaning they are failing readiness checks and excluded from Service endpoints.';
    recommendedUnit = 'short';
    alertSuggestion = 'for: 5m, severity: warning when value == 0';
  } else if (d.isPodStatus) {
    category = 'Kubernetes';
    recommendedUnit = 'short';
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
  } else if (d.isHttp5xx || d.isHttp4xx) {
    const statusMatcher = d.isHttp4xx && !d.isHttp5xx ? '4..' : '5..';
    const label = d.isHttp4xx && !d.isHttp5xx ? 'HTTP 4xx' : 'HTTP 5xx';
    const baseExpr = `100 * (\n  sum by (service) (rate(http_requests_total{status=~"${statusMatcher}"}[${windowStr}]))\n  /\n  sum by (service) (rate(http_requests_total[${windowStr}]))\n)`;
    category = 'Service Golden Signals';
    recommendedUnit = 'percent';
    if (intent === 'alert_threshold') {
      const th = parseStructuredThreshold(trimmed, ['percent']);
      if (th.status !== 'parsed' || th.operator === undefined || th.value === undefined) {
        return unsupportedResult(
          trimmed,
          th.reason || `Could not parse a valid percentage threshold for ${label} error rate.`
        );
      }
      parsedThreshold = th;
      const valStr = formatDecimal(th.value);
      title = `${label} Error Rate ${th.operator} ${valStr}%`;
      query = `${baseExpr} ${th.operator} ${valStr}`;
      explanation = `Divides the per-second rate of ${label} responses by total HTTP request rate over ${windowStr}, converts to a percentage, and checks ${th.operator} ${valStr}%.`;
      alertSuggestion = `for: 5m, severity: ${statusMatcher === '5..' ? 'critical' : 'warning'} when error rate ${th.operator} ${valStr}%`;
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
      const th = parseStructuredThreshold(trimmed, ['seconds']);
      if (th.status !== 'parsed' || th.operator === undefined || th.value === undefined) {
        return unsupportedResult(
          trimmed,
          th.reason || 'Latency thresholds require an explicit comparison operator and unit (ms or s).'
        );
      }
      parsedThreshold = th;
      const valStr = formatDecimal(th.value);
      title = `API ${pLabel} Latency ${th.operator} ${th.displayValue}`;
      query = `${baseExpr} ${th.operator} ${valStr}`;
      explanation = `Computes the ${pLabel} latency in seconds from histogram buckets over ${windowStr} and checks ${th.operator} ${th.displayValue}.`;
      alertSuggestion = `for: 5m, severity: warning when ${pLabel} ${th.operator} ${th.displayValue}`;
    } else {
      title = `API ${pLabel} Request Latency (s)`;
      query = baseExpr;
      explanation = `Visualizes the ${pLabel} request latency in seconds from histogram buckets over ${windowStr} without a threshold filter.`;
      alertSuggestion = 'Optional alert: append > 0.5 (500ms) or > 1 (1s) with for: 5m.';
    }
  } else if (d.isMemoryAvailableBytes) {
    const baseExpr = `node_memory_MemAvailable_bytes`;
    category = 'Infrastructure';
    recommendedUnit = 'bytes';
    if (intent === 'alert_threshold') {
      const th = parseStructuredThreshold(trimmed, ['bytes']);
      if (th.status !== 'parsed' || th.operator === undefined || th.value === undefined) {
        return unsupportedResult(
          trimmed,
          th.reason || 'Memory available bytes requires an explicit byte threshold (B, KB, KiB, MB, MiB, GB, GiB).'
        );
      }
      parsedThreshold = th;
      const valStr = formatDecimal(th.value);
      title = `Memory Available ${th.operator} ${th.displayValue}`;
      query = `${baseExpr} ${th.operator} ${valStr}`;
      explanation = `Evaluates host available memory in bytes (node_memory_MemAvailable_bytes) ${th.operator} ${th.displayValue}.`;
      alertSuggestion = `for: 10m, severity: warning (${th.operator} ${th.displayValue})`;
    } else {
      title = 'Host Available Memory (bytes)';
      query = baseExpr;
      explanation = 'Visualizes available host memory in bytes (node_memory_MemAvailable_bytes) without a threshold filter.';
      alertSuggestion = 'Optional alert: append < 2147483648 (< 2GiB) with for: 10m.';
    }
  } else if (d.isMemoryUsedBytes) {
    const baseExpr = `node_memory_MemTotal_bytes - node_memory_MemAvailable_bytes`;
    category = 'Infrastructure';
    recommendedUnit = 'bytes';
    if (intent === 'alert_threshold') {
      const th = parseStructuredThreshold(trimmed, ['bytes']);
      if (th.status !== 'parsed' || th.operator === undefined || th.value === undefined) {
        return unsupportedResult(
          trimmed,
          th.reason || 'Memory used bytes requires an explicit byte threshold (B, KB, KiB, MB, MiB, GB, GiB).'
        );
      }
      parsedThreshold = th;
      const valStr = formatDecimal(th.value);
      title = `Memory Used ${th.operator} ${th.displayValue}`;
      query = `(${baseExpr}) ${th.operator} ${valStr}`;
      explanation = `Calculates used host memory in bytes (MemTotal - MemAvailable) and compares ${th.operator} ${th.displayValue}.`;
      alertSuggestion = `for: 10m, severity: warning (${th.operator} ${th.displayValue})`;
    } else {
      title = 'Host Used Memory (bytes)';
      query = baseExpr;
      explanation = 'Visualizes used host memory in bytes (MemTotal - MemAvailable) without a threshold filter.';
      alertSuggestion = 'Optional alert: wrap in parentheses and compare in bytes.';
    }
  } else if (d.isMemory) {
    const baseExpr = `100 * (\n  1 - (node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes)\n)`;
    category = 'Infrastructure';
    recommendedUnit = 'percent';
    if (intent === 'alert_threshold') {
      const th = parseStructuredThreshold(trimmed, ['percent']);
      if (th.status !== 'parsed' || th.operator === undefined || th.value === undefined) {
        return unsupportedResult(
          trimmed,
          th.reason || 'Memory utilization percentage requires a compatible percentage threshold (e.g. >= 85%). Use "memory available" or "memory used" for byte units.'
        );
      }
      parsedThreshold = th;
      const valStr = formatDecimal(th.value);
      title = `Server Memory Utilization ${th.operator} ${valStr}%`;
      query = `${baseExpr} ${th.operator} ${valStr}`;
      explanation = `Calculates true used memory percentage per host using MemAvailable / MemTotal and checks ${th.operator} ${valStr}%.`;
      alertSuggestion = `for: 10m, severity: warning (${th.operator} ${valStr}%)`;
    } else {
      title = 'Server Memory Utilization (%)';
      query = baseExpr;
      explanation = 'Visualizes true used memory percentage per host using MemAvailable / MemTotal without a threshold filter.';
      alertSuggestion = 'Optional alert: append > 85 with for: 10m.';
    }
  } else if (d.isDiskAvailableBytes) {
    const baseExpr = `node_filesystem_avail_bytes{fstype!~"tmpfs|overlay"}`;
    category = 'Infrastructure';
    recommendedUnit = 'bytes';
    if (intent === 'alert_threshold') {
      const th = parseStructuredThreshold(trimmed, ['bytes']);
      if (th.status !== 'parsed' || th.operator === undefined || th.value === undefined) {
        return unsupportedResult(
          trimmed,
          th.reason || 'Disk available bytes requires an explicit byte threshold (B, KB, KiB, MB, MiB, GB, GiB).'
        );
      }
      parsedThreshold = th;
      const valStr = formatDecimal(th.value);
      title = `Disk Available ${th.operator} ${th.displayValue}`;
      query = `${baseExpr} ${th.operator} ${valStr}`;
      explanation = `Checks available persistent disk bytes (excluding tmpfs/overlay) ${th.operator} ${th.displayValue}.`;
      alertSuggestion = `for: 15m, severity: warning (${th.operator} ${th.displayValue})`;
    } else {
      title = 'Filesystem Available Space (bytes)';
      query = baseExpr;
      explanation = 'Visualizes available persistent disk space in bytes excluding tmpfs/overlay mounts.';
      alertSuggestion = 'Optional alert: append < 10737418240 (< 10GiB) with for: 15m.';
    }
  } else if (d.isDisk) {
    const baseExpr = `100 * (\n  1 - (\n    node_filesystem_avail_bytes{fstype!~"tmpfs|overlay"}\n    /\n    node_filesystem_size_bytes{fstype!~"tmpfs|overlay"}\n  )\n)`;
    category = 'Infrastructure';
    recommendedUnit = 'percent';
    if (intent === 'alert_threshold') {
      const th = parseStructuredThreshold(trimmed, ['percent']);
      if (th.status !== 'parsed' || th.operator === undefined || th.value === undefined) {
        return unsupportedResult(
          trimmed,
          th.reason || 'Disk utilization percentage requires a compatible percentage threshold (e.g. > 80%). Use "disk available" for byte units.'
        );
      }
      parsedThreshold = th;
      const valStr = formatDecimal(th.value);
      title = `Filesystem Disk Usage ${th.operator} ${valStr}%`;
      query = `${baseExpr} ${th.operator} ${valStr}`;
      explanation = `Measures persistent disk utilization excluding ephemeral tmpfs/overlay mounts and checks ${th.operator} ${valStr}%.`;
      alertSuggestion = `for: 15m, severity: warning (${th.operator} ${valStr}%)`;
    } else {
      title = 'Filesystem Disk Usage (%)';
      query = baseExpr;
      explanation = 'Visualizes persistent disk utilization excluding ephemeral tmpfs/overlay mounts without a threshold filter.';
      alertSuggestion = 'Optional alert: append > 80 with for: 15m.';
    }
  } else if (d.isNetwork) {
    const baseExpr = `sum by (instance) (\n  rate(node_network_receive_bytes_total{device!="lo"}[${windowStr}]) * 8\n) / 1e6`;
    category = 'Infrastructure';
    recommendedUnit = 'Mbits';
    if (intent === 'alert_threshold') {
      const th = parseStructuredThreshold(trimmed, ['mbps']);
      if (th.status !== 'parsed' || th.operator === undefined || th.value === undefined) {
        return unsupportedResult(
          trimmed,
          th.reason || 'Network throughput alerts require a numeric Mbps threshold and comparison operator.'
        );
      }
      parsedThreshold = th;
      const valStr = formatDecimal(th.value);
      title = `Network Receive Throughput ${th.operator} ${valStr} Mbps`;
      query = `${baseExpr} ${th.operator} ${valStr}`;
      explanation = `Converts inbound byte counters on non-loopback interfaces over ${windowStr} into Mbps and compares ${th.operator} ${valStr} Mbps.`;
      alertSuggestion = `for: 5m, severity: warning (${th.operator} ${valStr} Mbps)`;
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
    category = 'Infrastructure';
    recommendedUnit = 'percent';
    if (intent === 'alert_threshold') {
      const th = parseStructuredThreshold(trimmed, ['percent']);
      if (th.status !== 'parsed' || th.operator === undefined || th.value === undefined) {
        return unsupportedResult(
          trimmed,
          th.reason || 'CPU utilization percentage requires a compatible percentage threshold (e.g. > 80%, >= 90%, <= 50%).'
        );
      }
      parsedThreshold = th;
      const valStr = formatDecimal(th.value);
      title = `Host CPU Utilization ${th.operator} ${valStr}%`;
      query = `${baseExpr} ${th.operator} ${valStr}`;
      explanation = `Computes average busy CPU percentage over ${windowStr} per instance and compares ${th.operator} ${valStr}%.`;
      alertSuggestion = `for: 5m, severity: critical when CPU ${th.operator} ${valStr}%`;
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
    prompt: original,
    title,
    category,
    query,
    explanation,
    recommendedUnit,
    alertSuggestion: hold
      ? alertSuggestion.replace(/^for: \w+/, `for: ${toPromDuration(hold[1], hold[2])}`)
      : alertSuggestion,
    parsedThreshold,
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
  'Show hosts with memory usage >= 85%',
  'Alert when memory available < 2GiB',
  'Alert when disk available < 10GiB',
  'API p99 latency above 500ms',
  'Show pods in CrashLoopBackOff',
  'What Kubernetes pod metrics exist?',
];
