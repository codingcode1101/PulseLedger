// PulseLedger Interactive Showcase — Pure static snapshot grounded in real
// Windows Electron runs (no external network requests, no API key required).

const SNAPSHOTS = {
  '600519.SH': {
    name: '贵州茅台',
    currency: 'CNY',
    prefix: '¥',
    price: 1531.49,
    change: '+4.74 (+0.31%)',
    positive: true,
    updated: '2026-12-25 16:11 CST · Eastmoney (Delayed)',
    rating: '强力买入',
    benchmarks: {
      af: {
        avgHeader: '5 年均值',
        note: '年报口径（FY 2021–FY 2025）：所有利润率与同比增速均按基点（bps）计算偏离度；P/E、P/B 与股息率因东财无历史估值序列诚实保留「—」。',
        rows: [
          { label: '市盈率 P/E (TTM)', cur: '23.30x', avg: '—', delta: '—', tone: '' },
          { label: '市净率 P/B', cur: '8.00x', avg: '—', delta: '—', tone: '' },
          { label: '销售毛利率 (FY 2025)', cur: '91.18%', avg: '91.70%', delta: '-52 bps', tone: 'neg' },
          { label: '销售净利率 (FY 2025)', cur: '50.53%', avg: '52.09%', delta: '-156 bps', tone: 'neg' },
          { label: '净资产收益率 ROE (FY 2025)', cur: '32.53%', avg: '32.58%', delta: '-5 bps', tone: 'neg' },
          { label: '营收同比增速 (FY 2025)', cur: '-1.20%', avg: '+12.15%', delta: '-1335 bps', tone: 'neg' },
          { label: '基本每股收益 EPS (FY 2025)', cur: '65.66', avg: '57.10', delta: '+15.0%', tone: 'pos' },
          { label: '股息率', cur: '3.50%', avg: '—', delta: '—', tone: '' },
        ],
      },
      qf: {
        avgHeader: '近 5 期均值',
        note: '报告期口径（含 Q1/H1/Q3/FY 累计口径）：为避免将 3 个月累计 EPS 与 12 个月全年 EPS 混算均值造成季节性失真，EPS 自动禁用跨期均值对比并显示「—」。',
        rows: [
          { label: '市盈率 P/E (TTM)', cur: '23.30x', avg: '—', delta: '—', tone: '' },
          { label: '销售毛利率 (最新期)', cur: '91.18%', avg: '91.32%', delta: '-14 bps', tone: 'neg' },
          { label: '销售净利率 (最新期)', cur: '50.53%', avg: '51.18%', delta: '-65 bps', tone: 'neg' },
          { label: '净资产收益率 ROE (YTD)', cur: '32.53%', avg: '24.80%', delta: '—', tone: '' },
          { label: '基本每股收益 EPS (YTD)', cur: '65.66', avg: '— (防季节性失真)', delta: '—', tone: '' },
        ],
      },
    },
    reports: [
      { org: '群益证券', date: '2026-11-02', rating: '增持', target: 1610.0 },
      { org: '群益证券', date: '2026-08-18', rating: '持有', target: 1430.0 },
      { org: '群益证券', date: '2026-07-20', rating: '持有', target: 1430.0 },
      { org: '群益证券', date: '2026-04-28', rating: '持有', target: 1525.0 },
      { org: '东兴证券', date: '2026-04-01', rating: '买入', target: 1716.95 },
    ],
  },
  '0700.HK': {
    name: '腾讯控股',
    currency: 'HKD',
    prefix: 'HK$',
    price: 359.0,
    change: '-1.60 (-0.44%)',
    positive: false,
    updated: '2026-12-24 12:08 CST · Eastmoney (Delayed)',
    rating: '强力买入',
    benchmarks: {
      af: {
        avgHeader: '5 年均值',
        note: '港股数据源 RPT_HKF10_FN_MAININDICATOR 一次拉取横向三表与盈利比率；此处仅展示实机探测已核验字段，未在本快照采样的指标诚实保留「—」。',
        rows: [
          { label: '最新港币股价', cur: 'HK$359.00', avg: '—', delta: '—', tone: '' },
          { label: '机构一致目标价', cur: 'HK$566.08', avg: '—', delta: '+57.68%', tone: 'pos' },
          { label: '目标价区间 (最低 / 最高)', cur: 'HK$420.00 – HK$733.00', avg: '—', delta: '—', tone: '' },
          { label: 'P/E · P/B · 股息率历史序列', cur: '—', avg: '—', delta: '—', tone: '' },
        ],
      },
      qf: {
        avgHeader: '近 5 期均值',
        note: '报告期口径下，累计每股收益指标自动禁用跨期平均以防季节性失真；未在本快照采样的比率诚实保留「—」。',
        rows: [
          { label: '最新港币股价', cur: 'HK$359.00', avg: '—', delta: '—', tone: '' },
          { label: '机构一致目标价', cur: 'HK$566.08', avg: '—', delta: '+57.68%', tone: 'pos' },
          { label: '基本每股收益 EPS (YTD)', cur: '—', avg: '— (防季节性失真)', delta: '—', tone: '' },
        ],
      },
    },
    reports: [
      { org: '交银国际', date: '2026-11-25', rating: '买入', target: 488.0 },
      { org: '华兴证券', date: '2026-11-24', rating: '买入', target: 600.0 },
      { org: '国盛证券', date: '2026-11-23', rating: '买入', target: 615.0 },
      { org: '国海证券', date: '2026-11-23', rating: '买入', target: 539.0 },
      { org: '国投证券(香港)', date: '2026-11-23', rating: '买入', target: 549.7 },
    ],
  },
};

