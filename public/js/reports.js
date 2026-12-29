const state = {
  lastValidQuery: null,
  rows: []
};

const startDateInput = document.getElementById('startDate');
const endDateInput = document.getElementById('endDate');
const severitySelect = document.getElementById('severitySelect');
const filterForm = document.getElementById('filterForm');
const filterError = document.getElementById('filterError');
const exportPdfBtn = document.getElementById('exportPdfBtn');
const exportExcelBtn = document.getElementById('exportExcelBtn');
const emptyState = document.getElementById('emptyState');
const tableWrap = document.getElementById('tableWrap');
const reportsBody = document.getElementById('reportsBody');
const rowCount = document.getElementById('rowCount');
const reportHeading = document.getElementById('reportHeading');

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

function showFilterError(msg) {
  filterError.textContent = msg;
  filterError.classList.add('show');
}

function clearFilterError() {
  filterError.textContent = '';
  filterError.classList.remove('show');
}

function setExportEnabled(enabled) {
  exportPdfBtn.disabled = !enabled;
  exportExcelBtn.disabled = !enabled;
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
    minute: '2-digit'
  });
}

function severityBadge(tier) {
  if (tier === 'Red') return '<span class="badge badge-red">Red</span>';
  if (tier === 'Orange') return '<span class="badge badge-orange">Orange</span>';
  if (tier === 'Yellow') return '<span class="badge badge-yellow">Yellow</span>';
  return '<span class="badge badge-grey">Grey</span>';
}

function statusBadge(status) {
  if (status === 'Acknowledged') return '<span class="badge badge-ack">Acknowledged</span>';
  if (status === 'Driver Cancelled') return '<span class="badge badge-cancelled">Driver Cancelled</span>';
  if (status === 'Pending') return '<span class="badge badge-pending">Pending</span>';
  return `<span class="badge badge-grey">${esc(status)}</span>`;
}

function localDateIso(d) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function updateCounts(counts) {
  document.getElementById('cntCollisions').textContent = counts.collisionsTotal;
  document.getElementById('cntRed').textContent = counts.red;
  document.getElementById('cntOrange').textContent = counts.orange;
  document.getElementById('cntYellow').textContent = counts.yellow;
  document.getElementById('cntGrey').textContent = counts.grey;
}

function renderRows(rows, severity) {
  state.rows = rows;
  rowCount.textContent = `${rows.length} row${rows.length === 1 ? '' : 's'}`;
  reportHeading.textContent = severity === 'Grey'
    ? 'Suppressed Grey Telemetry Logs'
    : 'Matching Incident Records';

  if (rows.length === 0) {
    emptyState.style.display = 'block';
    tableWrap.style.display = 'none';
    reportsBody.innerHTML = '';
    setExportEnabled(false);
    return;
  }

  emptyState.style.display = 'none';
  tableWrap.style.display = 'block';
  setExportEnabled(true);

  reportsBody.innerHTML = rows.map((r) => `
    <tr>
      <td class="mono">${esc(r.eventId)}</td>
      <td class="muted-text">${esc(formatDateTime(r.timestamp))}</td>
      <td><strong>${esc(r.plateNumber || 'Unassigned')}</strong></td>
      <td class="mono">${esc(r.macAddress || 'N/A')}</td>
      <td>${esc(r.audioClass)}</td>
      <td class="mono">${Number(r.confidenceScore).toFixed(1)}%</td>
      <td>${severityBadge(r.severityTier)}</td>
      <td>${statusBadge(r.alertStatus)}</td>
    </tr>`).join('');
}

async function runSearch() {
  clearFilterError();
  const start = startDateInput.value;
  const end = endDateInput.value;
  const severity = severitySelect.value;

  if (!start || !end) {
    showFilterError('Please select both a start date and an end date.');
    state.lastValidQuery = null;
    setExportEnabled(false);
    return;
  }
  if (end < start) {
    showFilterError('End date cannot be earlier than start date.');
    state.lastValidQuery = null;
    setExportEnabled(false);
    return;
  }

  const params = new URLSearchParams({ start, end, severity });
  try {
    const res = await fetch(`/api/reports?${params.toString()}`);
    if (res.status === 401) {
      window.location.href = '/login.html';
      return;
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      showFilterError(data.error || 'Could not load report.');
      state.lastValidQuery = null;
      setExportEnabled(false);
      return;
    }

    state.lastValidQuery = { start, end, severity };
    updateCounts(data.counts);
    renderRows(data.rows, severity);
  } catch (err) {
    showFilterError('Cannot reach the server. Check that node server.js is running.');
    setExportEnabled(false);
  }
}

async function downloadExport(type) {
  if (!state.lastValidQuery || state.rows.length === 0) return;

  const btn = type === 'pdf' ? exportPdfBtn : exportExcelBtn;
  const originalLabel = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Generating...';

  const params = new URLSearchParams(state.lastValidQuery);
  const endpoint = type === 'pdf' ? '/api/reports/export/pdf' : '/api/reports/export/excel';

  try {
    const res = await fetch(`${endpoint}?${params.toString()}`);
    if (res.status === 401) {
      window.location.href = '/login.html';
      return;
    }
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || 'Export failed. Download cancelled.');
    }

    const blob = await res.blob();
    const disposition = res.headers.get('Content-Disposition') || '';
    const match = disposition.match(/filename="([^"]+)"/);
    const filename = match ? match[1] : `crashecho_report.${type === 'pdf' ? 'pdf' : 'xlsx'}`;

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);

    toast(`${type === 'pdf' ? 'PDF' : 'Excel'} report downloaded and logged in ActionLog.`);
  } catch (err) {
    toast(err.message, true);
  } finally {
    btn.textContent = originalLabel;
    btn.disabled = state.rows.length === 0;
  }
}

filterForm.addEventListener('submit', (e) => {
  e.preventDefault();
  runSearch();
});

exportPdfBtn.addEventListener('click', () => downloadExport('pdf'));
exportExcelBtn.addEventListener('click', () => downloadExport('excel'));

document.getElementById('logoutBtn').addEventListener('click', async () => {
  await fetch('/api/auth/logout', { method: 'POST' });
  window.location.href = '/login.html';
});

(async function init() {
  try {
    const meRes = await fetch('/api/auth/me');
    if (meRes.status === 401) {
      window.location.href = '/login.html';
      return;
    }
    const me = await meRes.json();
    document.getElementById('currentUser').textContent = me.user.username;
    document.getElementById('userAvatar').textContent = me.user.username.charAt(0).toUpperCase();

    const now = new Date();
    const firstOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    startDateInput.value = localDateIso(firstOfMonth);
    endDateInput.value = localDateIso(now);

    await runSearch();
  } catch (err) {
    toast('Failed to initialize reports page.', true);
  }
})();
