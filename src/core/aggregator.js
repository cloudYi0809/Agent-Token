const { calculateCost } = require('./pricing');

// 按周期过滤
function filterByPeriod(records, period, customRange = null) {
  const now = Date.now();
  let start, end = now;
  switch (period) {
    case 'today': {
      const d = new Date(); d.setHours(0, 0, 0, 0);
      start = d.getTime();
      break;
    }
    case '7d':  start = now - 7  * 24 * 60 * 60 * 1000; break;
    case '30d': start = now - 30 * 24 * 60 * 60 * 1000; break;
    case 'custom':
      start = customRange?.start ?? 0;
      end   = customRange?.end   ?? now;
      return records.filter(r => r.timestamp >= start && r.timestamp <= end);
    default: return records;
  }
  return records.filter(r => r.timestamp >= start);
}

function emptyStat() {
  return {
    count: 0, inputTokens: 0, outputTokens: 0,
    cachedTokens: 0, reasoningTokens: 0, totalTokens: 0,
    cost: 0, models: {}
  };
}

// 按源聚合(同时按 model 细分)
function aggregateBySource(records, config) {
  const result = {
    codex: emptyStat(), trae: emptyStat(), total: emptyStat()
  };
  for (const r of records) {
    const cost = calculateCost(r, config.usdToCny, config.currency, config.customPricing || {});
    const target = result[r.source] || result.total;
    accumulate(target, r, cost);
    if (!target.models[r.model]) target.models[r.model] = emptyStat();
    accumulate(target.models[r.model], r, cost);
  }
  // 汇总 total
  for (const key of ['codex', 'trae']) {
    const s = result[key];
    result.total.count += s.count;
    result.total.inputTokens += s.inputTokens;
    result.total.outputTokens += s.outputTokens;
    result.total.cachedTokens += s.cachedTokens;
    result.total.reasoningTokens += s.reasoningTokens;
    result.total.totalTokens += s.totalTokens;
    result.total.cost += s.cost;
  }
  return result;
}

function accumulate(stat, r, cost) {
  stat.count += 1;
  stat.inputTokens += r.inputTokens || 0;
  stat.outputTokens += r.outputTokens || 0;
  stat.cachedTokens += r.cachedTokens || 0;
  stat.reasoningTokens += r.reasoningTokens || 0;
  stat.totalTokens += r.totalTokens || 0;
  stat.cost += cost;
}

// 按日聚合(趋势图)
function aggregateByDay(records, config, days = 30) {
  const dayMap = {};
  const now = new Date(); now.setHours(0, 0, 0, 0);
  const todayMs = now.getTime();
  const dayMs = 24 * 60 * 60 * 1000;

  for (let i = days - 1; i >= 0; i--) {
    const ts = todayMs - i * dayMs;
    dayMap[ts] = {
      date: ts,
      codex: { tokens: 0, cost: 0 },
      trae:  { tokens: 0, cost: 0 }
    };
  }

  for (const r of records) {
    const d = new Date(r.timestamp); d.setHours(0, 0, 0, 0);
    const ts = d.getTime();
    if (!dayMap[ts]) continue;
    const cost = calculateCost(r, config.usdToCny, config.currency, config.customPricing || {});
    if (dayMap[ts][r.source]) {
      dayMap[ts][r.source].tokens += r.totalTokens || 0;
      dayMap[ts][r.source].cost += cost;
    }
  }
  return Object.values(dayMap).sort((a, b) => a.date - b.date);
}

// 环比:返回变化率(current 相对 previous)
function computeMoM(current, previous) {
  if (previous === 0) return current > 0 ? 1 : 0;
  return (current - previous) / previous;
}

module.exports = { filterByPeriod, aggregateBySource, aggregateByDay, computeMoM, emptyStat };
