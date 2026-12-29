const state = {
  tab: 'vehicles',
  user: null,
  vehicles: [],
  devices: [],
  users: [],
  editingId: null,
  pendingDelete: null
};

const navButtons = document.querySelectorAll('.nav-item[data-tab]');
const pageTitle = document.getElementById('pageTitle');
const pageSubtitle = document.getElementById('pageSubtitle');
const addBtn = document.getElementById('addBtn');
const addBtnLabel = document.getElementById('addBtnLabel');
const sectionTitle = document.getElementById('sectionTitle');
const recordCount = document.getElementById('recordCount');
const tableHead = document.getElementById('tableHead');
const tableBody = document.getElementById('tableBody');

const formModal = document.getElementById('formModal');
const modalTitle = document.getElementById('modalTitle');
const modalForm = document.getElementById('modalForm');
const modalFields = document.getElementById('modalFields');
const modalError = document.getElementById('modalError');
const modalSave = document.getElementById('modalSave');

const deleteModal = document.getElementById('deleteModal');
const deleteText = document.getElementById('deleteText');
const deleteConfirm = document.getElementById('deleteConfirm');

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

function statusBadge(status) {
  return status === 'Active'
    ? '<span class="badge badge-active">Active</span>'
    : '<span class="badge badge-inactive">Inactive</span>';
}

function formatCoord(lat, lng) {
  if (lat === null || lat === undefined || lng === null || lng === undefined) {
    return '<span class="muted-text">Not set</span>';
  }
  return `<span class="mono">${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)}</span>`;
}

function updateKpis() {
  document.getElementById('kpiVehicles').textContent = state.vehicles.length;
  document.getElementById('kpiDevices').textContent = state.devices.length;
  document.getElementById('kpiPaired').textContent = state.devices.filter((d) => d.vehicleId !== null).length;
  document.getElementById('kpiUsers').textContent = state.users.length;
}

async function loadAllData() {
  const [veh, dev, usr] = await Promise.all([
    api('/api/vehicles'),
    api('/api/devices'),
    api('/api/users')
  ]);
  state.vehicles = veh.vehicles;
  state.devices = dev.devices;
  state.users = usr.users;
  updateKpis();
  renderCurrentTab();
}

function renderCurrentTab() {
  navButtons.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === state.tab);
  });

  if (state.tab === 'vehicles') {
    pageTitle.textContent = 'Vehicles';
    pageSubtitle.textContent = 'Create, view, edit, and delete registered fleet vehicles.';
    addBtnLabel.textContent = 'Add Vehicle';
    sectionTitle.textContent = 'Vehicle Registry';
    recordCount.textContent = `${state.vehicles.length} record${state.vehicles.length === 1 ? '' : 's'}`;
    renderVehicles();
  } else if (state.tab === 'devices') {
    pageTitle.textContent = 'Edge Devices';
    pageSubtitle.textContent = 'Register, pair, edit, and delete Raspberry Pi 4 edge units.';
    addBtnLabel.textContent = 'Add Device';
    sectionTitle.textContent = 'Edge Device Registry';
    recordCount.textContent = `${state.devices.length} record${state.devices.length === 1 ? '' : 's'}`;
    renderDevices();
  } else {
    pageTitle.textContent = 'Users';
    pageSubtitle.textContent = 'Create, view, edit, and delete portal user accounts.';
    addBtnLabel.textContent = 'Add User';
    sectionTitle.textContent = 'Portal User Accounts';
    recordCount.textContent = `${state.users.length} record${state.users.length === 1 ? '' : 's'}`;
    renderUsers();
  }
}

function renderVehicles() {
  tableHead.innerHTML = `
    <tr>
      <th>ID</th>
      <th>Plate Number</th>
      <th>Model</th>
      <th>Registered Coordinates</th>
      <th>Paired Device</th>
      <th>Status</th>
      <th>Actions</th>
    </tr>`;

  if (state.vehicles.length === 0) {
    tableBody.innerHTML = '<tr><td colspan="7" class="muted-text" style="text-align:center;padding:36px;">No vehicles registered yet. Click Add Vehicle to start.</td></tr>';
    return;
  }

  tableBody.innerHTML = state.vehicles.map((v) => `
    <tr>
      <td class="mono">#${v.vehicleId}</td>
      <td><strong>${esc(v.plateNumber)}</strong></td>
      <td>${esc(v.model)}</td>
      <td>${formatCoord(v.latitude, v.longitude)}</td>
      <td>${v.pairedMac ? `<span class="mono">${esc(v.pairedMac)}</span>` : '<span class="muted-text">Unpaired</span>'}</td>
      <td>${statusBadge(v.status)}</td>
      <td>
        <div class="actions-cell">
          <button type="button" class="btn btn-secondary btn-sm" data-edit="${v.vehicleId}">Edit</button>
          <button type="button" class="btn btn-ghost-danger btn-sm" data-del="${v.vehicleId}" data-label="${esc(v.plateNumber)}">Delete</button>
        </div>
      </td>
    </tr>`).join('');
}