const CALENDAR_EVENTS = [
  {
    id: 'cn-div-002507',
    date: '2026-12-28',
    time: '09:30+08:00',
    type: 'dividend',
    typeLabel: '分红除权',
    impact: 'medium',
    symbol: '002507.SZ',
    title: '涪陵榨菜 · 除权除息',
    desc: '10派2.00元 · 股息率 1.63% · 股权登记日 2026-12-25',
    held: false,
  },
  {
    id: 'cn-div-000596',
    date: '2026-12-28',
    time: '09:30+08:00',
    type: 'dividend',
    typeLabel: '分红除权',
    impact: 'medium',
    symbol: '000596.SZ',
    title: '古井贡酒 · 除权除息',
    desc: '10派10.00元 · 股息率 0.96% · 股权登记日 2026-12-25',
    held: false,
  },
  {
    id: 'hk-div-9888',
    date: '2026-12-29',
    time: '09:30+08:00',
    type: 'dividend',
    typeLabel: '分红除权',
    impact: 'medium',
    symbol: '9888.HK',
    title: '百度集团-W · 特别分配除净',
    desc: '每股派美元 0.055 元 · 派息日 2027-01-29（09888.HK 已归一为 9888.HK）',
    held: false,
  },
  {
    id: 'cn-rpt-600036',
    date: '2027-03-26',
    time: '18:00+08:00',
    type: 'report',
    typeLabel: '财报披露',
    impact: 'high',
    symbol: '600036.SH',
    title: '招商银行 · 2026年年报预约披露',
    desc: '上交所主板预约披露（预计盘后发布）',
    held: true,
  },
  {
    id: 'cn-rpt-600519',
    date: '2027-04-26',
    time: '18:00+08:00',
    type: 'report',
    typeLabel: '财报披露',
    impact: 'high',
    symbol: '600519.SH',
    title: '贵州茅台 · 2026年年报预约披露',
    desc: '上交所主板预约披露（预计盘后发布）',
    held: true,
  },
];

