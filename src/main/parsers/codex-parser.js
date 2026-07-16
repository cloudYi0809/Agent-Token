const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const DEFAULT_DB = path.join(os.homedir(), '.codex', 'logs_2.sqlite');
const DEFAULT_SESSION_INDEX = path.join(os.homedir(), '.codex', 'session_index.jsonl');
const DEFAULT_STATE_DB = path.join(os.homedir(), '.codex', 'state_5.sqlite');

function getSqliteBinary() {
  if (process.env.SQLITE3_BIN) return process.env.SQLITE3_BIN;
  if (process.platform !== 'win32') return 'sqlite3';

  const candidates = [
    process.resourcesPath && path.join(process.resourcesPath, 'bin', 'sqlite3.exe'),
    path.join(__dirname, '..', '..', '..', 'build', 'bin', 'win32-x64', 'sqlite3.exe')
  ].filter(Boolean);
  return candidates.find(candidate => fs.existsSync(candidate)) || 'sqlite3.exe';
}

// macOS 使用系统 sqlite3；Windows 安装包携带官方 sqlite3.exe。
function querySqlite(dbPath, sql) {
  return execFileSync(getSqliteBinary(), [dbPath, '-separator', '\x1f', sql], {
    encoding: 'utf-8',
    maxBuffer: 200 * 1024 * 1024
  });
}

// 加载会话索引(thread_id -> thread_name)
function loadSessionIndex(sessionIndexPath = DEFAULT_SESSION_INDEX) {
  const map = new Map();
  if (!fs.existsSync(sessionIndexPath)) return map;
  const content = fs.readFileSync(sessionIndexPath, 'utf-8');
  for (const line of content.split('\n')) {
    if (!line.trim()) continue;
    try {
      const obj = JSON.parse(line);
      if (obj.id && obj.thread_name) map.set(obj.id, obj.thread_name);
    } catch {}
  }
  return map;
}

// 从 SSE event 日志体里提取 response.completed 的 usage
function extractUsageFromBody(body) {
  const prefix = 'SSE event: ';
  let jsonStr = body;
  if (body.startsWith(prefix)) jsonStr = body.slice(prefix.length);
  const newlineIdx = jsonStr.indexOf('\n');
  if (newlineIdx > 0) jsonStr = jsonStr.slice(0, newlineIdx);
  try {
    const evt = JSON.parse(jsonStr);
    if (evt.type !== 'response.completed' || !evt.response) return null;
    const resp = evt.response;
    const usage = resp.usage;
    if (!usage) return null;
    return {
      responseId: resp.id,
      model: resp.model,
      createdAt: resp.created_at,
      usage: {
        inputTokens: usage.input_tokens || 0,
        outputTokens: usage.output_tokens || 0,
        cachedTokens: usage.input_tokens_details?.cached_tokens || 0,
        reasoningTokens: usage.output_tokens_details?.reasoning_tokens || 0,
        totalTokens: usage.total_tokens || (usage.input_tokens || 0) + (usage.output_tokens || 0)
      }
    };
  } catch { return null; }
}

// 从 span 上下文里提取 thread_id
function extractThreadId(body) {
  const m = body.match(/thread_id=([a-f0-9-]+)/);
  return m ? m[1] : null;
}

function parse(dbPath = DEFAULT_DB, sessionIndexPath = DEFAULT_SESSION_INDEX) {
  const errors = [];

  if (!fs.existsSync(dbPath)) {
    return {
      source: 'codex',
      records: [],
      stats: { parsedFiles: 0, failedFiles: 0, errors: [`数据库不存在: ${dbPath}`], sessionCount: 0 }
    };
  }

  const sessionNames = loadSessionIndex(sessionIndexPath);

  // 查询所有 response.completed 的 SSE 日志
  // 字段顺序:ts \x1f thread_id \x1f feedback_log_body
  const sql = `SELECT ts, thread_id, feedback_log_body FROM logs
               WHERE target='codex_api::sse::responses'
               AND feedback_log_body LIKE '%response.completed%'
               ORDER BY ts ASC;`;

  let raw;
  try {
    raw = querySqlite(dbPath, sql);
  } catch (err) {
    return {
      source: 'codex',
      records: [],
      stats: { parsedFiles: 0, failedFiles: 1, errors: [`sqlite3 查询失败: ${err.message}`], sessionCount: sessionNames.size }
    };
  }

  const records = [];
  const lines = raw.split('\n').filter(l => l.trim());
  for (const line of lines) {
    // 字段:ts \x1f thread_id \x1f feedback_log_body
    const parts = line.split('\x1f');
    if (parts.length < 3) continue;
    const tsStr = parts[0];
    const threadId = parts[1] || '';
    const body = parts.slice(2).join('\x1f'); // body 内可能含分隔符
    const ts = parseInt(tsStr, 10);
    if (!ts) continue;

    const usage = extractUsageFromBody(body);
    if (!usage) continue;

    const finalThreadId = threadId || extractThreadId(body) || '';
    const threadName = finalThreadId ? (sessionNames.get(finalThreadId) || '') : '';

    records.push({
      id: `codex:${usage.responseId}`,
      source: 'codex',
      sessionId: finalThreadId,
      threadName,
      model: usage.model || 'unknown',
      timestamp: ts * 1000,
      inputTokens: usage.usage.inputTokens,
      outputTokens: usage.usage.outputTokens,
      cachedTokens: usage.usage.cachedTokens,
      reasoningTokens: usage.usage.reasoningTokens,
      totalTokens: usage.usage.totalTokens,
      manual: false
    });
  }

  return {
    source: 'codex',
    records,
    stats: {
      parsedFiles: 1,
      failedFiles: 0,
      errors,
      sessionCount: sessionNames.size,
      dbPath
    }
  };
}

