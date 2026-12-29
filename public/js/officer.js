const state = {
  alerts: [],
  selectedAlertId: null,
  pollTimer: null
};

const emptyState = document.getElementById('emptyState');
const tableWrap = document.getElementById('tableWrap');
const alertsBody = document.getElementById('alertsBody');
const alertCount = document.getElementById('alertCount');
const drawerOverlay = document.getElementById('drawerOverlay');
const detailDrawer = document.getElementById('detailDrawer');
const drawerBody = document.getElementById('drawerBody');
const drawerFooter = document.getElementById('drawerFooter');

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function toast(message, isError = false) {
  const el = document.createElement('div');
  el.className = 'toast' + (isError ? ' error' : '');
  el.textContent = message;
  document.getElementById('toastContainer').appendChild(el);
  setTimeout(() => el.remove(), 3400);
}

function formatDateTime(input) {
  if (!input) return 'N/A';
  const d = new Date(String(input).replace(' ', 'T'));
  if (Number.isNaN(d.getTime())) return String(input);
  return d.toLocaleString('en-MY', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
}

function severityBadge(tier, status) {
  if (tier === 'Red') {
    const pulse = status === 'Pending' ? '<span class="pulse-dot"></span>' : '';
    return `<span class="badge badge-red">${pulse}Red</span>`;
  }
  if (tier === 'Orange') {
    return '<span class="badge badge-orange">Orange</span>';
  }
  return '<span class="badge badge-yellow">Yellow</span>';
}

function alertStatusBadge(status) {
  if (status === 'Acknowledged') {
    return '<span class="badge badge-ack">Acknowledged</span>';
  }
  if (status === 'Driver Cancelled') {
    return '<span class="badge badge-cancelled">Driver Cancelled</span>';
  }
  return '<span class="badge badge-pending">Pending</span>';
}

async function api(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    }
  });
  if (res.status === 401) {
    window.location.href = '/login.html';
    throw new Error('Session expired.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Request failed.');
  }
  return data;
}

function updateKpis() {
  document.getElementById('kpiTotal').textContent = state.alerts.length;
  document.getElementById('kpiRed').textContent = state.alerts.filter((a) => a.severityTier === 'Red').length;
  document.getElementById('kpiPending').textContent = state.alerts.filter((a) => a.alertStatus === 'Pending').length;
  document.getElementById('kpiAck').textContent = state.alerts.filter((a) => a.alertStatus === 'Acknowledged').length;
  alertCount.textContent = `${state.alerts.length} alert${state.alerts.length === 1 ? '' : 's'}`;
}

function renderAlerts() {
  updateKpis();

  if (state.alerts.length === 0) {
    emptyState.style.display = 'block';
    tableWrap.style.display = 'none';
    alertsBody.innerHTML = '';
    return;
  }

  emptyState.style.display = 'none';
  tableWrap.style.display = 'block';

  alertsBody.innerHTML = state.alerts.map((a) => {
    const rowClass = a.severityTier === 'Red' && a.alertStatus === 'Pending'
      ? 'clickable row-red-pending'
      : 'clickable';
    return `
      <tr class="${rowClass}" data-id="${a.alertId}">
        <td>${severityBadge(a.severityTier, a.alertStatus)}</td>
        <td><strong>${esc(a.audioClass)}</strong></td>
        <td class="mono">${Number(a.confidenceScore).toFixed(1)}%</td>
        <td><strong>${esc(a.plateNumber)}</strong> <span class="muted-text">${esc(a.model !== 'N/A' ? a.model : '')}</span></td>
        <td class="muted-text">${esc(formatDateTime(a.timestamp))}</td>
        <td>${alertStatusBadge(a.alertStatus)}</td>
      </tr>`;
  }).join('');
}

