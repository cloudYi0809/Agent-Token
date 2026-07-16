const { ipcMain, dialog, shell } = require('electron');
const fs = require('fs');

const codexParser = require('./parsers/codex-parser');
const codexAppServer = require('./codex-app-server');
const traeParser = require('./parsers/trae-parser');
const store = require('../core/store');
const aggregator = require('../core/aggregator');
const { calculateCost } = require('../core/pricing');

let lastRefreshResult = null;

async function refreshData() {
  const config = store.loadConfig();
  const codexResult = codexParser.parse(config.paths?.codexLogDb || undefined);
  const traeResult  = traeParser.parse(config.paths?.traeAppSupport || undefined);

  const allNewRecords = [...codexResult.records, ...traeResult.records];
  const mergeResult = store.mergeRecords(allNewRecords);

  lastRefreshResult = {
    success: true,
    stats: {
      codex: codexResult.stats,
      trae: traeResult.stats,
      totalRecords: mergeResult.total,
      newRecords: mergeResult.added,
      lastUpdated: Date.now()
    }
  };
  return lastRefreshResult;
}

async function readCurrentRateLimits() {
  try {
    const result = await codexAppServer.readRateLimits();
    const normalized = codexParser.normalizeRateLimits(result, Date.now());
    if (normalized) {
      normalized.source = 'app-server';
      return normalized;
    }
    console.warn('[quota] app-server 返回了无法识别的额度结构');
  } catch (err) {
    console.warn('[quota] app-server 读取失败，使用日志兜底:', err.message);
  }
  const fallback = codexParser.parseRateLimits();
  if (fallback) fallback.source = 'log-fallback';
  return fallback;
}

async function getDashboardData(period, customRange) {
  const config = store.loadConfig();
  const records = store.loadRecords();
  const filtered = aggregator.filterByPeriod(records, period, customRange);
  const bySource = aggregator.aggregateBySource(filtered, config);

  const days = period === 'today' ? 1 : (period === '7d' ? 7 : 30);
  const trend = aggregator.aggregateByDay(filtered, config, days);
  // Match GitHub's contribution calendar: a full rolling year (about 53 weeks).
  const heatmap = aggregator.aggregateByDay(records, config, 365);

  // Fixed summary periods are returned independently from the selected tab so the
  // screenshot-inspired overview cards always describe the same time windows.
  const today = aggregator.aggregateBySource(aggregator.filterByPeriod(records, 'today'), config).codex;
  const sevenDays = aggregator.aggregateBySource(aggregator.filterByPeriod(records, '7d'), config).codex;
  const total = aggregator.aggregateBySource(records, config).codex;
  const fiveHours = aggregator.aggregateBySource(
    records.filter(record => record.timestamp >= Date.now() - 5 * 60 * 60 * 1000),
    config
  ).codex;

  // 环比
  let previousBySource = null;
  if (period === 'today' || period === '7d' || period === '30d') {
    const now = Date.now();
    const endMs = now - days * 24 * 60 * 60 * 1000;
    const startMs = endMs - days * 24 * 60 * 60 * 1000;
    const prev = records.filter(r => r.timestamp >= startMs && r.timestamp < endMs);
    previousBySource = aggregator.aggregateBySource(prev, config);
  }

  // 最近一次请求记录(全量记录里按时间倒序取第一条 codex)
  const codexRecords = records.filter(r => r.source === 'codex').sort((a, b) => b.timestamp - a.timestamp);
  const lastRecord = codexRecords[0] || null;

  // 额度信息 + 最近任务
  const rateLimits = await readCurrentRateLimits();
  const activeThreads = codexParser.parseThreads(undefined, undefined, 3);

  return {
    period, bySource, previousBySource, trend, heatmap,
    summary: { today, fiveHours, sevenDays, total },
    goals: {
      daily: Number(config.dailyTokenGoal) || 25000000,
      cycle: Number(config.cycleTokenGoal) || 150000000
    },
    lastRecord,
    rateLimits,
    activeThreads,
    currency: config.currency,
    lastRefresh: lastRefreshResult?.stats || null
  };
}

