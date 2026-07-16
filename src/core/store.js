const fs = require('fs');
const path = require('path');
const { app } = require('electron');

function getStoreDir() {
  const dir = path.join(app.getPath('userData'), 'token-tracker-data');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function getRecordsPath()     { return path.join(getStoreDir(), 'records.json'); }
function getConfigPath()      { return path.join(getStoreDir(), 'config.json'); }
function getSeenIdsPath()     { return path.join(getStoreDir(), 'seen-ids.json'); }

function loadRecords() {
  try { return JSON.parse(fs.readFileSync(getRecordsPath(), 'utf-8')); }
  catch { return []; }
}

function saveRecords(records) {
  fs.writeFileSync(getRecordsPath(), JSON.stringify(records, null, 2));
}

function loadSeenIds() {
  try { return new Set(JSON.parse(fs.readFileSync(getSeenIdsPath(), 'utf-8'))); }
  catch { return new Set(); }
}

function saveSeenIds(set) {
  fs.writeFileSync(getSeenIdsPath(), JSON.stringify([...set]));
}

const DEFAULT_CONFIG = {
  currency: 'USD',
  usdToCny: 7.2,
  autoRefreshMinutes: 5,
  autoLaunch: true,
  islandVisible: true,
  mode: 'mini',
  dailyTokenGoal: 25000000,
  cycleTokenGoal: 150000000,
  paths: {
    codexLogDb: null,
    traeAppSupport: null
  },
  customPricing: {},
  firstRunCompleted: false
};

function loadConfig() {
  try {
    const data = JSON.parse(fs.readFileSync(getConfigPath(), 'utf-8'));
    return { ...DEFAULT_CONFIG, ...data, paths: { ...DEFAULT_CONFIG.paths, ...(data.paths||{}) } };
  } catch { return { ...DEFAULT_CONFIG }; }
}

function saveConfig(config) {
  fs.writeFileSync(getConfigPath(), JSON.stringify(config, null, 2));
}

// 合并新记录(按 id 去重)
function mergeRecords(newRecords) {
  const seen = loadSeenIds();
  const existing = loadRecords();
  const added = [];
  for (const r of newRecords) {
    if (!seen.has(r.id)) {
      seen.add(r.id);
      existing.push(r);
      added.push(r);
    }
  }
  if (added.length > 0) {
    saveRecords(existing);
    saveSeenIds(seen);
  }
  return { total: existing.length, added: added.length, records: existing };
}

function addManualRecord(record) { return mergeRecords([record]); }

function clearAllRecords() {
  saveRecords([]);
  saveSeenIds(new Set());
}

module.exports = {
  loadRecords, saveRecords, mergeRecords, addManualRecord, clearAllRecords,
  loadConfig, saveConfig, DEFAULT_CONFIG
};
