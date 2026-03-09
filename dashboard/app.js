/* globals auth0, Chart, APP_CONFIG */

'use strict';

const cfg = window.APP_CONFIG;
const API = cfg.apiUrl.replace(/\/$/, '');

let auth0Client = null;
let accessToken = null;
let responseChart = null;
let currentMonitorId = null;

// ------------------------------------------------------------------ Auth

async function initAuth() {
  auth0Client = await auth0.createAuth0Client({
    domain: cfg.auth0Domain,
    clientId: cfg.auth0ClientId,
    authorizationParams: {
      redirect_uri: window.location.origin,
      audience: cfg.auth0Audience,
    },
  });

  if (window.location.search.includes('code=')) {
    await auth0Client.handleRedirectCallback();
    window.history.replaceState({}, document.title, window.location.pathname);
  }

  const isAuthenticated = await auth0Client.isAuthenticated();
  if (isAuthenticated) {
    accessToken = await auth0Client.getTokenSilently({ authorizationParams: { audience: cfg.auth0Audience } });
    const user = await auth0Client.getUser();
    el('user-email').textContent = user?.email ?? '';
    el('logout-btn').hidden = false;
    el('login-btn').hidden = true;
    showView('monitors-view');
    loadMonitors();
  } else {
    showView(null);
    el('login-btn').hidden = false;
    el('logout-btn').hidden = true;
  }
}

// ------------------------------------------------------------------ API