function renderDevices() {
  tableHead.innerHTML = `
    <tr>
      <th>ID</th>
      <th>MAC Address</th>
      <th>Mount Location</th>
      <th>Paired Vehicle</th>
      <th>Status</th>
      <th>Actions</th>
    </tr>`;

  if (state.devices.length === 0) {
    tableBody.innerHTML = '<tr><td colspan="6" class="muted-text" style="text-align:center;padding:36px;">No edge devices registered yet. Click Add Device to start.</td></tr>';
    return;
  }

  tableBody.innerHTML = state.devices.map((d) => `
    <tr>
      <td class="mono">#${d.deviceId}</td>
      <td><span class="mono"><strong>${esc(d.macAddress)}</strong></span></td>
      <td>${esc(d.location)}</td>
      <td>${d.plateNumber ? `<strong>${esc(d.plateNumber)}</strong> <span class="muted-text">(${esc(d.model)})</span>` : '<span class="muted-text">Unpaired</span>'}</td>
      <td>${statusBadge(d.deviceStatus)}</td>
      <td>
        <div class="actions-cell">
          <button type="button" class="btn btn-secondary btn-sm" data-edit="${d.deviceId}">Edit</button>
          <button type="button" class="btn btn-ghost-danger btn-sm" data-del="${d.deviceId}" data-label="${esc(d.macAddress)}">Delete</button>
        </div>
      </td>
    </tr>`).join('');
}

function renderUsers() {
  tableHead.innerHTML = `
    <tr>
      <th>ID</th>
      <th>Username</th>
      <th>Role</th>
      <th>Status</th>
      <th>Actions</th>
    </tr>`;

  if (state.users.length === 0) {
    tableBody.innerHTML = '<tr><td colspan="5" class="muted-text" style="text-align:center;padding:36px;">No user accounts found.</td></tr>';
    return;
  }

  tableBody.innerHTML = state.users.map((u) => {
    const isSelf = state.user && u.userId === state.user.userId;
    return `
      <tr>
        <td class="mono">#${u.userId}</td>
        <td><strong>${esc(u.username)}</strong> ${isSelf ? '<span class="count-pill" style="margin-left:6px;">You</span>' : ''}</td>
        <td><span class="badge badge-role">${esc(u.role)}</span></td>
        <td>${statusBadge(u.status)}</td>
        <td>
          <div class="actions-cell">
            <button type="button" class="btn btn-secondary btn-sm" data-edit="${u.userId}">Edit</button>
            <button type="button" class="btn btn-ghost-danger btn-sm" data-del="${u.userId}" data-label="${esc(u.username)}" ${isSelf ? 'disabled title="Cannot delete your own active account"' : ''}>Delete</button>
          </div>
        </td>
      </tr>`;
  }).join('');
}

function showModalError(msg) {
  modalError.textContent = msg;
  modalError.classList.add('show');
}

function clearModalError() {
  modalError.textContent = '';
  modalError.classList.remove('show');
}

