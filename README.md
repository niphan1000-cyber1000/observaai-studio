# ObservaAI Studio

Enterprise-grade **AI-powered Infrastructure Observability Platform** built as a companion copilot for **Prometheus** and **Grafana** workflows.

> **Demo Mode Notice:** This repository deploys as a static frontend on GitHub Pages. All metrics, alerts, Kubernetes workloads, and AI analyses are **simulated client-side** using mock telemetry. No API keys are exposed in the frontend, and no live Prometheus or Grafana backend is connected by default.

---

## Features

- **System Health Overview** — Cluster availability, fleet CPU/memory utilization, HTTP p95/p99 latency, 5xx error rates, active alerts feed, and service health matrix.
- **Infrastructure Monitoring** — Interactive host selector with Recharts time-series graphs for CPU, memory, disk utilization, and network throughput (`node_exporter`-style simulated metrics).
- **Kubernetes Monitoring** — Node pool capacity grid, pod lifecycle phase breakdown chart, and searchable/filterable workload pod table (namespace, phase, restarts, CPU/memory).
- **AI Query Assistant (PromQL)** — Natural language to PromQL generator supporting **English and Thai** prompts (e.g., `แสดง Server ที่ใช้ CPU เกิน 80%`), syntax validator sandbox, operator/metric detection, and explanation panel.
- **Grafana Dashboard JSON Builder** — Interactive panel configurator generating importable Grafana **schemaVersion 39** JSON dashboards.
- **Alert Intelligence** — Prometheus alerting rule builder with SRE templates, field validation, and live YAML serialization ready for `promtool check rules`.
- **AI Incident Analysis** — Simulated root cause analysis (RCA), correlated signal metrics, interactive remediation checklist, incident timeline, and Markdown post-mortem report export.
- **AI Observability Chat** — Context-aware simulated SRE copilot (English and Thai) that reads the current simulation scenario, firing alerts, and host/pod telemetry.
- **Export Center** — Preview, copy, or download generated **JSON** (Grafana Dashboard), **YAML** (Prometheus Alert Rules), and **Markdown** (Incident Report + Saved PromQL Query Pack).
- **Simulation Scenarios** — Switch live between `Normal Load`, `CPU Spike`, `Memory Leak`, and `API Outage` across `15m`, `1h`, `6h`, and `24h` windows.

---

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite 8
- **Styling:** Tailwind CSS v4 (Enterprise Dark Theme)
- **Charts:** Recharts
- **Icons:** Lucide React
- **Testing:** Node built-in test runner (`node:test`) via `tsx`
- **CI/CD:** GitHub Actions → GitHub Pages

---

## Local Development

```bash
# Install dependencies deterministically (uses committed package-lock.json)
npm ci

# Start development server
npm run dev

# Run unit tests
npm test

# Validate generated YAML alert rules and Grafana dashboard JSON (structural + promtool if installed)
npm run validate:exports

# Strict CI export validation (fails if promtool is missing; also verifies negative invalid fixtures)
bash scripts/install-promtool.sh /usr/local/bin
npm run validate:exports:ci

# Live Grafana API dashboard import integration test (requires Docker)
docker compose -f docker-compose.grafana-test.yml up -d --wait
GRAFANA_URL=http://127.0.0.1:3001 PROMETHEUS_URL=http://prometheus:9090 npm run test:grafana -- --require-grafana
docker compose -f docker-compose.grafana-test.yml down -v

# Type-check and build production bundle
npm run lint && npm run build
```

### Pinned Validation Versions

| Tool | Pinned Version | Validation Scope |
| --- | --- | --- |
| Prometheus / `promtool` | `v3.17.0` | Authoritative alert rule & PromQL validation (`promtool check rules`) |
| Grafana OSS | `13.4.1` | Live API import test (`POST /api/dashboards/import`), datasource refs, variables, units, thresholds, gridPos |

---

## GitHub Pages Deployment & CI/CD

The project is pre-configured for GitHub Pages subpath hosting:

- `vite.config.ts` uses `base: process.env.VITE_BASE_PATH || './'`
- Client navigation uses URL hash state (`#overview`, `#promql`, `#export`, etc.) to prevent 404 errors on refresh
- Workflows are separated into:
  - `.github/workflows/ci.yml` — `npm ci`, type-check, unit tests, pinned `promtool` rule validation (including negative invalid PromQL fixtures), static build, and Docker-based Grafana API import test
  - `.github/workflows/security.yml` — `npm audit --audit-level=high` and Gitleaks secret scanning
  - `.github/workflows/deploy-pages.yml` — calls `ci.yml` first and deploys `dist/` only after all required checks succeed
  - `.github/dependabot.yml` — weekly automated `npm` and `github-actions` updates

To publish:
1. Push this repository to GitHub on the `main` branch.
2. Open **Settings → Pages → Build and deployment** and set **Source** to **GitHub Actions**.
3. Wait for the **Deploy ObservaAI Studio to GitHub Pages** workflow to complete.

---

## Security & Recommended Production Architecture

Do **not** embed Gemini API keys, Grafana tokens, or Prometheus credentials into static frontend code or GitHub Pages builds.

For real-world connectivity, deploy a separate authenticated backend proxy:

```text
GitHub Pages (Static Frontend)
├── React + TypeScript + Vite (base: './')
├── ObservaAI Studio UI & Recharts Views
├── Client-Side Simulation Engine (Demo Mode)
└── JSON / YAML / Markdown Export Generator
        │
        ▼  (HTTPS + Auth Token)
Secure Backend Proxy (Separate Deployment)
├── GEMINI_API_KEY (server-side env only)
├── Prometheus HTTP API Proxy (/api/v1/query_range)
├── Grafana Provisioning API Proxy
└── RBAC & Audit Logging
```

---

## Project Structure

```text
src/
├── components/
│   ├── layout/          # Sidebar, mobile drawer, TopBar
│   ├── ui/              # MetricCard, CodePanel, StatusText
│   └── views/           # 10 platform views (Overview, Infrastructure, K8s, AI Copilots, Export, Settings)
├── types/               # Strict TypeScript domain models
├── utils/
│   ├── defaults.ts      # Seed Grafana panels & Prometheus alert templates
│   ├── download.ts      # Clipboard & browser file export helpers
│   ├── generators.ts    # Grafana JSON, Alert YAML, Markdown & AI chat builders
│   ├── promqlEngine.ts  # English/Thai PromQL generator & syntax validator
│   ├── simulation.ts    # Seeded deterministic telemetry simulator
│   └── observability.test.ts
├── App.tsx              # App shell & hash-based routing
├── index.css            # Tailwind v4 theme & typography tokens
└── main.tsx
```

---

## Roadmap

- **v0.1.0** — Enterprise dark UI, simulated telemetry, Kubernetes & Infrastructure dashboards
- **v0.2.0** — AI PromQL Assistant (EN/TH) & syntax validator
- **v0.3.0** — Grafana Dashboard JSON Builder (schemaVersion 39)
- **v0.4.0** — Prometheus Alert Rule YAML Generator
- **v0.5.0** — AI Incident Analysis, Chat Copilot & Export Center
- **v0.6.0** — Secure backend API + authentication (planned)
- **v1.0.0** — Live Prometheus & Grafana API integration (planned)

---

## ภาษาไทยโดยสรุป

**ObservaAI Studio** เป็นแพลตฟอร์มเดโมสำหรับงาน Infrastructure Observability ที่ทำงานเสริมกับ **Prometheus** และ **Grafana** ออกแบบให้ deploy ขึ้น **GitHub Pages** ได้โดยตรง รองรับการจำลองสถานการณ์ระบบล่ม (`Normal Load`, `CPU Spike`, `Memory Leak`, `API Outage`), สร้าง PromQL จากคำสั่งภาษาไทย/อังกฤษ, สร้าง Grafana Dashboard JSON, Prometheus Alert Rules YAML และวิเคราะห์ Incident แบบจำลอง โดยไม่ฝัง API Key ไว้ในโค้ด Frontend

---

## License

Apache-2.0
