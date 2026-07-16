const fs = require('fs');
const path = require('path');
const os = require('os');

const DEFAULT_TRAE_SUPPORT = path.join(os.homedir(), 'Library', 'Application Support', 'Trae CN');
const DEFAULT_SOLO_SUPPORT = path.join(os.homedir(), 'Library', 'Application Support', 'TRAE SOLO CN');

// 扫描 aha_electron 日志
// 当前版本 Trae 本地未持久化结构化 token usage,保留扫描框架以便后续扩展
function scanAhaLogs(logDir) {
  const records = [];
  const errors = [];
  if (!fs.existsSync(logDir)) {
    return { records, errors: [`日志目录不存在: ${logDir}`], fileCount: 0 };
  }
  let fileCount = 0;
  try {
    const files = fs.readdirSync(logDir).filter(f => f.endsWith('.log'));
    fileCount = files.length;
    // 预留:若未来发现 token 字段格式,在此解析
    // for (const f of files) { ... }
  } catch (e) {
    errors.push(`读取日志目录失败: ${e.message}`);
  }
  return { records, errors, fileCount };
}

// 扫描 snapshot 目录(会话快照,用于统计会话数)
function scanSnapshots(modularDataDir) {
  const sessions = [];
  if (!fs.existsSync(modularDataDir)) return sessions;
  try {
    const dirs = fs.readdirSync(modularDataDir, { withFileTypes: true });
    for (const d of dirs) if (d.isDirectory()) sessions.push(d.name);
  } catch {}
  return sessions;
}

function parse(appSupportPath = DEFAULT_TRAE_SUPPORT) {
  const errors = [];
  const records = [];
  let parsedFiles = 0;
  let sessionCount = 0;
  let logFileCount = 0;

  const ahaLogDir = path.join(appSupportPath, 'logs', 'aha_log');
  const modularDataDir = path.join(appSupportPath, 'ModularData', 'ai-agent', 'snapshot');

  if (fs.existsSync(ahaLogDir)) {
    const r = scanAhaLogs(ahaLogDir);
    records.push(...r.records);
    if (r.errors.length) errors.push(...r.errors);
    parsedFiles += 1;
    logFileCount = r.fileCount;
  } else {
    errors.push(`Trae 日志目录不存在: ${ahaLogDir}`);
  }

  const sessions = scanSnapshots(modularDataDir);
  sessionCount = sessions.length;

  return {
    source: 'trae',
    records,
    stats: {
      parsedFiles,
      failedFiles: errors.length,
      errors,
      sessionCount,
      logFileCount,
      appSupportPath,
      note: 'Trae 当前版本本地未持久化 token usage 数据,请使用手动录入。后续若 Trae 提供官方 API/日志,将在此接入。'
    }
  };
}

module.exports = { parse, DEFAULT_TRAE_SUPPORT, DEFAULT_SOLO_SUPPORT };