// 将当前 app-server(camelCase)与历史 SSE(snake_case)统一为渲染层结构。
function normalizeRateLimits(payload, fetchedAt = Date.now()) {
  if (!payload) return null;
  const snapshot = payload.rateLimitsByLimitId?.codex || payload.rateLimits || payload.rate_limits || payload;
  if (!snapshot || (!snapshot.primary && !snapshot.secondary)) return null;
  const fmt = (window) => {
    if (!window) return null;
    const used = Number(window.usedPercent ?? window.used_percent ?? 0);
    const resetsAtSeconds = Number(window.resetsAt ?? window.reset_at ?? 0) || 0;
    return {
      usedPercent: Math.max(0, Math.min(100, used)),
      remainingPercent: Math.max(0, Math.min(100, 100 - used)),
      windowMinutes: Number(window.windowDurationMins ?? window.window_minutes ?? 0) || null,
      resetAfterSeconds: resetsAtSeconds
        ? Math.max(0, Math.round(resetsAtSeconds - Date.now() / 1000))
        : (Number(window.reset_after_seconds) || null),
      resetAt: resetsAtSeconds ? resetsAtSeconds * 1000 : null
    };
  };
  const reachedType = snapshot.rateLimitReachedType ?? snapshot.rate_limit_reached_type ?? null;
  return {
    planType: snapshot.planType ?? snapshot.plan_type ?? payload.plan_type ?? null,
    allowed: payload.allowed ?? !reachedType,
    limitReached: payload.limit_reached ?? !!reachedType,
    primary: fmt(snapshot.primary),
    secondary: fmt(snapshot.secondary),
    credits: snapshot.credits || payload.credits || null,
    fetchedAt,
    stale: false
  };
}

// ===== 额度日志兜底 =====
// 只匹配真正以该事件开头的行，避免把命令、工具输出里的关键字误判成额度数据。
function parseRateLimits(dbPath = DEFAULT_DB) {
  if (!fs.existsSync(dbPath)) return null;
  const sql = `SELECT ts, feedback_log_body FROM logs
               WHERE target='codex_api::sse::responses'
               AND feedback_log_body LIKE 'SSE event: {"type":"codex.rate_limits"%'
               ORDER BY ts DESC LIMIT 1;`;
  let raw;
  try {
    raw = querySqlite(dbPath, sql);
  } catch { return null; }
  const line = raw.split('\n').find(l => l.trim());
  if (!line) return null;
  const parts = line.split('\x1f');
  if (parts.length < 2) return null;
  const ts = parseInt(parts[0], 10);
  const body = parts.slice(1).join('\x1f');
  let jsonStr = body;
  const prefix = 'SSE event: ';
  if (jsonStr.startsWith(prefix)) jsonStr = jsonStr.slice(prefix.length);
  const nl = jsonStr.indexOf('\n');
  if (nl > 0) jsonStr = jsonStr.slice(0, nl);
  try {
    const evt = JSON.parse(jsonStr);
    if (evt.type !== 'codex.rate_limits' || !evt.rate_limits) return null;
    const result = normalizeRateLimits({
      ...evt.rate_limits,
      plan_type: evt.plan_type,
      credits: evt.credits
    }, ts ? ts * 1000 : Date.now());
    if (result) result.stale = Date.now() - result.fetchedAt > 15 * 60 * 1000;
    return result;
  } catch { return null; }
}

