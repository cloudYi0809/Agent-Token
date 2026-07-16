// ===== 渲染层逻辑 =====
;(function() {
  const api = window.api;

const state = {
  period: '7d',
  customRange: null,
  currency: 'USD',
  chartMetric: 'tokens',
  config: null,
  dashboard: null,
  chart: null,
  miniMode: false,
  liveTimer: null,
  miniLoading: false,
  lastTokenCount: 0,
  theme: 'light'
};

const THEME_STORAGE_KEY = 'token-dashboard-theme';

function initialTheme() {
  const stored = localStorage.getItem(THEME_STORAGE_KEY);
  if (stored === 'light' || stored === 'dark') return stored;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function applyTheme(theme, persist = true) {
  state.theme = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = state.theme;
  document.documentElement.style.colorScheme = state.theme;
  if (persist) {
    localStorage.setItem(THEME_STORAGE_KEY, state.theme);
    api.setAppTheme(state.theme).catch(() => {});
  }

  const button = document.getElementById('theme-btn');
  if (button) {
    const target = state.theme === 'dark' ? '日间' : '夜间';
    button.title = `切换到${target}模式`;
    button.setAttribute('aria-label', `切换到${target}模式`);
    button.setAttribute('aria-pressed', String(state.theme === 'dark'));
  }

  if (state.dashboard) renderChart(state.dashboard);
}

function toggleTheme() {
  applyTheme(state.theme === 'dark' ? 'light' : 'dark');
}

function applyIslandState(visible) {
  const button = document.getElementById('island-btn');
  if (!button) return;
  button.classList.toggle('active', visible);
  button.setAttribute('aria-pressed', String(visible));
  button.title = visible ? '隐藏灵动岛' : '显示灵动岛';
  button.setAttribute('aria-label', button.title);
}

async function toggleIsland() {
  const visible = await api.getIslandVisible();
  applyIslandState(await api.setIslandVisible(!visible));
}

// ===== 工具函数 =====
function fmtNum(n) {
  if (n == null) return '0';
  if (n >= 100_000_000) return (n / 100_000_000).toFixed(2) + '亿';
  if (n >= 10_000) return (n / 10_000).toFixed(2) + '万';
  return Number(n).toLocaleString();
}
function fmtFull(n) { return Number(n || 0).toLocaleString(); }
function fmtMoney(amount, currency) {
  const unit = currency === 'CNY' ? '元' : '美元';
  if (!amount) return `0.00 ${unit}`;
  if (amount < 0.01) return `${amount.toFixed(4)} ${unit}`;
  return `${amount.toFixed(2)} ${unit}`;
}
function fmtTime(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  const pad = (x) => String(x).padStart(2, '0');
  return `${d.getMonth()+1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function fmtMom(ratio) {
  if (ratio == null) return { text: '—', cls: 'mom-flat' };
  if (ratio === 0) return { text: '持平', cls: 'mom-flat' };
  const pct = Math.abs(ratio * 100).toFixed(1);
  if (ratio > 0) return { text: `↑ ${pct}%`, cls: 'mom-up' };
  return { text: `↓ ${pct}%`, cls: 'mom-down' };
}

function toast(msg, isError = false) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = 'toast' + (isError ? ' error' : '');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add('hidden'), 2400);
}

// ===== 卡片渲染 =====
function renderCard(stat, prevStat) {
  const card = document.querySelector('.card[data-source="codex"]');

  const momRatio = prevStat ? (prevStat.totalTokens === 0 ? (stat.totalTokens > 0 ? 1 : 0) : (stat.totalTokens - prevStat.totalTokens) / prevStat.totalTokens) : null;
  const mom = fmtMom(momRatio);

  const modelEntries = Object.entries(stat.models || {}).sort((a, b) => b[1].totalTokens - a[1].totalTokens);
  const modelText = modelEntries.length === 0
    ? '—'
    : modelEntries.slice(0, 3).map(([m, s]) => `${m} · ${fmtNum(s.totalTokens)}`).join('   ');

  card.innerHTML = `
    <div class="card-header">
      <div class="card-title"><span class="dot dot-codex"></span>Codex</div>
      <div class="card-meta">
        <span class="card-mom ${mom.cls}">${mom.text}</span>
        <span class="card-badge">${stat.count} 次</span>
      </div>
    </div>
    <div class="card-total">${fmtNum(stat.totalTokens)}</div>
    <div class="card-cost">预估费用 <span class="amount">${fmtMoney(stat.cost, state.currency)}</span></div>
    <div class="token-breakdown">
      <div class="bd-item"><span class="bd-label">输入</span><span class="bd-value">${fmtNum(stat.inputTokens)}</span></div>
      <div class="bd-item"><span class="bd-label">输出</span><span class="bd-value">${fmtNum(stat.outputTokens)}</span></div>
      <div class="bd-item"><span class="bd-label">缓存</span><span class="bd-value">${fmtNum(stat.cachedTokens)}</span></div>
      <div class="bd-item"><span class="bd-label">推理</span><span class="bd-value">${fmtNum(stat.reasoningTokens)}</span></div>
    </div>
    <div class="models-row">${modelText}</div>
  `;
}

// ===== 图表渲染 =====
function renderChart(dashboard) {
  const canvas = document.getElementById('trend-chart');
  const emptyEl = document.getElementById('chart-empty');
  const trend = dashboard.trend || [];

  const hasData = trend.some(d => d.codex.tokens > 0);
  if (!hasData) {
    emptyEl.classList.remove('hidden');
    canvas.style.display = 'none';
    if (state.chart) { state.chart.destroy(); state.chart = null; }
    return;
  }
  emptyEl.classList.add('hidden');
  canvas.style.display = '';

  if (typeof Chart === 'undefined') {
    emptyEl.textContent = '图表库加载失败';
    emptyEl.classList.remove('hidden');
    canvas.style.display = 'none';
    return;
  }

  const labels = trend.map(d => {
    const dt = new Date(d.date);
    return state.period === 'today' ? `${dt.getHours()}:00` : `${dt.getMonth()+1}/${dt.getDate()}`;
  });
  const metric = state.chartMetric;
  const codexData = trend.map(d => metric === 'tokens' ? d.codex.tokens : d.codex.cost);

  const isDark = state.theme === 'dark';
  const gridColor = isDark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.06)';
  const textColor = isDark ? '#dcdfe8' : '#6e6e73';

  if (state.chart) state.chart.destroy();
  state.chart = new Chart(canvas, {
    type: 'line',
    data: {
      labels,
      datasets: [
        {
          label: 'Codex',
          data: codexData,
          borderColor: '#10a37f',
          backgroundColor: 'rgba(16,163,127,0.12)',
          fill: true, tension: 0.35, borderWidth: 2, pointRadius: 0, pointHoverRadius: 4
        }
      ]
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: true, position: 'top', align: 'end', labels: { boxWidth: 8, boxHeight: 8, font: { size: 11 }, color: textColor } },
        tooltip: {
          callbacks: {
            label: (ctx) => {
              const v = ctx.parsed.y;
              if (metric === 'cost') return `${ctx.dataset.label}: ${fmtMoney(v, state.currency)}`;
              return `${ctx.dataset.label}: ${fmtFull(v)}`;
            }
          }
        }
      },
      scales: {
        x: { grid: { color: gridColor, drawBorder: false }, ticks: { color: textColor, font: { size: 10 } } },
        y: { grid: { color: gridColor, drawBorder: false }, ticks: { color: textColor, font: { size: 10 }, callback: (v) => metric === 'tokens' ? fmtNum(v) : fmtMoney(v, state.currency) } }
      }
    }
  });
}

// ===== 状态栏 =====
function renderStatus(dashboard, refreshStats) {
  const lastEl = document.getElementById('last-updated');
  const statsEl = document.getElementById('parse-stats');
  if (refreshStats?.lastUpdated) {
    lastEl.textContent = `最后更新 ${fmtTime(refreshStats.lastUpdated)}`;
    document.getElementById('brand-updated').textContent = `刷新 ${new Date(refreshStats.lastUpdated).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`;
  } else {
    lastEl.textContent = '尚未刷新';
  }
  if (refreshStats) {
    const c = refreshStats.codex || {};
    const parts = [];
    if (c.parsedFiles != null) parts.push(`Codex: ${c.parsedFiles} 个数据源 / ${c.sessionCount || 0} 个会话`);
    parts.push(`共 ${refreshStats.totalRecords || 0} 条记录(新增 ${refreshStats.newRecords || 0})`);
    statsEl.textContent = parts.join('  ·  ');
  }
}

function renderHeatmap(days, targetId, totalId) {
  const root = document.getElementById(targetId);
  if (!root) return;
  const entries = (days || []).map(day => {
    const parts = String(day.date || '').slice(0, 10).split('-').map(Number);
    return {
      date: parts.length === 3 ? new Date(parts[0], parts[1] - 1, parts[2]) : new Date(day.date),
      value: day.codex?.tokens || 0
    };
  }).filter(entry => !Number.isNaN(entry.date.getTime()));
  const values = entries.map(entry => entry.value);
  const nonZero = values.filter(Boolean).sort((a, b) => a - b);
  const upper = nonZero.length ? nonZero[Math.max(0, Math.floor(nonZero.length * 0.8) - 1)] : 1;
  const startOffset = entries.length ? entries[0].date.getDay() : 0;
  const calendar = [...Array(startOffset).fill(null), ...entries];
  while (calendar.length % 7) calendar.push(null);
  const weekCount = Math.max(1, calendar.length / 7);

  const monthColumns = new Map();
  entries.forEach((entry, index) => {
    const monthKey = `${entry.date.getFullYear()}-${entry.date.getMonth()}`;
    if (!monthColumns.has(monthKey)) {
      monthColumns.set(monthKey, {
        label: entry.date.toLocaleDateString('zh-CN', { month: 'short' }),
        column: Math.floor((startOffset + index) / 7) + 1
      });
    }
  });

  const cells = calendar.map(entry => {
    if (!entry) return '<i class="heat-cell placeholder" aria-hidden="true"></i>';
    const level = entry.value === 0 ? 0 : Math.max(1, Math.min(4, Math.ceil((entry.value / Math.max(upper, 1)) * 4)));
    const date = entry.date.toLocaleDateString('zh-CN');
    return `<i class="heat-cell level-${level}" title="${date} · ${fmtFull(entry.value)} Token" aria-label="${date}，${fmtFull(entry.value)} Token"></i>`;
  }).join('');
  const months = [...monthColumns.values()].map(month =>
    `<span style="grid-column:${month.column}">${month.label}</span>`
  ).join('');
  const dateRange = entries.length
    ? `${entries[0].date.toLocaleDateString('zh-CN', { month: 'short', day: 'numeric' })} – ${entries[entries.length - 1].date.toLocaleDateString('zh-CN', { month: 'short', day: 'numeric' })}`
    : '暂无记录';

  root.style.setProperty('--gh-weeks', weekCount);
  root.setAttribute('role', 'img');
  root.setAttribute('aria-label', `过去一年 Token 用量日历，${dateRange}`);
  root.innerHTML = `
    <div class="gh-months">${months}</div>
    <div class="gh-calendar-body">
      <div class="gh-weekdays" aria-hidden="true"><span style="grid-row:2">周一</span><span style="grid-row:4">周三</span><span style="grid-row:6">周五</span></div>
      <div class="gh-grid">${cells}</div>
    </div>
    <div class="gh-footer"><span>${dateRange}</span><span class="gh-legend"><b>少</b><i class="level-0"></i><i class="level-1"></i><i class="level-2"></i><i class="level-3"></i><i class="level-4"></i><b>多</b></span></div>`;
  const total = values.reduce((sum, value) => sum + value, 0);
  const label = document.getElementById(totalId);
  if (label) label.textContent = `合计 ${fmtNum(total)}`;
}

function getQuotaWindows(rateLimits) {
  const candidates = [rateLimits?.primary, rateLimits?.secondary].filter(Boolean);
  return {
    short: candidates.find(item => Number(item.windowMinutes || 0) > 0 && Number(item.windowMinutes) < 1440) || null,
    long: candidates.find(item => Number(item.windowMinutes || 0) >= 1440) || null
  };
}

function formatQuotaWindow(minutes) {
  if (!minutes) return 'Codex 额度';
  if (minutes <= 60) return `${minutes} 分钟额度`;
  if (minutes < 1440) return `${Math.round(minutes / 60)} 小时额度`;
  return `${Math.round(minutes / 1440)} 天额度`;
}

function formatReset(quota) {
  if (quota?.resetAfterSeconds == null) return '';
  const mins = Math.max(0, Math.ceil(quota.resetAfterSeconds / 60));
  if (mins >= 1440) return `${Math.floor(mins / 1440)}天后重置`;
  if (mins >= 60) return `${Math.floor(mins / 60)}时${mins % 60}分后重置`;
  return `${mins}分后重置`;
}

function renderDashboardQuota(prefix, quota, fallbackLabel, fallbackDetail) {
  const ring = document.getElementById(`dashboard-quota-${prefix}-ring`);
  const value = document.getElementById(`dashboard-quota-${prefix}-value`);
  const windowLabel = document.getElementById(`dashboard-quota-${prefix}-window`);
  const reset = document.getElementById(`dashboard-quota-${prefix}-reset`);
  const detail = document.getElementById(`dashboard-quota-${prefix}-usage`);
  if (!ring || !value || !windowLabel || !reset || !detail) return;

  ring.classList.remove('low', 'mid', 'unavailable');
  windowLabel.textContent = quota ? formatQuotaWindow(quota.windowMinutes) : `${fallbackLabel}额度`;
  detail.textContent = fallbackDetail;

  if (!quota) {
    ring.style.setProperty('--quota-value', '0%');
    ring.classList.add('unavailable');
    ring.setAttribute('aria-label', `${fallbackLabel}额度暂不可用，${fallbackDetail}`);
    value.textContent = '—';
    reset.textContent = '额度数据待更新';
    return;
  }

  const remaining = Math.max(0, Math.min(100, Math.round(Number(quota.remainingPercent) || 0)));
  ring.style.setProperty('--quota-value', `${remaining}%`);
  ring.classList.toggle('low', remaining <= 10);
  ring.classList.toggle('mid', remaining > 10 && remaining <= 30);
  ring.setAttribute('aria-label', `${formatQuotaWindow(quota.windowMinutes)}剩余 ${remaining}%，${formatReset(quota)}`);
  value.textContent = `${remaining}%`;
  reset.textContent = formatReset(quota) || '重置时间待更新';
}

function renderDashboardShell(dashboard) {
  const summary = dashboard.summary || {};
  for (const [key, stat, label] of [
    ['today', summary.today, 'summary-today'],
    ['seven', summary.sevenDays, 'summary-seven'],
    ['total', summary.total, 'summary-total']
  ]) {
    const valueEl = document.getElementById(label);
    const detailEl = document.getElementById(`${label}-detail`);
    if (valueEl) valueEl.textContent = fmtNum(stat?.totalTokens || 0);
    if (detailEl) detailEl.textContent = `${stat?.count || 0} 次请求 · ${fmtMoney(stat?.cost || 0, state.currency)}`;
  }

  const quotaWindows = getQuotaWindows(dashboard.rateLimits);
  const fiveHourUsage = summary.fiveHours?.totalTokens || 0;
  renderDashboardQuota('5h', quotaWindows.short, '5 小时', `近 5 小时已用 ${fmtNum(fiveHourUsage)}`);
  renderDashboardQuota('7d', quotaWindows.long, '7 天', dashboard.rateLimits?.stale ? 'Codex 数据待更新' : 'Codex 实时额度');

  renderTaskList(dashboard.activeThreads || [], 'dashboard-task-list');
  renderHeatmap(dashboard.heatmap || [], 'dashboard-heatmap', 'dashboard-heatmap-total');
}

// ===== 主渲染(合并刷新+加载)=====
async function loadDashboard() {
  let data;
  try {
    data = await api.getFullDashboard(state.period, state.customRange);
  } catch (err) {
    toast('IPC 调用失败: ' + err.message, true);
    console.error('getFullDashboard 异常:', err);
    return;
  }
  if (!data || data.success === false) {
    toast(data?.error || '加载失败', true);
    console.error('getFullDashboard 返回:', data);
    return;
  }
  console.log('[dashboard] period=%s, codex.tokens=%d',
    state.period, data.bySource.codex.totalTokens);
  state.dashboard = data;
  state.currency = data.currency;

  const total = data.bySource.total;
  const hasData = total.count > 0 || total.totalTokens > 0;

  document.getElementById('empty-state').classList.toggle('hidden', hasData);
  renderDashboardShell(data);
  renderChart(data);
  renderStatus(data, data.refreshStats || data.lastRefresh);
}

// ===== 刷新 =====
async function doRefresh() {
  const btn = document.getElementById('refresh-btn');
  btn.style.transform = 'rotate(360deg)';
  btn.style.transition = 'transform 0.5s ease';
  setTimeout(() => { btn.style.transform = ''; btn.style.transition = ''; }, 500);

  try {
    await loadDashboard();
    const stats = state.dashboard?.refreshStats;
    if (stats) {
      toast(`已刷新 · 共 ${stats.totalRecords} 条记录(新增 ${stats.newRecords})`);
    }
  } catch (err) {
    console.error('[doRefresh] 异常:', err);
    toast('刷新异常: ' + err.message, true);
  }
}

// ===== 仅加载(不刷新,用于切换周期/货币)=====
async function loadOnly() {
  let data;
  try {
    data = await api.getDashboard(state.period, state.customRange);
  } catch (err) {
    toast('IPC 调用失败: ' + err.message, true);
    return;
  }
  if (!data || data.success === false) {
    toast(data?.error || '加载失败', true);
    return;
  }
  state.dashboard = data;
  state.currency = data.currency;

  const total = data.bySource.total;
  const hasData = total.count > 0 || total.totalTokens > 0;

  document.getElementById('empty-state').classList.toggle('hidden', hasData);
  renderDashboardShell(data);
  renderChart(data);
  renderStatus(data, state.dashboard?.refreshStats || data.lastRefresh);
}

// ===== 货币切换 =====
async function setCurrency(curr) {
  const cfg = state.config || await api.getConfig();
  cfg.currency = curr;
  await api.saveConfig(cfg);
  state.config = cfg;
  state.currency = curr;
  await loadOnly();
}

// ===== 手动录入 =====
function openModal(id) { document.getElementById(id).classList.remove('hidden'); }
function closeModal(id) { document.getElementById(id).classList.add('hidden'); }

function setupManualForm() {
  const form = document.getElementById('manual-form');
  const now = new Date();
  now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
  form.timestamp.value = now.toISOString().slice(0, 16);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const record = Object.fromEntries(fd.entries());
    record.source = 'codex';
    record.timestamp = new Date(record.timestamp).getTime();
    record.inputTokens = Number(record.inputTokens) || 0;
    record.outputTokens = Number(record.outputTokens) || 0;
    record.cachedTokens = Number(record.cachedTokens) || 0;
    record.reasoningTokens = Number(record.reasoningTokens) || 0;
    record.totalTokens = record.inputTokens + record.outputTokens;
    const res = await api.addManualRecord(record);
    if (res.success) {
      toast('已保存');
      closeModal('modal-overlay');
      await loadDashboard();
    } else {
      toast(res.error || '保存失败', true);
    }
  });
}

// ===== 设置 =====
async function openSettings() {
  const cfg = state.config || await api.getConfig();
  state.config = cfg;
  document.getElementById('rate-input').value = cfg.usdToCny;
  document.getElementById('refresh-input').value = cfg.autoRefreshMinutes;
  document.getElementById('daily-goal-input').value = cfg.dailyTokenGoal || 25000000;
  document.getElementById('cycle-goal-input').value = cfg.cycleTokenGoal || 150000000;
  const autoLaunch = await api.getAutoLaunch();
  document.getElementById('auto-launch-input').checked = Boolean(autoLaunch?.enabled);
  const paths = await api.getPaths();
  const info = document.getElementById('paths-info');
  info.innerHTML = `
    <div class="path-row"><span>Codex 数据库</span><span class="${paths.codex.exists ? 'ok' : 'no'}">${paths.codex.exists ? '✓ 已发现' : '✗ 未找到'}</span></div>
  `;
  openModal('settings-overlay');
}

async function saveSettings() {
  const cfg = state.config;
  cfg.usdToCny = Number(document.getElementById('rate-input').value) || 7.2;
  cfg.autoRefreshMinutes = Number(document.getElementById('refresh-input').value) || 0;
  cfg.dailyTokenGoal = Number(document.getElementById('daily-goal-input').value) || 25000000;
  cfg.cycleTokenGoal = Number(document.getElementById('cycle-goal-input').value) || 150000000;
  cfg.autoLaunch = document.getElementById('auto-launch-input').checked;
  await api.setAutoLaunch(cfg.autoLaunch);
  await api.saveConfig(cfg);
  toast('设置已保存(自动刷新需重启应用生效)');
}

// ===== 导出 =====
async function doExport() {
  const format = confirm('确定导出为 CSV?(取消则导出 JSON)') ? 'csv' : 'json';
  const res = await api.exportData(format);
  if (res.success) toast(`已导出到 ${res.filePath}`);
  else if (!res.cancelled) toast(res.error || '导出失败', true);
}

// ===== 自定义日期 =====
function setupCustomRange() {
  const applyBtn = document.getElementById('range-apply');
  applyBtn.addEventListener('click', async () => {
    const start = document.getElementById('range-start').value;
    const end = document.getElementById('range-end').value;
    if (!start || !end) { toast('请选择起止日期', true); return; }
    state.customRange = {
      start: new Date(start).getTime(),
      end: new Date(end).getTime() + 24 * 60 * 60 * 1000 - 1
    };
    closeModal('range-overlay');
    await loadDashboard();
  });
}

// ===== 事件绑定 =====
function bindEvents() {
  document.querySelectorAll('.tab').forEach(tab => {
    tab.addEventListener('click', async () => {
      document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      state.period = tab.dataset.period;
      if (state.period === 'custom') {
        openModal('range-overlay');
        return;
      }
      await loadOnly();
    });
  });

  document.querySelectorAll('.chart-tab').forEach(t => {
    t.addEventListener('click', () => {
      document.querySelectorAll('.chart-tab').forEach(x => x.classList.remove('active'));
      t.classList.add('active');
      state.chartMetric = t.dataset.metric;
      if (state.dashboard) renderChart(state.dashboard);
    });
  });

  document.getElementById('refresh-btn').addEventListener('click', doRefresh);
  document.getElementById('island-btn').addEventListener('click', toggleIsland);
  document.getElementById('theme-btn').addEventListener('click', toggleTheme);
  document.getElementById('mini-btn').addEventListener('click', toggleMiniMode);
  document.getElementById('pin-btn').addEventListener('click', togglePin);
  document.getElementById('add-btn').addEventListener('click', () => openModal('modal-overlay'));
  document.getElementById('export-btn').addEventListener('click', doExport);
  document.getElementById('settings-btn').addEventListener('click', openSettings);
  document.querySelectorAll('.view-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.view-tab').forEach(item => item.classList.toggle('active', item === tab));
      document.querySelectorAll('.dashboard-panel').forEach(panel => panel.classList.toggle('active', panel.dataset.panel === tab.dataset.view));
      if (tab.dataset.view === 'trend' && state.dashboard) setTimeout(() => renderChart(state.dashboard), 30);
    });
  });

  document.getElementById('open-main-btn').addEventListener('click', async () => {
    await api.showMainWindow();
    applyMode(false);
  });
  document.getElementById('mini-settings-btn').addEventListener('click', openSettings);
  document.getElementById('quit-btn').addEventListener('click', () => api.quitApp());

  document.getElementById('empty-refresh').addEventListener('click', doRefresh);
  document.getElementById('empty-add').addEventListener('click', () => openModal('modal-overlay'));

  document.querySelectorAll('[data-cancel]').forEach(b => {
    b.addEventListener('click', () => {
      document.querySelectorAll('.modal-overlay').forEach(m => m.classList.add('hidden'));
    });
  });
  document.querySelectorAll('.modal-overlay').forEach(m => {
    m.addEventListener('click', (e) => { if (e.target === m) m.classList.add('hidden'); });
  });

  document.getElementById('clear-btn').addEventListener('click', async () => {
    if (!confirm('确定清空所有记录?此操作不可撤销。')) return;
    await api.clearData();
    toast('已清空');
    closeModal('settings-overlay');
    await loadDashboard();
  });

  document.getElementById('rate-input').addEventListener('change', saveSettings);
  document.getElementById('refresh-input').addEventListener('change', saveSettings);
  document.getElementById('daily-goal-input').addEventListener('change', saveSettings);
  document.getElementById('cycle-goal-input').addEventListener('change', saveSettings);
  document.getElementById('auto-launch-input').addEventListener('change', saveSettings);

  setupManualForm();
  setupCustomRange();

  // 主题变化时重绘图表
  api.onThemeChanged(() => {
    if (!localStorage.getItem(THEME_STORAGE_KEY)) applyTheme(initialTheme(), false);
  });
  api.onIslandVisibilityChanged(applyIslandState);
  api.onAppThemeChanged(theme => {
    if (theme !== state.theme) applyTheme(theme, false);
  });

  // 窗口缩放时重绘图表(防抖)
  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (state.dashboard) renderChart(state.dashboard);
    }, 200);
  });
}

// ===== 置顶 =====
async function initPinState() {
  const pinned = await api.getAlwaysOnTop();
  const btn = document.getElementById('pin-btn');
  btn.classList.toggle('active', pinned);
  btn.setAttribute('aria-pressed', String(pinned));
}

async function togglePin() {
  const next = await api.toggleAlwaysOnTop();
  const btn = document.getElementById('pin-btn');
  btn.classList.toggle('active', next);
  btn.setAttribute('aria-pressed', String(next));
  toast(next ? '已置顶' : '已取消置顶');
}

// ===== 小窗口模式 =====
function renderMiniView(dashboard) {
  const codex = dashboard.bySource.codex;
  const totalEl = document.getElementById('mini-total');
  const costEl = document.getElementById('mini-cost');

  totalEl.textContent = fmtNum(codex.totalTokens);
  costEl.textContent = fmtMoney(codex.cost, state.currency);

  // 数字变化时加 pulse 动画
  if (codex.totalTokens !== state.lastTokenCount) {
    totalEl.classList.remove('pulse');
    void totalEl.offsetWidth; // 触发重排重启动画
    totalEl.classList.add('pulse');
    state.lastTokenCount = codex.totalTokens;
  }

  // 剩余额度
  renderMiniQuota(dashboard.rateLimits);
  renderMiniGoals(dashboard);
  renderHeatmap(dashboard.heatmap || [], 'mini-heatmap', 'heatmap-total');
  // 任务列表
  renderMiniTasks(dashboard.activeThreads || []);
}

function renderMiniGoals(dashboard) {
  const today = dashboard.summary?.today?.totalTokens || 0;
  const seven = dashboard.summary?.sevenDays?.totalTokens || 0;
  const dailyGoal = dashboard.goals?.daily || 25000000;
  const cycleGoal = dashboard.goals?.cycle || 150000000;
  const dailyPct = Math.min(100, Math.round(today / dailyGoal * 100));
  const cyclePct = Math.min(100, Math.round(seven / cycleGoal * 100));
  document.getElementById('daily-goal-copy').textContent = `${fmtNum(today)} / ${fmtNum(dailyGoal)}`;
  document.getElementById('cycle-goal-copy').textContent = `${fmtNum(seven)} / ${fmtNum(cycleGoal)}`;
  document.getElementById('daily-goal-pct').textContent = `${dailyPct}%`;
  document.getElementById('cycle-goal-pct').textContent = `${cyclePct}%`;
  document.getElementById('daily-goal-bar').style.width = `${dailyPct}%`;
  document.getElementById('cycle-goal-bar').style.width = `${cyclePct}%`;
}

function renderMiniQuota(rateLimits) {
  const ring = document.getElementById('mini-quota-ring');
  const valueEl = document.getElementById('mini-quota-value');
  const windowEl = document.getElementById('mini-quota-window');
  const detailEl = document.getElementById('mini-quota-detail');
  const resetEl = document.getElementById('mini-quota-reset');

  if (!rateLimits || !rateLimits.primary) {
    ring.style.setProperty('--quota-value', '0%');
    ring.className = 'mini-quota-ring unavailable';
    ring.setAttribute('aria-label', '暂无可用额度数据');
    valueEl.textContent = '—';
    windowEl.textContent = '额度暂不可用';
    detailEl.textContent = '等待 Codex 返回最新数据';
    resetEl.textContent = '';
    return;
  }

  const fmtWindow = (m) => {
    if (!m) return '额度';
    if (m <= 60) return m + '分钟';
    if (m < 1440) return Math.round(m / 60) + '小时';
    if (m < 10080) return Math.round(m / 1440) + '天';
    return Math.round(m / 1440) + '天';
  };

  // 单环展示最紧张的额度窗口，避免主/次窗口含义变化时误导用户。
  const candidates = [rateLimits.primary, rateLimits.secondary].filter(Boolean);
  const quota = candidates.reduce((lowest, item) =>
    item.remainingPercent < lowest.remainingPercent ? item : lowest, candidates[0]);
  const rem = Math.round(quota.remainingPercent);
  ring.style.setProperty('--quota-value', `${rem}%`);
  ring.className = 'mini-quota-ring' + (rem <= 10 ? ' low' : rem <= 30 ? ' mid' : '') + (rateLimits.stale ? ' stale' : '');
  ring.setAttribute('aria-label', `${fmtWindow(quota.windowMinutes)}额度剩余 ${rem}%`);
  valueEl.textContent = rem + '%';
  windowEl.textContent = `${fmtWindow(quota.windowMinutes)}额度`;
  const plan = rateLimits.planType ? String(rateLimits.planType).toUpperCase() : 'Codex';
  detailEl.textContent = rateLimits.stale ? `${plan} · 数据待更新` : `${plan} · 实时额度`;

  if (quota.resetAfterSeconds != null) {
    const mins = Math.max(0, Math.ceil(quota.resetAfterSeconds / 60));
    resetEl.textContent = mins >= 1440
      ? `${Math.floor(mins/1440)}天后重置`
      : mins >= 60 ? `${Math.floor(mins/60)}时${mins%60}分后重置`
      : `${mins}分后重置`;
  } else {
    resetEl.textContent = '';
  }
}

function renderMiniTasks(threads) {
  renderTaskList(threads, 'mini-task-list');
}

function renderTaskList(threads, targetId) {
  const listEl = document.getElementById(targetId);
  if (!listEl) return;
  if (!threads || threads.length === 0) {
    listEl.innerHTML = '<div class="mini-task-empty">暂无任务</div>';
    return;
  }
  listEl.innerHTML = threads.map(t => {
    const meta = t.active ? (t.progressLabel || '处理中') : fmtRelativeTime(t.updatedAt);
    return `<div class="mini-task${t.active ? ' active' : ''}" data-thread-id="${t.id}" title="${escapeHtml(t.title)}">
      <span class="mini-task-dot"></span>
      <span class="mini-task-main">
        <span class="mini-task-title">${escapeHtml(t.title)}</span>
        ${t.active ? '<span class="mini-task-progress" aria-hidden="true"><i></i></span>' : ''}
      </span>
      <span class="mini-task-meta">${meta}</span>
    </div>`;
  }).join('');

  // 点击跳转
  listEl.querySelectorAll('.mini-task').forEach(el => {
    el.addEventListener('click', async () => {
      const id = el.dataset.threadId;
      if (!id) return;
      el.style.opacity = '0.6';
      const res = await api.openCodexThread(id);
      el.style.opacity = '';
      if (!res?.success) toast(res?.error || '跳转失败', true);
    });
  });
}

function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function fmtRelativeTime(ts) {
  if (!ts) return '';
  const diff = Date.now() - ts;
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return Math.floor(diff / 60_000) + ' 分钟前';
  if (diff < 86_400_000) return Math.floor(diff / 3_600_000) + ' 小时前';
  return Math.floor(diff / 86_400_000) + ' 天前';
}

async function toggleMiniMode() {
  const next = !state.miniMode;
  await api.setMiniMode(next);
  applyMode(next);
}

function applyMode(mini) {
  state.miniMode = mini;
  document.body.classList.toggle('mini-mode', mini);
  const btn = document.getElementById('mini-btn');
  btn.title = mini ? '正常模式' : '小窗口模式';
  btn.setAttribute('aria-label', mini ? '正常模式' : '小窗口');

  if (mini) {
    // 进入小窗口:固定今日周期,启动实时轮询
    state.period = 'today';
    startLivePolling();
    loadMiniData();
  } else {
    // 恢复正常:停止轮询,恢复 7 天周期
    stopLivePolling();
    state.period = '7d';
    document.querySelectorAll('.tab').forEach(t => {
      t.classList.toggle('active', t.dataset.period === '7d');
    });
    // 退出小窗后主进程已恢复置顶偏好,同步按钮状态
    initPinState();
    loadDashboard();
  }
}

async function loadMiniData() {
  if (state.miniLoading) return;
  state.miniLoading = true;
  try {
    const data = await api.getFullDashboard('today', null);
    if (!data || data.success === false) return;
    state.dashboard = data;
    state.currency = data.currency;
    renderMiniView(data);
    renderStatus(data, data.refreshStats || data.lastRefresh);

    const stats = data.refreshStats;
    const statusEl = document.getElementById('mini-status');
    if (stats && stats.newRecords > 0) {
      statusEl.textContent = `刚刚同步 · 新增 ${stats.newRecords} 条`;
      statusEl.classList.add('live');
    } else {
      statusEl.textContent = '本地监控中 · 每 5 秒同步';
      statusEl.classList.add('live');
    }
  } catch (err) {
    console.error('[mini] 加载失败:', err);
  } finally {
    state.miniLoading = false;
  }
}

function startLivePolling() {
  stopLivePolling();
  // 每 5 秒检测一次新记录,Codex 工作时自动同步
  state.liveTimer = setInterval(loadMiniData, 5000);
}

function stopLivePolling() {
  if (state.liveTimer) {
    clearInterval(state.liveTimer);
    state.liveTimer = null;
  }
}

// ===== 初始化 =====
async function init() {
  try {
    applyTheme(initialTheme(), false);
    state.config = await api.getConfig();
    if (state.config.theme === 'light' || state.config.theme === 'dark') {
      applyTheme(state.config.theme, false);
      localStorage.setItem(THEME_STORAGE_KEY, state.config.theme);
    } else {
      await api.setAppTheme(state.theme);
    }
    state.currency = state.config.currency;
    bindEvents();
    applyIslandState(await api.getIslandVisible());
    await initPinState();
    // 恢复上次模式
    const mode = await api.getMode();
    if (mode === 'mini') {
      applyMode(true);
    } else {
      await doRefresh();
    }
  } catch (err) {
    console.error('[init] 异常:', err);
    toast('初始化失败: ' + err.message, true);
  }
}

init();

})();