function registerIpcHandlers() {
  // 合并接口:一次调用完成 refresh + dashboard
  ipcMain.handle('get-full-dashboard', async (_e, period, customRange) => {
    try {
      await refreshData();
      const data = await getDashboardData(period, customRange);
      data.refreshStats = lastRefreshResult?.stats || null;
      return data;
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('refresh-data', async () => {
    try { return await refreshData(); }
    catch (err) { return { success: false, error: err.message }; }
  });

  ipcMain.handle('get-dashboard', async (_e, period, customRange) => {
    try { return await getDashboardData(period, customRange); }
    catch (err) { return { success: false, error: err.message }; }
  });

  ipcMain.handle('add-manual-record', async (_e, record) => {
    try {
      const full = {
        id: `${record.source || 'trae'}:manual:${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        source: record.source || 'trae',
        sessionId: '',
        threadName: record.threadName || '手动录入',
        model: record.model || 'unknown',
        timestamp: record.timestamp || Date.now(),
        inputTokens: Number(record.inputTokens) || 0,
        outputTokens: Number(record.outputTokens) || 0,
        cachedTokens: Number(record.cachedTokens) || 0,
        reasoningTokens: Number(record.reasoningTokens) || 0,
        totalTokens: Number(record.totalTokens) || (Number(record.inputTokens)||0) + (Number(record.outputTokens)||0),
        manual: true
      };
      const r = store.addManualRecord(full);
      return { success: true, added: r.added };
    } catch (err) { return { success: false, error: err.message }; }
  });

  ipcMain.handle('get-config', async () => store.loadConfig());

  ipcMain.handle('save-config', async (_e, config) => {
    store.saveConfig(config);
    return { success: true };
  });

  ipcMain.handle('export-data', async (_e, format) => {
    const records = store.loadRecords();
    const config = store.loadConfig();
    const { filePath } = await dialog.showSaveDialog({
      title: '导出数据',
      defaultPath: `token-usage-${new Date().toISOString().slice(0, 10)}.${format}`,
      filters: format === 'csv'
        ? [{ name: 'CSV', extensions: ['csv'] }]
        : [{ name: 'JSON', extensions: ['json'] }]
    });
    if (!filePath) return { success: false, cancelled: true };

    let content;
    if (format === 'json') {
      content = JSON.stringify(records, null, 2);
    } else {
      const headers = ['id','source','timestamp','datetime','model','threadName','inputTokens','outputTokens','cachedTokens','reasoningTokens','totalTokens','cost_USD','cost_CNY'];
      const rows = records.map(r => {
        const usd = calculateCost(r, 7.2, 'USD', config.customPricing || {});
        const cny = calculateCost(r, config.usdToCny, 'CNY', config.customPricing || {});
        return [r.id, r.source, r.timestamp, new Date(r.timestamp).toISOString(), r.model, r.threadName || '', r.inputTokens, r.outputTokens, r.cachedTokens, r.reasoningTokens, r.totalTokens, usd.toFixed(6), cny.toFixed(6)];
      });
      content = [headers, ...rows]
        .map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(','))
        .join('\n');
    }
    fs.writeFileSync(filePath, content, 'utf-8');
    return { success: true, filePath };
  });

  ipcMain.handle('clear-data', async () => {
    store.clearAllRecords();
    return { success: true };
  });

  // 跳转到 Codex 应用的对应任务
  ipcMain.handle('open-codex-thread', async (_e, threadId) => {
    if (!threadId) return { success: false, error: '缺少 threadId' };
    if (!/^[a-f0-9-]+$/i.test(threadId)) return { success: false, error: '任务 ID 无效' };
    try {
      await shell.openExternal(`codex://threads/${encodeURIComponent(threadId)}`);
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('get-paths', async () => ({
    codex: {
      logDb: codexParser.DEFAULT_DB,
      sessionIndex: codexParser.DEFAULT_SESSION_INDEX,
      exists: fs.existsSync(codexParser.DEFAULT_DB)
    },
    trae: {
      appSupport: traeParser.DEFAULT_TRAE_SUPPORT,
      exists: fs.existsSync(traeParser.DEFAULT_TRAE_SUPPORT)
    }
  }));
}

module.exports = { registerIpcHandlers, refreshData, getDashboardData };
