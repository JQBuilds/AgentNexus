const { Notification } = require('electron');

const DEFAULT_NOTIFICATIONS = {
  enabled: true,
  backgroundOnly: true,
  privacyMode: true,
  categories: {
    codexCompleted: true,
    codexFailed: true,
    reviewSubmitted: true,
    approvalRequired: true,
    sessionCompleted: true,
    updateAvailable: true,
  },
};

function mergeNotificationPrefs(raw) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const cats = input.categories && typeof input.categories === 'object' ? input.categories : {};
  return {
    enabled: typeof input.enabled === 'boolean' ? input.enabled : DEFAULT_NOTIFICATIONS.enabled,
    backgroundOnly: typeof input.backgroundOnly === 'boolean' ? input.backgroundOnly : DEFAULT_NOTIFICATIONS.backgroundOnly,
    privacyMode: typeof input.privacyMode === 'boolean' ? input.privacyMode : DEFAULT_NOTIFICATIONS.privacyMode,
    categories: {
      codexCompleted: typeof cats.codexCompleted === 'boolean' ? cats.codexCompleted : true,
      codexFailed: typeof cats.codexFailed === 'boolean' ? cats.codexFailed : true,
      reviewSubmitted: typeof cats.reviewSubmitted === 'boolean' ? cats.reviewSubmitted : true,
      approvalRequired: typeof cats.approvalRequired === 'boolean' ? cats.approvalRequired : true,
      sessionCompleted: typeof cats.sessionCompleted === 'boolean' ? cats.sessionCompleted : true,
      updateAvailable: typeof cats.updateAvailable === 'boolean' ? cats.updateAvailable : true,
    },
  };
}

class NotificationManager {
  constructor({ getPrefs, isWindowFocused, onActivate, iconPath, smoke = false }) {
    this.getPrefs = getPrefs;
    this.isWindowFocused = isWindowFocused;
    this.onActivate = onActivate;
    this.iconPath = iconPath;
    this.smoke = smoke;
    this.seenIds = new Set();
    this.lastByCategory = new Map();
    this.cooldownMs = 3000;
  }

  _remember(dedupeKey) {
    if (!dedupeKey) return true;
    if (this.seenIds.has(dedupeKey)) return false;
    this.seenIds.add(dedupeKey);
    if (this.seenIds.size > 600) {
      const first = this.seenIds.values().next().value;
      if (first) this.seenIds.delete(first);
    }
    return true;
  }

  notify({ category, dedupeKey, title, body, safeBody, target, force = false }) {
    if (this.smoke) return false;
    const prefs = mergeNotificationPrefs(this.getPrefs());
    if (!force) {
      if (!prefs.enabled) return false;
      if (category && prefs.categories[category] === false) return false;
      if (prefs.backgroundOnly && this.isWindowFocused()) return false;
      if (dedupeKey && !this._remember(dedupeKey)) return false;
      const now = Date.now();
      const prev = this.lastByCategory.get(category || 'general') || 0;
      if (now - prev < this.cooldownMs) return false;
      this.lastByCategory.set(category || 'general', now);
    }
    if (!Notification.isSupported()) return false;
    const finalBody = (prefs.privacyMode && !force) ? (safeBody || '请打开 Agent Nexus 查看详情。') : (body || safeBody || '');
    try {
      const n = new Notification({
        title: String(title || 'Agent Nexus').slice(0, 120),
        body: String(finalBody).slice(0, 220),
        icon: this.iconPath || undefined,
        silent: false,
      });
      n.on('click', () => {
        try { this.onActivate(target || { page: 'observe' }); } catch {}
      });
      n.show();
      return true;
    } catch {
      return false;
    }
  }