function openFormModal(id = null) {
  state.editingId = id;
  clearModalError();

  if (state.tab === 'vehicles') {
    const v = id ? state.vehicles.find((x) => x.vehicleId === id) : null;
    modalTitle.textContent = v ? 'Edit Vehicle' : 'Add Vehicle';
    modalFields.innerHTML = `
      <div class="form-group">
        <label for="f_plate">Plate Number</label>
        <input id="f_plate" class="form-control" type="text" placeholder="e.g. TBA1234" value="${esc(v ? v.plateNumber : '')}" style="text-transform:uppercase;">
      </div>
      <div class="form-group">
        <label for="f_model">Vehicle Model</label>
        <input id="f_model" class="form-control" type="text" placeholder="e.g. Perodua Myvi" value="${esc(v ? v.model : '')}">
      </div>
      <div class="form-row">
        <div class="form-group">
          <label for="f_lat">Latitude (optional)</label>
          <input id="f_lat" class="form-control" type="number" step="any" placeholder="5.330200" value="${v && v.latitude !== null ? esc(v.latitude) : ''}">
        </div>
        <div class="form-group">
          <label for="f_lng">Longitude (optional)</label>
          <input id="f_lng" class="form-control" type="number" step="any" placeholder="103.140800" value="${v && v.longitude !== null ? esc(v.longitude) : ''}">
        </div>
      </div>
      <div class="form-group">
        <label for="f_status">Status</label>
        <select id="f_status" class="form-control">
          <option value="Active" ${!v || v.status === 'Active' ? 'selected' : ''}>Active</option>
          <option value="Inactive" ${v && v.status === 'Inactive' ? 'selected' : ''}>Inactive</option>
        </select>
      </div>`;
  } else if (state.tab === 'devices') {
    const d = id ? state.devices.find((x) => x.deviceId === id) : null;
    modalTitle.textContent = d ? 'Edit Edge Device' : 'Add Edge Device';
    const vehOptions = state.vehicles.map((v) => {
      const takenByOther = v.pairedDeviceId && (!d || v.pairedDeviceId !== d.deviceId);
      const selected = d && d.vehicleId === v.vehicleId ? 'selected' : '';
      return `<option value="${v.vehicleId}" ${selected}>${esc(v.plateNumber)} - ${esc(v.model)}${takenByOther ? ' (Paired)' : ''}</option>`;
    }).join('');
    modalFields.innerHTML = `
      <div class="form-group">
        <label for="f_mac">MAC Address</label>
        <input id="f_mac" class="form-control mono" type="text" placeholder="AA:BB:CC:DD:EE:FF" value="${esc(d ? d.macAddress : '')}" style="text-transform:uppercase;">
        <span class="field-hint">Format: AA:BB:CC:DD:EE:FF (hyphens also accepted)</span>
      </div>
      <div class="form-group">
        <label for="f_loc">Mount Location</label>
        <input id="f_loc" class="form-control" type="text" placeholder="e.g. Dashboard Center" value="${esc(d ? d.location : '')}">
      </div>
      <div class="form-group">
        <label for="f_veh">Paired Vehicle (optional)</label>
        <select id="f_veh" class="form-control">
          <option value="">Unpaired</option>
          ${vehOptions}
        </select>
      </div>
      <div class="form-group">
        <label for="f_dstatus">Status</label>
        <select id="f_dstatus" class="form-control">
          <option value="Active" ${!d || d.deviceStatus === 'Active' ? 'selected' : ''}>Active</option>
          <option value="Inactive" ${d && d.deviceStatus === 'Inactive' ? 'selected' : ''}>Inactive</option>
        </select>
      </div>`;
  } else {
    const u = id ? state.users.find((x) => x.userId === id) : null;
    modalTitle.textContent = u ? 'Edit User' : 'Add User';
    modalFields.innerHTML = `
      <div class="form-group">
        <label for="f_username">Username</label>
        <input id="f_username" class="form-control" type="text" placeholder="Unique username" value="${esc(u ? u.username : '')}">
      </div>
      <div class="form-group">
        <label for="f_password">${u ? 'New Password (optional)' : 'Password'}</label>
        <input id="f_password" class="form-control" type="password" placeholder="${u ? 'Leave blank to keep current password' : 'Minimum 8 characters'}">
      </div>
      <div class="form-row">
        <div class="form-group">
          <label for="f_role">Role</label>
          <select id="f_role" class="form-control">
            <option value="TrafficOfficer" ${!u || u.role === 'TrafficOfficer' ? 'selected' : ''}>TrafficOfficer</option>
            <option value="DeviceManager" ${u && u.role === 'DeviceManager' ? 'selected' : ''}>DeviceManager</option>
          </select>
        </div>
        <div class="form-group">
          <label for="f_ustatus">Status</label>
          <select id="f_ustatus" class="form-control">
            <option value="Active" ${!u || u.status === 'Active' ? 'selected' : ''}>Active</option>
            <option value="Inactive" ${u && u.status === 'Inactive' ? 'selected' : ''}>Inactive</option>
          </select>
        </div>
      </div>`;
  }

  formModal.classList.add('open');
}

