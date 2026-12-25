import http from 'node:http';

const startMs = Date.now();
const port = Number(process.env.PORT || 9105);

function buildMetrics() {
  // Monotonically advancing counters so rate() and increase() return non-empty deterministic values.
  const elapsedSec = Math.max(1, Math.floor((Date.now() - startMs) / 1000) + 120);
  const cpuIdleA = (elapsedSec * 0.58 * 4).toFixed(2);
  const cpuBusyA = (elapsedSec * 0.42 * 4).toFixed(2);
  const reqTotalOk = elapsedSec * 120;
  const reqTotal5xx = Math.max(1, Math.floor(elapsedSec * 3));
  const rxBytes = elapsedSec * 12_500_000;
  const b01 = Math.floor(elapsedSec * 45);
  const b05 = Math.floor(elapsedSec * 98);
  const b1 = Math.floor(elapsedSec * 116);
  const bInf = elapsedSec * 120;

  return [
    '# HELP node_cpu_seconds_total Deterministic sample CPU seconds counter.',
    '# TYPE node_cpu_seconds_total counter',
    `node_cpu_seconds_total{instance="web-01:9100",cpu="0",mode="idle"} ${cpuIdleA}`,
    `node_cpu_seconds_total{instance="web-01:9100",cpu="0",mode="user"} ${cpuBusyA}`,
    '# HELP node_memory_MemTotal_bytes Total host memory in bytes.',
    '# TYPE node_memory_MemTotal_bytes gauge',
    'node_memory_MemTotal_bytes{instance="web-01:9100"} 17179869184',
    '# HELP node_memory_MemAvailable_bytes Available host memory in bytes.',
    '# TYPE node_memory_MemAvailable_bytes gauge',
    'node_memory_MemAvailable_bytes{instance="web-01:9100"} 6442450944',
    '# HELP node_filesystem_size_bytes Filesystem total size in bytes.',
    '# TYPE node_filesystem_size_bytes gauge',
    'node_filesystem_size_bytes{instance="web-01:9100",mountpoint="/",fstype="ext4"} 107374182400',
    '# HELP node_filesystem_avail_bytes Filesystem available bytes.',
    '# TYPE node_filesystem_avail_bytes gauge',
    'node_filesystem_avail_bytes{instance="web-01:9100",mountpoint="/",fstype="ext4"} 32212254720',
    '# HELP node_network_receive_bytes_total Inbound network bytes counter.',
    '# TYPE node_network_receive_bytes_total counter',
    `node_network_receive_bytes_total{instance="web-01:9100",device="eth0"} ${rxBytes}`,
    '# HELP http_requests_total Deterministic HTTP request counter.',
    '# TYPE http_requests_total counter',
    `http_requests_total{service="api-gateway",status="200"} ${reqTotalOk}`,
    `http_requests_total{service="api-gateway",status="500"} ${reqTotal5xx}`,
    '# HELP http_request_duration_seconds_bucket Deterministic HTTP latency histogram.',
    '# TYPE http_request_duration_seconds_bucket counter',
    `http_request_duration_seconds_bucket{service="api-gateway",le="0.1"} ${b01}`,
    `http_request_duration_seconds_bucket{service="api-gateway",le="0.5"} ${b05}`,
    `http_request_duration_seconds_bucket{service="api-gateway",le="1.0"} ${b1}`,
    `http_request_duration_seconds_bucket{service="api-gateway",le="+Inf"} ${bInf}`,
    '# HELP kube_pod_info Deterministic sample pod info.',
    '# TYPE kube_pod_info gauge',
    'kube_pod_info{namespace="production",pod="api-gateway-0"} 1',
    'kube_pod_info{namespace="payments",pod="payment-adapter-0"} 1',
    '# HELP kube_pod_status_phase Deterministic sample pod phase.',
    '# TYPE kube_pod_status_phase gauge',
    'kube_pod_status_phase{namespace="production",pod="api-gateway-0",phase="Running"} 1',
    'kube_pod_status_phase{namespace="payments",pod="payment-adapter-0",phase="Pending"} 1',
    '# HELP kube_pod_status_ready Deterministic sample pod readiness.',
    '# TYPE kube_pod_status_ready gauge',
    'kube_pod_status_ready{namespace="production",pod="api-gateway-0",condition="true"} 1',
    'kube_pod_status_ready{namespace="payments",pod="payment-adapter-0",condition="true"} 0',
    '# HELP kube_pod_container_status_restarts_total Deterministic container restarts.',
    '# TYPE kube_pod_container_status_restarts_total counter',
    `kube_pod_container_status_restarts_total{namespace="payments",pod="payment-adapter-0",container="app"} ${Math.floor(elapsedSec / 30)}`,
    '# HELP kube_pod_container_status_waiting_reason Deterministic waiting reason.',
    '# TYPE kube_pod_container_status_waiting_reason gauge',
    'kube_pod_container_status_waiting_reason{namespace="payments",pod="payment-adapter-0",container="app",reason="CrashLoopBackOff"} 0',
    '',
  ].join('\n');
}

const server = http.createServer((req, res) => {
  if (req.url === '/metrics') {
    res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8' });
    res.end(buildMetrics());
    return;
  }
  if (req.url === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ok');
    return;
  }
  res.writeHead(404);
  res.end('not found');
});

server.listen(port, '0.0.0.0', () => {
  console.log(`Mock Prometheus metrics exporter listening on :${port}/metrics`);
});