async function apiFetch(path, options = {}) {
  const res = await fetch(`${API}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
      ...(options.headers ?? {}),
    },
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error ?? res.statusText);
  }
  return res.json();
}

// ------------------------------------------------------------------ Views

function el(id) { return document.getElementById(id); }

function showView(viewId) {
  for (const id of ['loading-view', 'monitors-view', 'detail-view']) {
    el(id).hidden = id !== viewId;
  }
}

// ------------------------------------------------------------------ Monitor list

async function loadMonitors() {
  showView('loading-view');
  try {
    const monitors = await apiFetch('/monitors');
    renderMonitorList(monitors);
    showView('monitors-view');
  } catch (e) {
    el('monitor-list').innerHTML = `<p class="empty-state">エラー: ${e.message}</p>`;
    showView('monitors-view');
  }
}

function renderMonitorList(monitors) {
  const list = el('monitor-list');
  if (monitors.length === 0) {
    list.innerHTML = '<p class="empty-state">モニターが登録されていません。</p>';
    return;
  }

  list.innerHTML = monitors.map(m => {
    const st = m.status;
    const status = st?.current_status ?? 'unknown';
    const target = m.type === 'http' ? m.url : `${m.host}:${m.port}`;
    const lastChecked = st?.last_checked_at ? formatRelative(st.last_checked_at) : '未チェック';
    const rt = st?.avg_response_time_ms_24h != null ? `${st.avg_response_time_ms_24h} ms` : '-';
    return `
      <div class="monitor-card ${status}" data-id="${m.monitor_id}">
        <span class="status-badge ${status}">${status === 'up' ? 'UP' : status === 'down' ? 'DOWN' : '-'}</span>
        <div class="monitor-info">
          <div class="monitor-name">${esc(m.name)}</div>
          <div class="monitor-url">${esc(target ?? '')}</div>
        </div>
        <div class="monitor-stats">
          <div class="stat"><div class="stat-label">24h</div><div class="stat-value">${st ? st.uptime_24h + '%' : '-'}</div></div>
          <div class="stat"><div class="stat-label">7d</div><div class="stat-value">${st ? st.uptime_7d + '%' : '-'}</div></div>
          <div class="stat"><div class="stat-label">30d</div><div class="stat-value">${st ? st.uptime_30d + '%' : '-'}</div></div>
          <div class="stat"><div class="stat-label">応答時間</div><div class="stat-value">${rt}</div></div>
          <div class="stat"><div class="stat-label">最終確認</div><div class="stat-value">${lastChecked}</div></div>
        </div>
      </div>`;
  }).join('');

  list.querySelectorAll('.monitor-card').forEach(card => {
    card.addEventListener('click', () => loadDetail(card.dataset.id));
  });
}

// ------------------------------------------------------------------ Detail view

async function loadDetail(monitorId) {
  currentMonitorId = monitorId;
  showView('loading-view');

  try {
    const now = new Date();
    const [monitor, history] = await Promise.all([
      apiFetch(`/monitors/${monitorId}`),
      apiFetch(`/monitors/${monitorId}/history?year=${now.getUTCFullYear()}&month=${now.getUTCMonth() + 1}`),
    ]);
    renderDetail(monitor, history.results ?? []);
    showView('detail-view');
  } catch (e) {
    alert(`エラー: ${e.message}`);
    showView('monitors-view');
  }
}

function renderDetail(monitor, results) {
  const st = monitor.status;
  const status = st?.current_status ?? 'unknown';
  const target = monitor.type === 'http' ? monitor.url : `${monitor.host}:${monitor.port}`;

  el('detail-content').innerHTML = `
    <div class="detail-header">
      <span class="status-badge ${status}">${status === 'up' ? 'UP' : 'DOWN'}</span>
      <h2>${esc(monitor.name)}</h2>
    </div>
    <div class="detail-stats">
      <div class="detail-stat"><div class="detail-stat-label">URL / ホスト</div><div class="detail-stat-value">${esc(target ?? '')}</div></div>
      <div class="detail-stat"><div class="detail-stat-label">稼働率 24h</div><div class="detail-stat-value">${st ? st.uptime_24h + '%' : '-'}</div></div>
      <div class="detail-stat"><div class="detail-stat-label">稼働率 7d</div><div class="detail-stat-value">${st ? st.uptime_7d + '%' : '-'}</div></div>
      <div class="detail-stat"><div class="detail-stat-label">稼働率 30d</div><div class="detail-stat-value">${st ? st.uptime_30d + '%' : '-'}</div></div>
      <div class="detail-stat"><div class="detail-stat-label">平均応答 24h</div><div class="detail-stat-value">${st?.avg_response_time_ms_24h != null ? st.avg_response_time_ms_24h + ' ms' : '-'}</div></div>
      <div class="detail-stat"><div class="detail-stat-label">チェック間隔</div><div class="detail-stat-value">${monitor.interval_minutes} 分</div></div>
      <div class="detail-stat"><div class="detail-stat-label">最終確認</div><div class="detail-stat-value">${st ? formatRelative(st.last_checked_at) : '-'}</div></div>
    </div>
    <div class="detail-actions">
      <button class="btn-primary" id="edit-monitor-btn">編集</button>
      <button class="btn-danger" id="delete-monitor-btn">削除</button>
    </div>`;

  el('edit-monitor-btn').addEventListener('click', () => openModal(monitor));
  el('delete-monitor-btn').addEventListener('click', () => deleteMonitor(monitor.monitor_id, monitor.name));

  // Chart: last 24 hours
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const recent = results.filter(r => r.checked_at >= cutoff && r.response_time_ms != null);

  if (responseChart) responseChart.destroy();
  responseChart = new Chart(el('response-chart'), {
    type: 'line',
    data: {
      labels: recent.map(r => formatTime(r.checked_at)),
      datasets: [{
        label: '応答時間 (ms)',
        data: recent.map(r => r.response_time_ms),
        borderColor: '#4f46e5',
        backgroundColor: 'rgba(79,70,229,0.08)',
        tension: 0.3,
        pointRadius: 2,
        fill: true,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      plugins: { legend: { display: false } },
      scales: {
        y: { beginAtZero: true, title: { display: true, text: 'ms' } },
        x: { ticks: { maxTicksLimit: 12 } },
      },
    },
  });

  // Incidents: status change events
  const incidents = [];
  for (let i = 1; i < results.length; i++) {
    if (results[i].status !== results[i - 1].status) {
      incidents.push(results[i]);
    }
  }
  incidents.reverse();

  el('incident-list').innerHTML = `
    <h3>直近のステータス変化</h3>
    ${incidents.length === 0 ? '<p style="color:#9ca3af;font-size:.875rem">今月のステータス変化なし</p>' : `
    <table class="incident-table">
      <thead><tr><th>日時</th><th>ステータス</th><th>エラー内容</th></tr></thead>
      <tbody>
        ${incidents.map(r => `
          <tr>
            <td>${formatDateTime(r.checked_at)}</td>
            <td><span class="status-badge ${r.status}">${r.status.toUpperCase()}</span></td>
            <td>${esc(r.error_message ?? '-')}</td>
          </tr>`).join('')}
      </tbody>
    </table>`}`;
}

// ------------------------------------------------------------------ Modal

function openModal(monitor = null) {
  const form = el('monitor-form');
  form.reset();
  el('modal-title').textContent = monitor ? 'モニター編集' : 'モニター追加';
  form.dataset.monitorId = monitor?.monitor_id ?? '';

  if (monitor) {
    form.elements.name.value = monitor.name;
    form.elements.type.value = monitor.type;
    form.elements.url.value = monitor.url ?? '';
    form.elements.host.value = monitor.host ?? '';
    form.elements.port.value = monitor.port ?? '';
    form.elements.interval_minutes.value = monitor.interval_minutes;
    form.elements.timeout_seconds.value = monitor.timeout_seconds;
    form.elements.expected_status_codes.value = monitor.expected_status_codes.join(',');
    form.elements.keyword.value = monitor.keyword ?? '';
    form.elements.notification_emails.value = monitor.notification_emails.join(',');
    form.elements.enabled.checked = monitor.enabled;
  }

  toggleTypeFields(form.elements.type.value);
  el('modal-overlay').hidden = false;
}

function closeModal() {
  el('modal-overlay').hidden = true;
}

function toggleTypeFields(type) {
  el('url-field').hidden = type !== 'http';
  el('host-field').hidden = type !== 'tcp';
  el('port-field').hidden = type !== 'tcp';
}

async function submitMonitor(e) {
  e.preventDefault();
  const form = e.target;
  const monitorId = form.dataset.monitorId;
  const type = form.elements.type.value;

  const body = {
    name: form.elements.name.value.trim(),
    type,
    interval_minutes: parseInt(form.elements.interval_minutes.value, 10),
    timeout_seconds: parseInt(form.elements.timeout_seconds.value, 10),
    expected_status_codes: form.elements.expected_status_codes.value
      .split(',').map(s => parseInt(s.trim(), 10)).filter(n => !isNaN(n)),
    keyword: form.elements.keyword.value.trim() || null,
    notification_emails: form.elements.notification_emails.value
      .split(',').map(s => s.trim()).filter(Boolean),
    enabled: form.elements.enabled.checked,
  };

  if (type === 'http') {
    body.url = form.elements.url.value.trim();
  } else {
    body.host = form.elements.host.value.trim();
    body.port = parseInt(form.elements.port.value, 10);
  }

  try {
    if (monitorId) {
      await apiFetch(`/monitors/${monitorId}`, { method: 'PUT', body: JSON.stringify(body) });
    } else {
      await apiFetch('/monitors', { method: 'POST', body: JSON.stringify(body) });
    }
    closeModal();
    if (monitorId && currentMonitorId === monitorId) {
      loadDetail(monitorId);
    } else {
      loadMonitors();
    }
  } catch (err) {
    alert(`保存に失敗しました: ${err.message}`);
  }
}

async function deleteMonitor(monitorId, name) {
  if (!confirm(`「${name}」を削除しますか？`)) return;
  try {
    await apiFetch(`/monitors/${monitorId}`, { method: 'DELETE' });
    currentMonitorId = null;
    loadMonitors();
    showView('monitors-view');
  } catch (err) {
    alert(`削除に失敗しました: ${err.message}`);
  }
}

// ------------------------------------------------------------------ Utilities

function esc(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function currentTz() {
  return localStorage.getItem('hc_timezone') ?? 'Asia/Tokyo';
}

function formatDateTime(iso) {
  return new Intl.DateTimeFormat('ja-JP', {
    timeZone: currentTz(),
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hour12: false,
  }).format(new Date(iso));
}

function formatTime(iso) {
  return new Intl.DateTimeFormat('ja-JP', {
    timeZone: currentTz(),
    hour: '2-digit', minute: '2-digit',
    hour12: false,
  }).format(new Date(iso));
}

function formatRelative(iso) {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'たった今';
  if (mins < 60) return `${mins} 分前`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} 時間前`;
  return `${Math.floor(hours / 24)} 日前`;
}

// ------------------------------------------------------------------ Boot

document.addEventListener('DOMContentLoaded', async () => {
  const tzSelect = el('tz-select');
  tzSelect.value = currentTz();
  tzSelect.addEventListener('change', () => {
    localStorage.setItem('hc_timezone', tzSelect.value);
    if (currentMonitorId) {
      loadDetail(currentMonitorId);
    }
  });

  el('login-btn').addEventListener('click', () =>
    auth0Client.loginWithRedirect());
  el('logout-btn').addEventListener('click', () =>
    auth0Client.logout({ logoutParams: { returnTo: window.location.origin } }));
  el('add-monitor-btn').addEventListener('click', () => openModal());
  el('back-btn').addEventListener('click', () => {
    currentMonitorId = null;
    loadMonitors();
  });
  el('modal-cancel-btn').addEventListener('click', closeModal);
  el('modal-overlay').addEventListener('click', e => { if (e.target === el('modal-overlay')) closeModal(); });
  el('monitor-form').addEventListener('submit', submitMonitor);
  el('monitor-form').elements.type.addEventListener('change', e => toggleTypeFields(e.target.value));

  await initAuth();
});