const INITIAL_HOLDINGS = [
  { symbol: '600519.SH', name: '贵州茅台', value: 153149 },
  { symbol: '300750.SZ', name: '宁德时代', value: 72240 },
  { symbol: '600036.SH', name: '招商银行', value: 66135 },
  { symbol: '002594.SZ', name: '比亚迪', value: 19422 },
];

const state = {
  symbol: '600519.SH',
  cadence: 'af',
  dedup: true,
  eventFilter: 'all',
  routerSymbol: '600519.SH',
  inject503: false,
  holdings: INITIAL_HOLDINGS.map((h) => ({ ...h })),
};

const fmtMoney = (val, prefix) =>
  `${prefix}${val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function computeTargetStats(reports, dedup) {
  const active = new Set();
  if (dedup) {
    const seen = new Set();
    for (const r of reports) {
      if (!seen.has(r.org)) {
        seen.add(r.org);
        active.add(r);
      }
    }
  } else {
    reports.forEach((r) => active.add(r));
  }
  const used = [...active];
  const avg = used.reduce((s, r) => s + r.target, 0) / used.length;
  const min = Math.min(...used.map((r) => r.target));
  const max = Math.max(...used.map((r) => r.target));
  return { active, count: used.length, avg, min, max };
}

function renderResearch() {
  const snap = SNAPSHOTS[state.symbol];
  const stats = computeTargetStats(snap.reports, state.dedup);
  const upside = ((stats.avg - snap.price) / snap.price) * 100;

  document.getElementById('asset-hero').innerHTML = `
    <div class="asset-id">
      <strong>${state.symbol}</strong><span>${snap.name}</span>
      <div class="asset-sub">${snap.updated}</div>
    </div>
    <div class="hero-stat">
      <span>最新价</span>
      <strong>${fmtMoney(snap.price, snap.prefix)}</strong>
    </div>
    <div class="hero-stat">
      <span>涨跌</span>
      <strong class="${snap.positive ? 'pos' : 'neg'}">${snap.change}</strong>
    </div>
    <div class="hero-stat">
      <span>机构评级</span>
      <strong>${snap.rating}</strong>
    </div>
    <div class="hero-stat">
      <span>一致目标价 / 空间</span>
      <strong class="${upside >= 0 ? 'pos' : 'neg'}">${fmtMoney(stats.avg, snap.prefix)} (${upside >= 0 ? '+' : ''}${upside.toFixed(2)}%)</strong>
    </div>
  `;

  const bm = snap.benchmarks[state.cadence];
  document.getElementById('benchmark-container').innerHTML = `
    <table class="table">
      <thead>
        <tr>
          <th>指标</th>
          <th class="num">当前值</th>
          <th class="num">${bm.avgHeader}</th>
          <th class="num">偏离度</th>
        </tr>
      </thead>
      <tbody>
        ${bm.rows
          .map(
            (r) => `
          <tr>
            <td>${r.label}</td>
            <td class="num"><strong>${r.cur}</strong></td>
            <td class="num">${r.avg}</td>
            <td class="num ${r.tone}">${r.delta}</td>
          </tr>`
          )
          .join('')}
      </tbody>
    </table>
  `;
  document.getElementById('benchmark-note').textContent = bm.note;

  document.getElementById('target-summary').innerHTML = `
    <div><span>纳入统计样本</span><strong>${stats.count} 条${state.dedup ? '（去重）' : '（含重复）'}</strong></div>
    <div><span>均值目标价</span><strong>${fmtMoney(stats.avg, snap.prefix)}</strong></div>
    <div><span>区间</span><strong>${fmtMoney(stats.min, snap.prefix)} – ${fmtMoney(stats.max, snap.prefix)}</strong></div>
  `;

  document.getElementById('broker-table-wrap').innerHTML = `
    <table class="table">
      <thead>
        <tr>
          <th>机构</th>
          <th>日期</th>
          <th>评级</th>
          <th class="num">目标价</th>
          <th>状态</th>
        </tr>
      </thead>
      <tbody>
        ${snap.reports
          .map((r) => {
            const kept = stats.active.has(r);
            return `
            <tr class="${kept ? '' : 'superseded'}">
              <td>${r.org}</td>
              <td class="tnum">${r.date}</td>
              <td>${r.rating}</td>
              <td class="num">${fmtMoney(r.target, snap.prefix)}</td>
              <td>${kept ? '计入' : '已替代'}</td>
            </tr>`;
          })
          .join('')}
      </tbody>
    </table>
  `;
}

function renderCalendar() {
  const filtered = CALENDAR_EVENTS.filter((e) =>
    state.eventFilter === 'all' ? true : e.type === state.eventFilter
  );
  document.getElementById('cal-count').textContent = `${filtered.length} 项`;
  document.getElementById('calendar-list').innerHTML = filtered
    .map(
      (e) => `
    <div class="cal-row ${e.held ? 'held' : ''}">
      <div class="cal-date">
        <strong>${e.date}</strong>
        <span>${e.time}</span>
      </div>
      <div>
        <div class="cal-tags">
          <span class="tag ${e.impact === 'high' ? 'tag-high' : ''}">${e.impact === 'high' ? '高影响' : '中等'}</span>
          <span class="tag tag-type">${e.typeLabel}</span>
          <span class="tag tnum">${e.symbol}</span>
          ${e.held ? '<span class="tag tag-held">持仓命中</span>' : ''}
        </div>
        <h4>${e.title}</h4>
        <p>${e.desc}</p>
      </div>
    </div>`
    )
    .join('');

  const held = CALENDAR_EVENTS.filter((e) => e.held);
  document.getElementById('exposure-list').innerHTML = held
    .map(
      (e) => `
    <div class="exp-card">
      <div><strong>${e.symbol}</strong> · <span class="tag tag-held">持仓</span></div>
      <div style="margin-top:3px">${e.title}</div>
      <div class="tnum" style="margin-top:2px;color:var(--ink-subtle);font-size:11px">${e.date} ${e.time}</div>
    </div>`
    )
    .join('');
}

function renderRouterTrace() {
  const sym = state.routerSymbol;
  const isUs = sym.endsWith('.US');
  const market = isUs ? 'US' : sym.endsWith('.HK') ? 'HK' : 'CN';
  const steps = [
    `<div class="trace-step"><strong>Step 1 · inferInputMarket({ symbol: "${sym}" })</strong><br/>推断市场：<code>${market}</code>（无猜 bare ticker）</div>`,
  ];

  if (isUs) {
    steps.push(
      `<div class="trace-step skip"><strong>Step 2 · 跳过 Eastmoney / Tencent</strong><br/>声明市场为 <code>[CN, HK]</code>，不匹配 <code>US</code> → 直接预筛排除，不发请求、不触发熔断。</div>`,
      `<div class="trace-step ok"><strong>Step 3 · 命中 Yahoo Finance / Massive</strong><br/>真实血缘：<code>provenance.provider = "yahoo"</code>（<code>delayed: true</code>）。</div>`
    );
  } else {
    steps.push(
      `<div class="trace-step skip"><strong>Step 2 · 跳过 Massive / Yahoo</strong><br/>声明市场为 <code>[US]</code>，不匹配 <code>${market}</code> → 不误触美股熔断器。</div>`
    );
    if (state.inject503) {
      steps.push(
        `<div class="trace-step err"><strong>Step 3 · Eastmoney 失败（注入 503）</strong><br/>记录 <code>failoverTrail: [{ providerId: "eastmoney", code: "UPSTREAM_ERROR" }]</code></div>`,
        `<div class="trace-step ok"><strong>Step 4 · 自动 Failover → Tencent Finance</strong><br/>响应经 <code>UTF-8 fatal → GB18030</code> 解码；真实血缘：<code>provenance.provider = "tencent"</code>。</div>`
      );
    } else {
      steps.push(
        `<div class="trace-step ok"><strong>Step 3 · Eastmoney 主源命中</strong><br/>免 CLI / 免 API Key 直连；真实血缘：<code>provenance.provider = "eastmoney"</code>（<code>delayed: true</code>）。</div>`
      );
    }
  }

  document.getElementById('router-trace').innerHTML = steps.join('');
}

function renderHhi() {
  const total = state.holdings.reduce((s, h) => s + h.value, 0) || 1;
  const hhi = state.holdings.reduce((s, h) => {
    const w = h.value / total;
    return s + w * w;
  }, 0);
  const top1 = Math.max(...state.holdings.map((h) => h.value / total));
  const eff = hhi > 0 ? 1 / hhi : 0;
  const tier = hhi < 0.15 ? 'diversified' : hhi <= 0.25 ? 'moderate' : 'concentrated';
  const tierLabel = tier === 'diversified' ? '分散' : tier === 'moderate' ? '适中' : '集中';

  const badge = document.getElementById('hhi-tier-badge');
  badge.textContent = `HHI ${hhi.toFixed(2)} · ${tierLabel}`;
  badge.className = `tier-badge tier-${tier}`;

  document.getElementById('hhi-metrics').innerHTML = `
    <div class="hhi-metric"><span>最大持仓权重</span><strong>${(top1 * 100).toFixed(2)}%</strong></div>
    <div class="hhi-metric"><span>赫芬达尔指数</span><strong>${hhi.toFixed(3)}</strong></div>
    <div class="hhi-metric"><span>等效持仓数 (1/HHI)</span><strong>${eff.toFixed(1)}</strong></div>
  `;

  document.getElementById('hhi-sliders').innerHTML = state.holdings
    .map((h, i) => {
      const pct = ((h.value / total) * 100).toFixed(1);
      return `
      <div class="slider-row">
        <span><strong class="tnum">${h.symbol}</strong><br/><small style="color:var(--ink-subtle)">${h.name}</small></span>
        <input type="range" min="0" max="200000" step="1000" value="${h.value}" data-hidx="${i}" aria-label="${h.symbol} 市值" />
        <span class="tnum" style="text-align:right">${pct}%</span>
      </div>`;
    })
    .join('');

  document.querySelectorAll('#hhi-sliders input[type="range"]').forEach((input) => {
    input.addEventListener('input', (ev) => {
      const idx = Number(ev.target.dataset.hidx);
      state.holdings[idx].value = Number(ev.target.value);
      renderHhi();
    });
  });
}

// Wire navigation & controls
document.querySelectorAll('.nav-item').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.nav-item').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
  });
});

document.querySelectorAll('#symbol-switcher .seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#symbol-switcher .seg-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.symbol = btn.dataset.symbol;
    renderResearch();
  });
});

document.querySelectorAll('#cadence-switcher .seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#cadence-switcher .seg-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.cadence = btn.dataset.cadence;
    renderResearch();
  });
});

document.getElementById('toggle-dedup').addEventListener('change', (ev) => {
  state.dedup = ev.target.checked;
  renderResearch();
});

document.querySelectorAll('#event-filter .seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#event-filter .seg-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.eventFilter = btn.dataset.filter;
    renderCalendar();
  });
});

document.querySelectorAll('#router-symbol .seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#router-symbol .seg-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.routerSymbol = btn.dataset.rsym;
    renderRouterTrace();
  });
});

document.getElementById('toggle-em-503').addEventListener('change', (ev) => {
  state.inject503 = ev.target.checked;
  renderRouterTrace();
});

const archModal = document.getElementById('arch-modal');
document.getElementById('btn-arch').addEventListener('click', () => archModal.classList.remove('hidden'));
document.getElementById('btn-close-arch').addEventListener('click', () => archModal.classList.add('hidden'));
archModal.addEventListener('click', (ev) => {
  if (ev.target === archModal) archModal.classList.add('hidden');
});

renderResearch();
renderCalendar();
renderRouterTrace();
renderHhi();