function closeFormModal() {
  formModal.classList.remove('open');
  state.editingId = null;
}

function openDeleteModal(id, label) {
  state.pendingDelete = { tab: state.tab, id, label };
  const noun = state.tab === 'vehicles' ? 'vehicle' : state.tab === 'devices' ? 'edge device' : 'user account';
  deleteText.textContent = `Delete ${noun} "${label}"? This action cannot be undone.`;
  deleteModal.classList.add('open');
}

function closeDeleteModal() {
  deleteModal.classList.remove('open');
  state.pendingDelete = null;
}

modalForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearModalError();
  modalSave.disabled = true;

  try {
    let url = '';
    let payload = {};
    const method = state.editingId ? 'PUT' : 'POST';

    if (state.tab === 'vehicles') {
      url = state.editingId ? `/api/vehicles/${state.editingId}` : '/api/vehicles';
      payload = {
        plateNumber: document.getElementById('f_plate').value.trim().toUpperCase(),
        model: document.getElementById('f_model').value.trim(),
        latitude: document.getElementById('f_lat').value.trim(),
        longitude: document.getElementById('f_lng').value.trim(),
        status: document.getElementById('f_status').value
      };
    } else if (state.tab === 'devices') {
      url = state.editingId ? `/api/devices/${state.editingId}` : '/api/devices';
      payload = {
        macAddress: document.getElementById('f_mac').value.trim(),
        location: document.getElementById('f_loc').value.trim(),
        vehicleId: document.getElementById('f_veh').value,
        deviceStatus: document.getElementById('f_dstatus').value
      };
    } else {
      url = state.editingId ? `/api/users/${state.editingId}` : '/api/users';
      payload = {
        username: document.getElementById('f_username').value.trim(),
        password: document.getElementById('f_password').value,
        role: document.getElementById('f_role').value,
        status: document.getElementById('f_ustatus').value
      };
    }

    await api(url, { method, body: JSON.stringify(payload) });
    closeFormModal();
    toast(state.editingId ? 'Record updated successfully.' : 'Record created successfully.');
    await loadAllData();
  } catch (err) {
    showModalError(err.message);
  } finally {
    modalSave.disabled = false;
  }
});

deleteConfirm.addEventListener('click', async () => {
  if (!state.pendingDelete) return;
  deleteConfirm.disabled = true;
  const { tab, id } = state.pendingDelete;

  try {
    const endpoint = tab === 'vehicles' ? 'vehicles' : tab === 'devices' ? 'devices' : 'users';
    await api(`/api/${endpoint}/${id}`, { method: 'DELETE' });
    closeDeleteModal();
    toast('Record deleted.');
    await loadAllData();
  } catch (err) {
    closeDeleteModal();
    toast(err.message, true);
  } finally {
    deleteConfirm.disabled = false;
  }
});

tableBody.addEventListener('click', (e) => {
  const editBtn = e.target.closest('[data-edit]');
  const delBtn = e.target.closest('[data-del]');
  if (editBtn) {
    openFormModal(Number(editBtn.dataset.edit));
  } else if (delBtn && !delBtn.disabled) {
    openDeleteModal(Number(delBtn.dataset.del), delBtn.dataset.label);
  }
});

navButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    state.tab = btn.dataset.tab;
    renderCurrentTab();
  });
});

addBtn.addEventListener('click', () => openFormModal(null));
document.getElementById('modalClose').addEventListener('click', closeFormModal);
document.getElementById('modalCancel').addEventListener('click', closeFormModal);
document.getElementById('deleteClose').addEventListener('click', closeDeleteModal);
document.getElementById('deleteCancel').addEventListener('click', closeDeleteModal);

formModal.addEventListener('click', (e) => {
  if (e.target === formModal) closeFormModal();
});
deleteModal.addEventListener('click', (e) => {
  if (e.target === deleteModal) closeDeleteModal();
});

document.getElementById('logoutBtn').addEventListener('click', async () => {
  await fetch('/api/auth/logout', { method: 'POST' });
  window.location.href = '/login.html';
});

(async function init() {
  try {
    const me = await api('/api/auth/me');
    state.user = me.user;
    document.getElementById('currentUser').textContent = me.user.username;
    document.getElementById('userAvatar').textContent = me.user.username.charAt(0).toUpperCase();
    await loadAllData();
  } catch (err) {
    toast(err.message, true);
  }
})();
