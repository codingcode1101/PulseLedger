<div align="center">

# PulseLedger

**Local-first cross-market (CN / HK / US) AI investment research & financial ledger workbench — CLI-free dual-source feeds, multi-period 3-statement ledgers, 5Y annual valuation benchmarks, deduplicated analyst target prices, and HHI portfolio risk analytics.**

[![TypeScript](https://img.shields.io/badge/TypeScript-5.6-3178C6?logo=typescript&logoColor=white)](./tsconfig.json)
[![Electron](https://img.shields.io/badge/Electron-Desktop-47848F?logo=electron&logoColor=white)](./apps/electron)
[![Bun](https://img.shields.io/badge/Runtime-Bun%201.5-fbf0df?logo=bun&logoColor=000)](./package.json)
[![i18n](https://img.shields.io/badge/i18n-1652%20keys%20parity-10B981)](./scripts/i18n-check.ts)
[![Eval Smoke](https://img.shields.io/badge/eval%20smoke-15%2F15%20(100%25)-brightgreen)](./scripts/eval)

Evolved from [helsome/folio](https://github.com/helsome/folio) (`e42e927`) · 5 engineering commits · **55 files changed (+8,280 / −270 lines)**

<br/>

[![Live Interactive Showcase](https://img.shields.io/badge/🚀_Live_Showcase-Interactive_Workbench_%26_Architecture_Tour-0284c7?style=for-the-badge)](https://pulseledger-leo.pages.dev/)

**👉 [Open Live Showcase: https://pulseledger-leo.pages.dev/](https://pulseledger-leo.pages.dev/)**  
<sub>No install, no API key, no Longbridge CLI required. Explore the **3-statement ledger**, **5Y annual benchmark (`bps` deltas)**, **broker target-price deduplication lab**, **CN/HK dividend & disclosure calendar**, and **HHI effective-holdings risk panel** directly in your browser (source: <a href="./showcase"><code>./showcase</code></a>).</sub>

<br/>

[![PulseLedger Live Demo Preview](./docs/demo/pulseledger-preview.gif)](https://github.com/codingcode1101/PulseLedger/raw/main/docs/demo/pulseledger-demo.mp4)

<sub>Click the preview above to watch/download the full 1080p 50s demo video with ambient audio (<code>docs/demo/pulseledger-demo.mp4</code>)</sub>

</div>

---

## Why PulseLedger?

Upstream `folio` ships a strong local-first Electron sandbox, yet running CN/HK equity research without a licensed `longbridge` CLI on Windows hits three gaps:

1. **CLI-dependent CN/HK data**: Financials, news, analyst ratings, and corporate calendars fail without `longbridge` CLI, and the router previously lacked market pre-filtering (causing `.SH`/`.SZ`/`.HK` queries to hit US-only adapters and trip breakers).
2. **Missing high-priority research panels**: No multi-period `IS / BS / CF` ledger, no `Current vs 5Y Avg + Delta` benchmark table, no consensus target price / implied upside, no event impact/countdown/exposure rail, and no HHI effective-holdings interpretation.
3. **Financial rigor & cross-platform gaps**: Missing CLI errors on Windows `cmd.exe` leaked GBK mojibake; mixing YTD quarterly EPS with full-year EPS distorts historical averages; raw broker report feeds double-count repeat notes from the same institution.

**PulseLedger** closes that loop with strict honesty invariants (**missing → `—`**, **demo → `DemoBadge`**, **delayed → stamped provenance**).

---

## Verified Engineering Metrics

| Dimension | Verified Result | Evidence |
| :--- | :--- | :--- |
| **Eastmoney CLI-Free Adapter** | **10 capabilities** (quote, kline, intraday, profile, valuation, capital flow, news/notices, 3-statement financials, institution ratings, disclosure/dividend calendar) | `packages/shared/src/providers/eastmoney/` |
| **Tencent Finance Fallback** | **6 capabilities** (`UTF-8 fatal → GB18030` decoding + cumulative intraday volume diffing) | `packages/shared/src/providers/tencent/` |
| **Bilingual i18n Key Parity** | **`1,652 keys ≡ 1,652 keys` (0 issues)** | `bun run i18n:check` |
| **Workspace Typecheck** | **5 / 5 packages `exit 0`** (`core / i18n / shared / ui / electron`) | `bun run typecheck` |
| **Agent Smoke Benchmark** | **`15 / 15` PASS (`passRate = 1.00`, `compositeScore = 0.768`)** | `bun run eval:smoke` |
| **Desktop E2E Verification** | **9 live 1440×900 Electron captures** (no Longbridge CLI installed) | `docs/screenshots/pulseledger/` |

---

## Screenshots (Live Windows Electron · CLI-Free)

<p align="center">
  <img src="docs/screenshots/pulseledger/07-ratings-hk-0700.png" alt="Tencent 0700.HK consensus rating & target price" width="49%" />
  <img src="docs/screenshots/pulseledger/08-ratings-cn-600519.png" alt="Kweichow Moutai 600519.SH deduplicated broker target price" width="49%" />
</p>

<p align="center">
  <img src="docs/screenshots/pulseledger/04-valuation-5y-benchmark.png" alt="5Y annual benchmark table with bps deltas" width="90%" />
</p>

<p align="center">
  <img src="docs/screenshots/pulseledger/09-events-live-cn-hk.png" alt="Live CN/HK dividend and disclosure calendar" width="49%" />
  <img src="docs/screenshots/pulseledger/06-portfolio-hhi-risk.png" alt="HHI concentration and effective holdings risk panel" width="49%" />
</p>

---

## Quick Start

```bash
git clone https://github.com/codingcode1101/PulseLedger.git
cd PulseLedger
bun install

bun run i18n:check
bun run typecheck
bun test --isolate \
  packages/shared/src/providers/cn-hk-providers.test.ts \
  packages/shared/src/portfolio-risk/service.test.ts \
  packages/ui/src/components/research/ResearchMarketWorkspace.test.tsx \
  packages/ui/src/components/events/EventsView.test.tsx \
  packages/ui/src/components/portfolio/PortfolioRiskPanel.test.tsx \
  packages/ui/src/components/workspace/FinancialsView.test.tsx
bun run eval:smoke
bun run build
bun run dev
```

---

## Upstream Attribution & License Notice

- Built on top of **[helsome/folio](https://github.com/helsome/folio)** (baseline commit `e42e927`). Full credit to the upstream author for the Electron shell, `AgentKernel`, Deep Research orchestration, and core UI grammar.
- As of cloning, upstream `helsome/folio` **does not include a `LICENSE` file**. Accordingly, this repository **does not fabricate an MIT or other open-source license over upstream code** and is published strictly for personal portfolio demonstration and learning. Please contact the upstream author before any commercial use or redistribution.
- **Read-only research & decision support**: No order placement or live trading capabilities exist. Public market feeds are unofficial/delayed and clearly labeled; nothing here constitutes investment advice.