// ===== 任务列表解析 =====
// 从 state_5.sqlite 的 threads 表读取最近任务
// 返回 [{ id, title, tokensUsed, updatedAt, createdAt, cwd, archived, preview, active }]
function parseThreads(stateDbPath = DEFAULT_STATE_DB, logsDbPath = DEFAULT_DB, limit = 5) {
  if (!fs.existsSync(stateDbPath)) return [];
  const sql = `SELECT id,
                      replace(replace(title, char(10), ' '), char(13), ' '),
                      tokens_used,
                      COALESCE(NULLIF(recency_at_ms, 0), NULLIF(updated_at_ms, 0), updated_at * 1000),
                      COALESCE(NULLIF(created_at_ms, 0), created_at * 1000),
                      cwd,
                      archived,
                      replace(replace(preview, char(10), ' '), char(13), ' '),
                      COALESCE(model, ''),
                      source
               FROM threads
               WHERE archived = 0
                 AND (trim(title) <> '' OR trim(preview) <> '')
               ORDER BY COALESCE(NULLIF(recency_at_ms, 0), NULLIF(updated_at_ms, 0), updated_at * 1000) DESC
               LIMIT ${Math.max(1, Math.min(20, limit))};`;
  let raw;
  try {
    raw = querySqlite(stateDbPath, sql);
  } catch { return []; }

  const threads = [];
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    const p = line.split('\x1f');
    if (p.length < 10) continue;
    const id = p[0];
    const title = p[1] || '';
    const tokensUsed = parseInt(p[2], 10) || 0;
    const updatedAt = parseInt(p[3], 10) || 0;
    const createdAt = parseInt(p[4], 10) || 0;
    const cwd = p[5] || '';
    const archived = p[6] === '1';
    const preview = p[7] || '';
    threads.push({
      id,
      title: title || preview.slice(0, 40) || '未命名任务',
      tokensUsed,
      updatedAt,
      createdAt,
      cwd,
      archived,
      preview,
      model: p[8] || '',
      sourceType: p[9] || '',
      active: false,
      progressLabel: ''
    });
  }

  // 当前 threads 表没有运行状态；以“最新 turn 活动”与“最终回复/中断”日志配对判断。
  if (threads.length && fs.existsSync(logsDbPath)) {
    const safeIds = threads.map(t => t.id).filter(id => /^[a-f0-9-]+$/.test(id));
    const quotedIds = safeIds.map(id => `'${id}'`).join(',');
    if (quotedIds) {
      try {
        const activitySql = `SELECT l.thread_id, l.ts, l.feedback_log_body
          FROM logs l
          WHERE l.rowid IN (
            SELECT (
              SELECT l2.rowid FROM logs l2
              WHERE l2.thread_id = grouped.thread_id
                AND l2.feedback_log_body LIKE '%:turn{%'
              ORDER BY l2.ts DESC, l2.rowid DESC LIMIT 1
            )
            FROM logs grouped
            WHERE grouped.thread_id IN (${quotedIds})
            GROUP BY grouped.thread_id
          );`;
        const terminalSql = `SELECT l.thread_id, l.ts, l.feedback_log_body
          FROM logs l
          WHERE l.rowid IN (
            SELECT (
              SELECT l2.rowid FROM logs l2
              WHERE l2.thread_id = grouped.thread_id
                AND ((l2.target = 'codex_core::session::turn' AND l2.feedback_log_body LIKE '%needs_follow_up=false%')
                  OR (l2.target = 'codex_core::tasks' AND l2.feedback_log_body LIKE '%aborting running task%'))
              ORDER BY l2.ts DESC, l2.rowid DESC LIMIT 1
            )
            FROM logs grouped
            WHERE grouped.thread_id IN (${quotedIds})
            GROUP BY grouped.thread_id
          );`;
        const activity = parseThreadLogRows(querySqlite(logsDbPath, activitySql));
        const terminal = parseThreadLogRows(querySqlite(logsDbPath, terminalSql));
        const nowSeconds = Date.now() / 1000;
        for (const thread of threads) {
          const last = activity.get(thread.id);
          const ended = terminal.get(thread.id);
          if (!last) continue;
          const lastTurnId = extractTurnId(last.body);
          const endedTurnId = ended ? extractTurnId(ended.body) : null;
          const sameTurnEnded = !!ended && lastTurnId && endedTurnId === lastTurnId && ended.ts >= last.ts;
          const recentEnough = nowSeconds - last.ts < 30 * 60;
          thread.active = recentEnough && !sameTurnEnded && (!ended || last.ts > ended.ts || lastTurnId !== endedTurnId);
          thread.progressLabel = thread.active ? inferProgressLabel(last.body) : '';
          thread.lastActivityAt = last.ts * 1000;
        }
      } catch {}
    }
  }
  return threads;
}

function parseThreadLogRows(raw) {
  const map = new Map();
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    const p = line.split('\x1f');
    if (p.length < 3) continue;
    map.set(p[0], { ts: parseInt(p[1], 10) || 0, body: p.slice(2).join('\x1f') });
  }
  return map;
}

function extractTurnId(body) {
  return body.match(/turn\.id=([a-f0-9-]+)/)?.[1]
    || body.match(/turn_id=([a-f0-9-]+)/)?.[1]
    || null;
}

function inferProgressLabel(body) {
  if (/ToolCall|custom_tool_call|exec_command|apply_patch/i.test(body)) return '执行操作';
  if (/message_from_assistant|FinalAnswer|Output item item=Message/i.test(body)) return '整理结果';
  if (/stream_request|responses\.stream_request|receiving_stream/i.test(body)) return '请求模型';
  if (/Reasoning|reasoning/i.test(body)) return '分析中';
  return '处理中';
}

module.exports = { parse, parseRateLimits, normalizeRateLimits, parseThreads, getSqliteBinary, DEFAULT_DB, DEFAULT_SESSION_INDEX, DEFAULT_STATE_DB };
