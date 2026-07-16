;(function () {
  const api = window.api;
  const root = document.getElementById('island');
  const quotaButton = document.getElementById('quota-button');
  const taskButton = document.getElementById('task-button');
  const taskLabel = document.getElementById('task-label');
  const taskMeta = document.getElementById('task-meta');
  const taskTitle = document.getElementById('task-title');
  let currentThreadId = '';
  let loading = false;
  let timer = null;

  function applyTheme(theme) {
    const next = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = next;
    document.documentElement.style.colorScheme = next;
  }

  function formatWindow(minutes) {
    if (!minutes) return 'Codex 额度';
    if (minutes <= 60) return `${minutes} 分钟额度`;
    if (minutes < 1440) return `${Math.round(minutes / 60)} 小时额度`;
    return `${Math.round(minutes / 1440)} 天额度`;
  }

  function formatReset(quota) {
    if (quota?.resetAfterSeconds == null) return '等待重置时间';
    const mins = Math.max(0, Math.ceil(quota.resetAfterSeconds / 60));
    if (mins >= 1440) return `${Math.floor(mins / 1440)}天后重置`;
    if (mins >= 60) return `${Math.floor(mins / 60)}时${mins % 60}分后`;
    return `${mins}分后重置`;
  }

  function relativeTime(timestamp) {
    if (!timestamp) return '最近更新';
    const diff = Math.max(0, Date.now() - timestamp);
    if (diff < 60_000) return '刚刚';
    if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
    if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
    return `${Math.floor(diff / 86_400_000)} 天前`;
  }

  function compactTokens(value) {
    const number = Number(value) || 0;
    if (number >= 100_000_000) return `${(number / 100_000_000).toFixed(1)}亿`;
    if (number >= 10_000) return `${(number / 10_000).toFixed(1)}万`;
    return number.toLocaleString('zh-CN');
  }

  function renderQuotaItem(elementId, quota, fallbackLabel, fallbackUsage = null) {
    const item = document.getElementById(elementId);
    const ring = item.querySelector('.quota-ring');
    const value = ring.querySelector('strong');
    const label = item.querySelector('.quota-copy strong');
    const reset = item.querySelector('.quota-copy small');
    ring.className = 'quota-ring';
    if (!quota) {
      ring.classList.add('unavailable');
      ring.style.setProperty('--quota-value', '0%');
      const hasUsage = Number(fallbackUsage) > 0;
      const usageText = hasUsage ? compactTokens(fallbackUsage) : '';
      ring.setAttribute('aria-label', hasUsage
        ? `${fallbackLabel}额度服务未提供，近 ${fallbackLabel}已用 ${usageText} Token`
        : `${fallbackLabel}额度暂不可用`);
      value.textContent = hasUsage ? '用量' : '—';
      label.textContent = fallbackLabel;
      reset.textContent = hasUsage ? `已用 ${usageText}` : '暂不可用';
      return hasUsage
        ? `${fallbackLabel}额度服务未提供，近 ${fallbackLabel}已用 ${usageText} Token`
        : `${fallbackLabel}额度暂不可用`;
    }
    const remaining = Math.max(0, Math.min(100, Math.round(Number(quota.remainingPercent) || 0)));
    const windowLabel = formatWindow(quota.windowMinutes).replace('额度', '').trim();
    ring.style.setProperty('--quota-value', `${remaining}%`);
    ring.classList.toggle('mid', remaining > 10 && remaining <= 30);
    ring.classList.toggle('low', remaining <= 10);
    ring.setAttribute('aria-label', `${windowLabel}额度剩余 ${remaining}%`);
    value.textContent = `${remaining}%`;
    label.textContent = windowLabel;
    reset.textContent = formatReset(quota);
    return `${windowLabel}额度剩余 ${remaining}%，${formatReset(quota)}`;
  }

  function renderQuota(rateLimits, fiveHourUsage) {
    const quotas = [rateLimits?.primary, rateLimits?.secondary]
      .filter(Boolean);
    const shortQuota = quotas.find(item => Number(item.windowMinutes || 0) < 1440) || null;
    const longQuota = quotas.find(item => Number(item.windowMinutes || 0) >= 1440) || null;
    const primaryText = renderQuotaItem('quota-primary', shortQuota, '5 小时', fiveHourUsage);
    const secondaryText = renderQuotaItem('quota-secondary', longQuota, '7 天');
    quotaButton.setAttribute('aria-label', `${primaryText}；${secondaryText}。点击打开 Token 主界面`);
  }

  function renderTask(threads) {
    const task = Array.isArray(threads) ? threads[0] : null;
    root.classList.toggle('active', Boolean(task?.active));
    currentThreadId = task?.id || '';
    taskButton.disabled = !currentThreadId;
    if (!task) {
      taskLabel.textContent = '最新任务';
      taskMeta.textContent = '暂无任务';
      taskTitle.textContent = '等待新的 Codex 任务';
      taskButton.removeAttribute('title');
      return;
    }
    taskLabel.textContent = task.active ? '正在执行' : '最新任务';
    taskMeta.textContent = task.active ? (task.progressLabel || '处理中') : relativeTime(task.updatedAt);
    taskTitle.textContent = task.title || task.preview || '未命名任务';
    taskButton.title = `打开任务：${taskTitle.textContent}`;
    taskButton.setAttribute('aria-label', `${taskLabel.textContent}，${taskTitle.textContent}，${taskMeta.textContent}。点击打开任务详情`);
  }

  async function load() {
    if (loading || document.hidden) return;
    loading = true;
    try {
      const data = await api.getDashboard('today', null);
      if (!data || data.success === false) throw new Error(data?.error || '数据读取失败');
      renderQuota(data.rateLimits, data.summary?.fiveHours?.totalTokens || 0);
      renderTask(data.activeThreads || []);
    } catch (error) {
      taskMeta.textContent = '同步异常';
      taskTitle.textContent = error.message || '暂时无法读取任务';
    } finally {
      loading = false;
    }
  }

  document.getElementById('quota-button').addEventListener('click', () => api.showMainWindow());
  document.getElementById('hide-button').addEventListener('click', () => api.setIslandVisible(false));
  taskButton.addEventListener('click', async () => {
    if (!currentThreadId) return;
    const result = await api.openCodexThread(currentThreadId);
    if (!result?.success) {
      taskMeta.textContent = '打开失败';
      taskTitle.textContent = result?.error || '无法跳转到任务详情';
    }
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });

  api.onAppThemeChanged(applyTheme);
  api.getAppTheme().then(theme => {
    applyTheme(theme || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  }).catch(() => applyTheme('dark'));

  load();
  timer = setInterval(load, 5000);
  window.addEventListener('beforeunload', () => clearInterval(timer));
})();