function renderDrawer(alert) {
  const coords = alert.latitude !== null && alert.longitude !== null
    ? `${Number(alert.latitude).toFixed(6)}, ${Number(alert.longitude).toFixed(6)}`
    : 'Unavailable';

  const actionHtml = alert.actions && alert.actions.length > 0
    ? alert.actions.map((act) => `
        <div class="action-item">
          <strong>${esc(act.actionType)}</strong> by ${esc(act.actorName)}
          <span class="muted-text">${esc(formatDateTime(act.timestamp))}${act.remarks ? ' | ' + esc(act.remarks) : ''}</span>
        </div>`).join('')
    : '<div class="muted-text" style="font-size:12px;">No actions logged yet.</div>';

  drawerBody.innerHTML = `
    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
      ${severityBadge(alert.severityTier, alert.alertStatus)}
      ${alertStatusBadge(alert.alertStatus)}
    </div>

    <div class="detail-grid">
      <div class="detail-item full">
        <div class="detail-label">Event ID</div>
        <div class="detail-value mono">${esc(alert.eventId)}</div>
      </div>
      <div class="detail-item">
        <div class="detail-label">Detected Sound</div>
        <div class="detail-value">${esc(alert.audioClass)}</div>
      </div>
      <div class="detail-item">
        <div class="detail-label">Confidence Score</div>
        <div class="detail-value mono">${Number(alert.confidenceScore).toFixed(2)}%</div>
      </div>
      <div class="detail-item">
        <div class="detail-label">Vehicle Plate</div>
        <div class="detail-value">${esc(alert.plateNumber)}</div>
      </div>
      <div class="detail-item">
        <div class="detail-label">Vehicle Model</div>
        <div class="detail-value">${esc(alert.model)}</div>
      </div>
      <div class="detail-item">
        <div class="detail-label">Edge Device MAC</div>
        <div class="detail-value mono">${esc(alert.macAddress)}</div>
      </div>
      <div class="detail-item">
        <div class="detail-label">Mount Location</div>
        <div class="detail-value">${esc(alert.deviceLocation)}</div>
      </div>
      <div class="detail-item full">
        <div class="detail-label">Coordinates</div>
        <div class="detail-value mono">${esc(coords)}</div>
      </div>
      <div class="detail-item full">
        <div class="detail-label">Recorded Timestamp</div>
        <div class="detail-value">${esc(formatDateTime(alert.timestamp))}</div>
      </div>
    </div>

    <div class="drawer-section-title">Action History</div>
    <div class="action-list">${actionHtml}</div>
  `;

  if (alert.alertStatus === 'Pending') {
    drawerFooter.innerHTML = `
      <span class="muted-text" style="font-size:12px;">Pending officer confirmation</span>
      <button id="drawerAckBtn" type="button" class="btn btn-primary">Acknowledge</button>
    `;
    document.getElementById('drawerAckBtn').addEventListener('click', () => acknowledgeAlert(alert.alertId));
  } else {
    drawerFooter.innerHTML = `
      <span class="muted-text" style="font-size:12px;">Status recorded as ${esc(alert.alertStatus)}</span>
      <button type="button" class="btn btn-secondary" disabled>Acknowledged</button>
    `;
  }
}

function openDrawer(alertId) {
  const alert = state.alerts.find((a) => a.alertId === alertId);
  if (!alert) return;
  state.selectedAlertId = alertId;
  renderDrawer(alert);
  drawerOverlay.classList.add('open');
  detailDrawer.classList.add('open');
  detailDrawer.setAttribute('aria-hidden', 'false');
}

function closeDrawer() {
  state.selectedAlertId = null;
  drawerOverlay.classList.remove('open');
  detailDrawer.classList.remove('open');
  detailDrawer.setAttribute('aria-hidden', 'true');
}

async function acknowledgeAlert(alertId) {
  const btn = document.getElementById('drawerAckBtn');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Saving...';
  }
  try {
    await api(`/api/alerts/${alertId}/acknowledge`, { method: 'PATCH' });
    toast('Alert acknowledged and logged.');
    await loadAlerts();
  } catch (err) {
    toast(err.message, true);
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Acknowledge';
    }
  }
}

async function loadAlerts() {
  try {
    const data = await api('/api/alerts');
    state.alerts = data.alerts;
    renderAlerts();

    const now = new Date().toLocaleTimeString('en-MY', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    document.getElementById('liveStatusText').textContent = 'Live feed active';
    document.getElementById('lastChecked').textContent = `Updated ${now}`;

    if (state.selectedAlertId !== null) {
      const updated = state.alerts.find((a) => a.alertId === state.selectedAlertId);
      if (updated) {
        renderDrawer(updated);
      } else {
        closeDrawer();
      }
    }
  } catch (err) {
    document.getElementById('liveStatusText').textContent = 'Reconnecting...';
  }
}

alertsBody.addEventListener('click', (e) => {
  const row = e.target.closest('tr[data-id]');
  if (row) openDrawer(Number(row.dataset.id));
});

document.getElementById('drawerClose').addEventListener('click', closeDrawer);
drawerOverlay.addEventListener('click', closeDrawer);

document.getElementById('logoutBtn').addEventListener('click', async () => {
  clearInterval(state.pollTimer);
  await fetch('/api/auth/logout', { method: 'POST' });
  window.location.href = '/login.html';
});

(async function init() {
  try {
    const me = await api('/api/auth/me');
    document.getElementById('currentUser').textContent = me.user.username;
    document.getElementById('userAvatar').textContent = me.user.username.charAt(0).toUpperCase();
    await loadAlerts();

    const params = new URLSearchParams(window.location.search);
    const linkedId = Number(params.get('alertId'));
    if (Number.isInteger(linkedId) && linkedId > 0) {
      openDrawer(linkedId);
    }

    state.pollTimer = setInterval(loadAlerts, 3000);
  } catch (err) {
    toast(err.message, true);
  }
})();