  handleCollaborationEvent(event) {
    if (!event || typeof event !== 'object') return false;
    const type = event.event_type;
    // Never notify on noisy per-tool events
    if (type === 'tool.started' || type === 'tool.completed' || type === 'task.progress') return false;

    const sessionId = event.collaboration_session_id || '';
    const taskId = event.task_id || '';
    const sourceAgent = event.source_agent || 'Codex';
    const target = { page: 'observe', sessionId };
    const prefix = event.host !== 'local' && typeof event.host === 'string' &&
      /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(event.host)
      ? `[${event.host}] ` : '';

    if (type === 'task.completed' && sourceAgent.toLowerCase() === 'codex') {
      return this.notify({
        category: 'codexCompleted',
        dedupeKey: `collab:${event.event_id}`,
        title: prefix + 'Codex 任务已完成',
        safeBody: `会话 ${sessionId || '当前协作'} 中的任务 ${taskId || ''} 已完成。`,
        body: `${sessionId} · ${(event.summary || '任务执行完成').slice(0, 140)}`,
        target,
      });
    }
    if (type === 'task.failed' && sourceAgent.toLowerCase() === 'codex') {
      return this.notify({
        category: 'codexFailed',
        dedupeKey: `collab:${event.event_id}`,
        title: prefix + 'Codex 任务执行失败',
        safeBody: `会话 ${sessionId || '当前协作'} 中有任务执行失败，请打开查看。`,
        body: `${sessionId} · ${(event.summary || '任务执行失败').slice(0, 140)}`,
        target,
      });
    }
    if (type === 'review.completed') {
      const decision = event.payload?.decision || event.status || '已提交';
      return this.notify({
        category: 'reviewSubmitted',
        dedupeKey: `collab:${event.event_id}`,
        title: prefix + 'Antigravity 已提交审查结论',
        safeBody: `会话 ${sessionId || '当前协作'} 审查结果：${decision}。`,
        body: `${sessionId} (${decision}) · ${(event.summary || '').slice(0, 120)}`,
        target,
      });
    }
    if (type === 'approval.requested') {
      return this.notify({
        category: 'approvalRequired',
        dedupeKey: `collab:${event.event_id}`,
        title: prefix + '需要人工审批',
        safeBody: `会话 ${sessionId || '当前协作'} 正在等待人工确认。`,
        body: `${sessionId} · ${(event.summary || '请打开确认审批请求').slice(0, 140)}`,
        target,
      });
    }
    if (type === 'session.completed') {
      return this.notify({
        category: 'sessionCompleted',
        dedupeKey: `collab:${event.event_id}`,
        title: prefix + '多 Agent 协作已结束',
        safeBody: `协作会话 ${sessionId || ''} 已标记完成。`,
        body: `${sessionId} · ${(event.summary || '协作会话已完成').slice(0, 140)}`,
        target,
      });
    }
    return false;
  }

  handleRunUpdate(run) {
    if (!run || typeof run !== 'object') return false;
    if (run.status === 'waiting_approval' && run.approval?.approval_id) {
      return this.notify({
        category: 'approvalRequired',
        dedupeKey: `run-approval:${run.id}:${run.approval.approval_id}`,
        title: '独立任务等待人工审批',
        safeBody: '有一项本地执行操作需要你的审批，请打开 Agent Nexus 确认。',
        body: `步骤 ${run.approval.step || ''}：${(run.approval.reason || '等待确认').slice(0, 120)}`,
        target: { page: 'chat', conversation: run.conversation },
      });
    }
    if (run.status === 'failed') {
      return this.notify({
        category: 'codexFailed',
        dedupeKey: `run-failed:${run.id}:${run.ended || ''}`,
        title: '独立任务执行失败',
        safeBody: '有一项独立任务未能完成，请打开查看错误详情。',
        body: (run.error || '任务执行失败').slice(0, 140),
        target: { page: 'chat', conversation: run.conversation },
      });
    }
    return false;
  }
}

module.exports = {
  DEFAULT_NOTIFICATIONS,
  mergeNotificationPrefs,
  NotificationManager,
};
