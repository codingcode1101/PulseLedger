<div align="center">

# PulseLedger

**本地优先的港 / A / 美跨市场 AI 投资研究与财务账本工作台 — 免 CLI 双源行情、多期三表账本、5 年均值估值基准、券商目标价去重与 HHI 组合风控。**

[![TypeScript](https://img.shields.io/badge/TypeScript-5.6-3178C6?logo=typescript&logoColor=white)](./tsconfig.json)
[![Electron](https://img.shields.io/badge/Electron-Desktop-47848F?logo=electron&logoColor=white)](./apps/electron)
[![Bun](https://img.shields.io/badge/Runtime-Bun%201.5-fbf0df?logo=bun&logoColor=000)](./package.json)
[![i18n](https://img.shields.io/badge/i18n-1652%20keys%20parity-10B981)](./scripts/i18n-check.ts)
[![Eval Smoke](https://img.shields.io/badge/eval%20smoke-15%2F15%20(100%25)-brightgreen)](./scripts/eval)

基于开源项目 [helsome/folio](https://github.com/helsome/folio)（`e42e927`）深度二次开发 · 5 个工程提交 · **55 个文件变更（+8,280 / −270 行）**

<br/>

[![Live Interactive Showcase](https://img.shields.io/badge/🚀_Live_Showcase-在线交互工作台与架构展示站_(免安装免登录)-0284c7?style=for-the-badge)](https://pulseledger-leo.pages.dev/)

**👉 [点击直达在线交互展示站：https://pulseledger-leo.pages.dev/](https://pulseledger-leo.pages.dev/)**  
<sub>免安装、免 API Key、免装长桥 CLI，直接在浏览器内体验 **三表多期账本**、**5 年年报均值与 bps 偏离度表**、**机构目标价去重模拟器**、**港/A 股真实财报与分红日历** 以及 **HHI 集中度与等效持仓风控面板**（源码见 <a href="./showcase"><code>./showcase</code></a>）</sub>

<br/>

[![PulseLedger Live Demo Preview](./docs/demo/pulseledger-preview.gif)](https://github.com/codingcode1101/PulseLedger/raw/main/docs/demo/pulseledger-demo.mp4)

<sub>点击上方预览动图查看/下载完整 1080p 50s 演示视频（含环境音，`docs/demo/pulseledger-demo.mp4`）</sub>

</div>

---

## 为什么做 PulseLedger？

原版 `folio` 的桌面端沙箱与研究闭环很扎实，但在国内个人投资者与无长桥 CLI 的 Windows 环境下存在三类硬断点：

1. **港 / A 股数据强依赖外部 CLI**：未安装或未登录 `longbridge` CLI 时，财报、新闻、机构评级、财经日历与资金流全部断链；且原路由器未按市场代码预筛，查 `600519.SH` 会误打到美股专用源并触发熔断。
2. **关键研究指标与设计稿存在高优缺口**：缺少多期三大财务报表（`IS / BS / CF`）账本、`当前值 vs 5 年均值 + 偏离度` 估值基准表、机构目标价与隐含回报率、事件影响分级与倒计时，以及 HHI 等效持仓风控解读。
3. **跨平台体验与数据诚实度缺陷**：Windows `cmd.exe` 下缺失 CLI 会透出 GBK 乱码；多期累计 EPS 若与年报混算均值会严重失真；券商研报列表若不去重会导致同一机构多次发报重复计权。

**PulseLedger** 围绕 **「免 CLI 双源可用 + 机构级数据口径 + 诚实降级不编造」** 完成端到端闭环：

```text
  [1. 多市场智能路由]  inferInputMarket (SH/SZ/HK/US + symbols[]) → 跳过不匹配源、不误触发熔断
           │
           ▼
  [2. 免 CLI 双源层]   Eastmoney 主源 (10 项能力) + Tencent Finance 备源 (6 项能力) · GB18030 解码
           │
           ▼
  [3. 金融口径校准]    手→股换算 · UTC+08:00 时点锚定 · 5Y 年报均值/bps · 一机构一票目标价去重
           │
           ▼
  [4. 可信研究 UI]     三表多期账本 · 目标价/隐含空间 · 核验来源计数 · 事件敞口监控 · HHI 等效持仓
```

---

## 核心工程实证（全部可复现）

| 维度 / 指标 | 实测结果 | 验证方式与代码证据 |
| :--- | :--- | :--- |
| **东财免 CLI 核心能力** | **10 项**（行情、K 线、分时、概况、估值、资金流、新闻公告、三表财报、机构评级目标价、财报/分红日历） | `packages/shared/src/providers/eastmoney/` |
| **腾讯财经免 CLI 备源** | **6 项**（含 `UTF-8 fatal → GB18030` 解码与累计成交量差分还原） | `packages/shared/src/providers/tencent/` |
| **中英双语 i18n 一致性** | **`1,652 keys ≡ 1,652 keys`（0 issues）** | `bun run i18n:check` |
| **全仓 TypeScript 类型检查** | **5 / 5 子包全部 `exit 0`**（`core / i18n / shared / ui / electron`） | `bun run typecheck` |
| **Agent 烟雾评测集** | **`15 / 15` 通过（`passRate = 1.00`，`compositeScore = 0.768`）** | `bun run eval:smoke` |
| **核心模块单元测试** | 港/A 股双源 + 路由血缘 + 三表账本 + 基准表 + 事件页 + HHI 风控 **全部通过（0 fail）** | `bun test --isolate ...` |
| **Electron 1440×900 实机验收** | **9 张真实运行截图**（覆盖 `600519.SH`、`0700.HK`、免 CLI 连接矩阵、手动组合风控） | `docs/screenshots/pulseledger/` |

---

## 实机运行截图（Windows Electron · 无长桥 CLI）

### 1. 免 CLI 港 / A 股机构评级与一致目标价

<p align="center">
  <img src="docs/screenshots/pulseledger/07-ratings-hk-0700.png" alt="腾讯控股 0700.HK 东财免 CLI 真实机构评级与港币一致目标价" width="49%" />
  <img src="docs/screenshots/pulseledger/08-ratings-cn-600519.png" alt="贵州茅台 600519.SH 东财免 CLI 真实 A 股券商目标价与隐含空间" width="49%" />
</p>

<p align="center">
  <em>左：0700.HK 腾讯控股实时拉取机构评级「强力买入」、一致目标价 HK$566.08（区间 HK$420.00–HK$733.00）。右：600519.SH 贵州茅台按机构去重后得出一致目标价 ¥1,663.48、潜在回报 +8.62%。</em>
</p>

### 2. 三大财务报表多期账本 & 5 年年报均值估值基准表

<p align="center">
  <img src="docs/screenshots/pulseledger/01-financials-cn.png" alt="贵州茅台三大财务报表多期账本与核心比率" width="49%" />
  <img src="docs/screenshots/pulseledger/02-financials-hk.png" alt="腾讯控股港股资产负债表与核心比率" width="49%" />
</p>

<p align="center">
  <img src="docs/screenshots/pulseledger/04-valuation-5y-benchmark.png" alt="贵州茅台核心指标与 5 年年报均值偏离度基准表" width="90%" />
</p>

<p align="center">
  <em>利润率/ROE/营收同比按基点（bps）展示偏离度；仅在全财年（annual）口径下计算 EPS 均值，杜绝单季累计季节性失真；无历史序列的 P/E、P/B、股息率诚实保持「—」。</em>
</p>

### 3. 真实港 / A 股财报预约披露与除权派息日历

<p align="center">
  <img src="docs/screenshots/pulseledger/09-events-live-cn-hk.png" alt="免 CLI 东财真实港 A 股分红除权与年报预约披露日历" width="49%" />
  <img src="docs/screenshots/pulseledger/05-events-impact-demo.png" alt="无数据降级时带示例数据徽标的事件分级倒计时与敞口监控" width="49%" />
</p>

<p align="center">
  <em>左：无长桥 CLI 下实时拉取港/A 股分红除权与年报预约披露，「示例数据」徽标自动消失，右侧精准高亮手动持仓中的招商银行与贵州茅台年报披露日。右：接口不可用时自动降级并明确挂载「示例数据」徽标。</em>
</p>

### 4. HHI 组合风控 & 免 CLI 双源连接矩阵

<p align="center">
  <img src="docs/screenshots/pulseledger/06-portfolio-hhi-risk.png" alt="A 股手动组合赫芬达尔分级与等效持仓风控面板" width="49%" />
  <img src="docs/screenshots/pulseledger/03-connections-matrix.png" alt="连接中心：东财与腾讯免 CLI 双源能力矩阵" width="49%" />
</p>

<p align="center">
  <em>左：手动导入 4 只 A 股持仓后自动穿透东财实时行情与 K 线计算集中度（HHI = 0.35 · 集中，等效持仓数 1/HHI = 2.9 只）。右：设置中心原生管理免密钥东财与腾讯双源，支持分市场探针测活。</em>
</p>

---

## 相比上游 `helsome/folio` 的 5 个二开提交

| Commit | 核心变更 |
| :--- | :--- |
| `faf96c9` | 新增东财与腾讯港/A 股免 CLI 双数据源；补齐多市场预筛路由（`inferInputMarket`）、熔断器 `releaseProbe()` 与全链路真实 `provenance` 血缘；扩展自选股与 `⌘K` 中文/数字代码搜索 |
| `3f4bc08` | 补齐港/A 股三表财报（`company.financials`）与双源新闻公告（`research.news`），打通对比、筛选与深度研究 |
| `9afbc3b` | 打通 `market:getFinancialReport` IPC，将证券工作台财报页升级为多期三表（`IS / BS / CF`）账本与 4 格核心快照条；修复 Windows `cmd.exe` 缺失 CLI 的 GBK 乱码提示 |
| `b59315d` | 补齐 `design-comparison.md` #1–#4 高优 UI 模块：5 年年报均值与 `bps/%` 基准表、机构目标价/隐含空间与已核验来源计数、事件影响分级/倒计时/敞口侧栏、组合 HHI 分级与等效持仓数（`1/HHI`） |
| `0b7053a` | 补齐东财港/A 股免 CLI `company.ratings`（一机构一票目标价去重）与 `research.events`（A 股年报预约披露 + 港/A 股除权派息日历），事件页新增「全部 / 财报披露 / 分红除权」筛选与真实持仓联动 |

---

## 快速开始

### 环境要求
- [Bun](https://bun.sh/) `>= 1.1`（本项目在 **Bun 1.5.0 / Windows 11** 完整验证）
- Node.js `>= 20`（用于 Electron E2E / 截图脚本）

### 安装、校验与运行

```bash
git clone https://github.com/codingcode1101/PulseLedger.git
cd PulseLedger
bun install

# 1. 中英双语键位校验 + 全仓类型检查
bun run i18n:check
bun run typecheck

# 2. 运行核心单测（建议使用 --isolate 隔离模块状态）
bun test --isolate \
  packages/shared/src/providers/cn-hk-providers.test.ts \
  packages/shared/src/portfolio-risk/service.test.ts \
  packages/ui/src/components/research/ResearchMarketWorkspace.test.tsx \
  packages/ui/src/components/events/EventsView.test.tsx \
  packages/ui/src/components/portfolio/PortfolioRiskPanel.test.tsx \
  packages/ui/src/components/workspace/FinancialsView.test.tsx

# 3. Agent 评测烟雾集 & 生产包构建
bun run eval:smoke
bun run build

# 4. 启动桌面端开发模式
bun run dev
```

---

## 作品集系列项目

- **[LocalMind](https://github.com/codingcode1101/LocalMind)**（[在线展示](https://localmind-leo.pages.dev/)）— AI 原生本地生活高并发全栈平台（Spring Boot 3.5 + RabbitMQ + MySQL 锁压测 + Spring AI + Vue 3 + Langfuse v4）
- **[KiteCode](https://github.com/codingcode1101/KiteCode)**（[在线展示](https://kitecode-leo.pages.dev/)）— 可控可观测的终端 Coding Agent Harness（分级门禁 + 429 退避 + `/undo` 快照回滚 + OTLP + 7/7 离线评测）
- **PulseLedger**（本仓库 · [在线展示](https://pulseledger-leo.pages.dev/)）— 本地优先跨市场 AI 投资研究与财务账本工作台（Electron + TypeScript + 免 CLI 港/A 股双数据源 + 金融口径校准 + HHI 风控）

---

## 上游致谢与许可说明（重要）

- 本项目基于开源仓库 **[helsome/folio](https://github.com/helsome/folio)**（基线提交 `e42e927`）进行二次开发与作品集增强，原桌面端框架、AgentKernel、深度研究编排与设计体系归上游原作者所有，在此致谢。
- 截至克隆与整理时，上游仓库 `helsome/folio` **未包含 `LICENSE` 文件**；因此本仓库**不为上游基础代码擅自声明 MIT 等开源协议**，仅用于个人作品集展示、学习与技术交流。如需商用或再分发，请先联系上游作者确认授权。
- 本项目为**只读研究与决策支持工具**，不包含任何实盘下单/交易能力；所有展示行情与券商评级来自公开非官方延迟接口（界面明确标注 `delayed` / `示例数据`），不构成任何投资建议。
