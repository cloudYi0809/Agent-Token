const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const REQUEST_TIMEOUT_MS = 8000;
const CACHE_MS = 3500;

function findCodexBinary() {
  const candidates = [
    process.env.CODEX_BIN,
    '/Applications/ChatGPT.app/Contents/Resources/codex',
    '/Applications/Codex.app/Contents/Resources/codex',
    path.join(os.homedir(), 'Applications', 'ChatGPT.app', 'Contents', 'Resources', 'codex'),
    path.join(os.homedir(), 'Applications', 'Codex.app', 'Contents', 'Resources', 'codex')
  ].filter(Boolean);
  return candidates.find(candidate => fs.existsSync(candidate)) || 'codex';
}

class CodexAppServerClient {
  constructor() {
    this.child = null;
    this.buffer = '';
    this.pending = new Map();
    this.nextId = 1;
    this.startPromise = null;
    this.cachedRateLimits = null;
    this.cachedAt = 0;
  }

  async readRateLimits() {
    if (this.cachedRateLimits && Date.now() - this.cachedAt < CACHE_MS) {
      return this.cachedRateLimits;
    }
    await this.ensureStarted();
    const result = await this.request('account/rateLimits/read', null);
    this.cachedRateLimits = result;
    this.cachedAt = Date.now();
    return result;
  }

  ensureStarted() {
    if (this.child && !this.child.killed) return Promise.resolve();
    if (this.startPromise) return this.startPromise;

    this.startPromise = new Promise((resolve, reject) => {
      const child = spawn(findCodexBinary(), ['app-server', '--stdio'], {
        stdio: ['pipe', 'pipe', 'pipe']
      });
      this.child = child;
      this.buffer = '';

      child.stdout.setEncoding('utf8');
      child.stdout.on('data', chunk => this.handleOutput(chunk));
      // Always drain stderr so the child cannot block on a full pipe.
      child.stderr.resume();
      child.once('error', err => {
        this.handleExit(err);
        reject(err);
      });
      child.once('exit', (code, signal) => {
        const err = new Error(`Codex app-server 已退出 (${signal || code || 'unknown'})`);
        this.handleExit(err);
      });

      this.request('initialize', {
        clientInfo: { name: 'token-usage-tracker', version: '0.1.0' },
        capabilities: null
      }, true).then(() => {
        this.write({ method: 'initialized' });
        resolve();
      }).catch(reject).finally(() => {
        this.startPromise = null;
      });
    });
    return this.startPromise;
  }

  request(method, params, duringStartup = false) {
    if (!duringStartup && (!this.child || this.child.killed)) {
      return Promise.reject(new Error('Codex app-server 未连接'));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} 请求超时`));
      }, REQUEST_TIMEOUT_MS);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.write({ id, method, params });
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  write(message) {
    if (!this.child?.stdin?.writable) throw new Error('Codex app-server 输入流不可用');
    this.child.stdin.write(JSON.stringify(message) + '\n');
  }

  handleOutput(chunk) {
    this.buffer += chunk;
    let newline;
    while ((newline = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, newline).trim();
      this.buffer = this.buffer.slice(newline + 1);
      if (!line) continue;
      let message;
      try { message = JSON.parse(line); } catch { continue; }
      if (message.id == null) continue;
      const pending = this.pending.get(message.id);
      if (!pending) continue;
      clearTimeout(pending.timer);
      this.pending.delete(message.id);
      if (message.error) pending.reject(new Error(message.error.message || 'Codex 请求失败'));
      else pending.resolve(message.result);
    }
  }

  handleExit(err) {
    if (this.child) {
      this.child.removeAllListeners();
      this.child = null;
    }
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(err);
    }
    this.pending.clear();
    this.startPromise = null;
    this.cachedRateLimits = null;
  }

  dispose() {
    if (this.child && !this.child.killed) this.child.kill();
    this.handleExit(new Error('Codex app-server 客户端已关闭'));
  }
}

module.exports = new CodexAppServerClient();
module.exports.findCodexBinary = findCodexBinary;
