const state = {
  vehicles: [],
  map: null,
  markers: {},
  mapReady: false,
  selectedVehicleId: null
};

const mapCanvas = document.getElementById('mapCanvas');
const mapMeta = document.getElementById('mapMeta');
const vehCount = document.getElementById('vehCount');
const vehicleList = document.getElementById('vehicleList');
const drawerOverlay = document.getElementById('drawerOverlay');
const detailDrawer = document.getElementById('detailDrawer');
const drawerBody = document.getElementById('drawerBody');
const drawerFooter = document.getElementById('drawerFooter');

const PIN_COLORS = {
  Red: '#dc2626',
  Orange: '#ea580c',
  Yellow: '#ca8a04',
  Normal: '#0d9488'
};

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
  if (!input) return 'Not recorded';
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

function tierBadge(tier) {
  if (tier === 'Red') return '<span class="badge badge-red"><span class="pulse-dot"></span>Red</span>';
  if (tier === 'Orange') return '<span class="badge badge-orange">Orange</span>';
  if (tier === 'Yellow') return '<span class="badge badge-yellow">Yellow</span>';
  return '<span class="badge badge-normal">Normal</span>';
}

async function api(url) {
  const res = await fetch(url);
  if (res.status === 401) {
    window.location.href = '/login.html';
    throw new Error('Session expired.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed.');
  return data;
}

function renderVehicleList() {
  vehCount.textContent = `${state.vehicles.length} vehicle${state.vehicles.length === 1 ? '' : 's'}`;
  const activeCount = state.vehicles.filter((v) => v.pinTier !== 'Normal').length;
  mapMeta.textContent = `${activeCount} active alert pin${activeCount === 1 ? '' : 's'}`;

  if (state.vehicles.length === 0) {
    vehicleList.innerHTML = '<div style="padding:28px;text-align:center;" class="muted-text">No registered vehicles found.</div>';
    return;
  }

  vehicleList.innerHTML = state.vehicles.map((v) => {
    const coords = v.displayLatitude !== null && v.displayLongitude !== null
      ? `${v.displayLatitude.toFixed(5)}, ${v.displayLongitude.toFixed(5)}`
      : 'No coordinates';
    return `
      <button type="button" class="map-list-item" data-vid="${v.vehicleId}">
        <div>
          <div class="map-list-title">${esc(v.plateNumber)} <span class="muted-text" style="font-weight:500;">${esc(v.model)}</span></div>
          <div class="map-list-sub mono">${esc(coords)}</div>
          <div class="map-list-sub">${v.deviceId ? `Device #${v.deviceId} (${esc(v.macAddress)})` : 'No paired device'}</div>
        </div>
        ${tierBadge(v.pinTier)}
      </button>`;
  }).join('');
}

function openDrawer(vehicleId) {
  const v = state.vehicles.find((x) => x.vehicleId === vehicleId);
  if (!v) return;
  state.selectedVehicleId = vehicleId;

  if (state.mapReady && state.markers[vehicleId] && v.displayLatitude !== null && v.displayLongitude !== null) {
    state.map.panTo({ lat: v.displayLatitude, lng: v.displayLongitude });
    if (state.map.getZoom() < 13) state.map.setZoom(13);
  }

  const coordsText = v.displayLatitude !== null && v.displayLongitude !== null
    ? `${v.displayLatitude.toFixed(6)}, ${v.displayLongitude.toFixed(6)}`
    : 'Unavailable';

  const latest = v.activeAlert || v.latestAlert;
  const updateNote = v.isRecentUpdate
    ? esc(v.coordSource)
    : 'Last saved coordinates (no recent update)';

  const alertHtml = latest
    ? `
      <div class="drawer-section-title">Latest Collision Alert</div>
      <div class="detail-grid" style="margin-top:8px;">
        <div class="detail-item full">
          <div class="detail-label">Event ID</div>
          <div class="detail-value mono">${esc(latest.eventId)}</div>
        </div>
        <div class="detail-item">
          <div class="detail-label">Sound Class</div>
          <div class="detail-value">${esc(latest.audioClass)}</div>
        </div>
        <div class="detail-item">
          <div class="detail-label">Confidence</div>
          <div class="detail-value mono">${Number(latest.confidenceScore).toFixed(2)}%</div>
        </div>
        <div class="detail-item">
          <div class="detail-label">Tier</div>
          <div class="detail-value">${tierBadge(latest.severityTier)}</div>
        </div>
        <div class="detail-item">
          <div class="detail-label">Status</div>
          <div class="detail-value">${esc(latest.alertStatus)}</div>
        </div>
        <div class="detail-item full">
          <div class="detail-label">Alert Timestamp</div>
          <div class="detail-value">${esc(formatDateTime(latest.timestamp))}</div>
        </div>
      </div>`
    : `
      <div class="drawer-section-title">Latest Collision Alert</div>
      <div class="muted-text" style="font-size:13px;">No collision alerts recorded for this vehicle.</div>`;

  drawerBody.innerHTML = `
    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
      ${tierBadge(v.pinTier)}
      <span class="count-pill">${updateNote}</span>
    </div>

    <div class="detail-grid">
      <div class="detail-item">
        <div class="detail-label">Plate Number</div>
        <div class="detail-value">${esc(v.plateNumber)}</div>
      </div>
      <div class="detail-item">
        <div class="detail-label">Model</div>
        <div class="detail-value">${esc(v.model)}</div>
      </div>
      <div class="detail-item">
        <div class="detail-label">Paired Device ID</div>
        <div class="detail-value mono">${v.deviceId ? '#' + v.deviceId : 'Unpaired'}</div>
      </div>
      <div class="detail-item">
        <div class="detail-label">Device MAC</div>
        <div class="detail-value mono">${esc(v.macAddress || 'N/A')}</div>
      </div>
      <div class="detail-item full">
        <div class="detail-label">Coordinates</div>
        <div class="detail-value mono">${esc(coordsText)}</div>
      </div>
      <div class="detail-item full">
        <div class="detail-label">Last Location Update</div>
        <div class="detail-value">${esc(formatDateTime(v.lastLocationUpdate))}</div>
      </div>
    </div>
    ${alertHtml}
  `;

  const gmapsLink = v.displayLatitude !== null && v.displayLongitude !== null
    ? `<a href="https://www.google.com/maps?q=${encodeURIComponent(v.displayLatitude + ',' + v.displayLongitude)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary">Open in Google Maps</a>`
    : '';
  const alertLink = latest
    ? `<a href="/officer.html?alertId=${latest.alertId}" class="btn btn-primary">Open Alert Details</a>`
    : '';

  drawerFooter.innerHTML = `${gmapsLink}${alertLink || '<span class="muted-text" style="font-size:12px;">No linked alert</span>'}`;

  drawerOverlay.classList.add('open');
  detailDrawer.classList.add('open');
  detailDrawer.setAttribute('aria-hidden', 'false');
}

function closeDrawer() {
  state.selectedVehicleId = null;
  drawerOverlay.classList.remove('open');
  detailDrawer.classList.remove('open');
  detailDrawer.setAttribute('aria-hidden', 'true');
}

function renderKeySetupMessage(message) {
  mapCanvas.innerHTML = `
    <div class="map-setup-box">
      <h3>Google Maps API Key Required</h3>
      <p>${esc(message)}</p>
      <p class="mono" style="background:#f1f5f9;padding:8px 10px;border-radius:8px;color:#0f172a;">GOOGLE_MAPS_API_KEY=your_key_here</p>
      <p>Use the vehicle list on the right to inspect coordinates, paired device IDs, and alert links right now.</p>
    </div>`;
}

function renderMarkers() {
  if (!state.mapReady || !state.map) return;

  for (const key of Object.keys(state.markers)) {
    state.markers[key].setMap(null);
  }
  state.markers = {};

  const bounds = new google.maps.LatLngBounds();
  let placed = 0;

  for (const v of state.vehicles) {
    if (v.displayLatitude === null || v.displayLongitude === null) continue;
    const pos = { lat: v.displayLatitude, lng: v.displayLongitude };
    const color = PIN_COLORS[v.pinTier] || PIN_COLORS.Normal;

    const marker = new google.maps.Marker({
      position: pos,
      map: state.map,
      title: `${v.plateNumber} (${v.pinTier})`,
      zIndex: v.pinTier === 'Red' ? 40 : v.pinTier === 'Orange' ? 30 : v.pinTier === 'Yellow' ? 20 : 10,
      icon: {
        path: google.maps.SymbolPath.CIRCLE,
        scale: v.pinTier === 'Normal' ? 8 : 11,
        fillColor: color,
        fillOpacity: 0.95,
        strokeColor: '#ffffff',
        strokeWeight: 2.5
      }
    });

    marker.addListener('click', () => openDrawer(v.vehicleId));
    state.markers[v.vehicleId] = marker;
    bounds.extend(pos);
    placed++;
  }

  if (placed === 1) {
    state.map.setCenter(bounds.getCenter());
    state.map.setZoom(14);
  } else if (placed > 1) {
    state.map.fitBounds(bounds, 56);
  }
}

function loadGoogleMaps(apiKey) {
  if (!apiKey) {
    renderKeySetupMessage('Add your Google Maps JavaScript API key inside .env and restart node server.js to load live map tiles.');
    return;
  }

  window.gm_authFailure = () => {
    state.mapReady = false;
    renderKeySetupMessage('Google Maps rejected the API key in .env. Check that Maps JavaScript API is enabled and billing is active in Google Cloud Console.');
  };

  window.__initCrashEchoMap = () => {
    state.map = new google.maps.Map(mapCanvas, {
      center: { lat: 5.3302, lng: 103.1408 },
      zoom: 11,
      mapTypeControl: false,
      streetViewControl: false,
      fullscreenControl: true
    });
    state.mapReady = true;
    renderMarkers();
  };

  const script = document.createElement('script');
  script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&callback=__initCrashEchoMap`;
  script.async = true;
  script.defer = true;
  script.onerror = () => {
    renderKeySetupMessage('Could not load Google Maps script. Check your internet connection or API key.');
  };
  document.head.appendChild(script);
}

vehicleList.addEventListener('click', (e) => {
  const item = e.target.closest('[data-vid]');
  if (item) openDrawer(Number(item.dataset.vid));
});

document.getElementById('drawerClose').addEventListener('click', closeDrawer);
drawerOverlay.addEventListener('click', closeDrawer);

document.getElementById('logoutBtn').addEventListener('click', async () => {
  await fetch('/api/auth/logout', { method: 'POST' });
  window.location.href = '/login.html';
});

(async function init() {
  try {
    const me = await api('/api/auth/me');
    document.getElementById('currentUser').textContent = me.user.username;
    document.getElementById('userAvatar').textContent = me.user.username.charAt(0).toUpperCase();

    const [cfg, vehData] = await Promise.all([
      api('/api/config/maps'),
      api('/api/map/vehicles')
    ]);

    state.vehicles = vehData.vehicles;
    renderVehicleList();
    loadGoogleMaps(cfg.apiKey);
  } catch (err) {
    toast(err.message, true);
  }
})();
