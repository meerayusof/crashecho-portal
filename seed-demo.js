require('dotenv').config();

const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const pool = require('./db');

const TELEMETRY_DIR = path.join(__dirname, 'telemetry');
const TELEMETRY_FILE = path.join(TELEMETRY_DIR, 'cloud_events.jsonl');

function addSeconds(mysqlDt, seconds) {
  const [dPart, tPart] = mysqlDt.split(' ');
  const [y, m, d] = dPart.split('-').map(Number);
  const [hh, mm, ss] = tPart.split(':').map(Number);
  return new Date(Date.UTC(y, m - 1, d, hh, mm, ss + seconds))
    .toISOString()
    .slice(0, 19)
    .replace('T', ' ');
}

const USERS = [
  { username: 'manager', password: 'Manager@123', role: 'DeviceManager', status: 'Active' },
  { username: 'officer', password: 'Officer@123', role: 'TrafficOfficer', status: 'Active' },
  { username: 'farid_officer', password: 'Farid@2026', role: 'TrafficOfficer', status: 'Active' },
  { username: 'ain_officer', password: 'Ain@2026', role: 'TrafficOfficer', status: 'Active' },
  { username: 'hakim_manager', password: 'Hakim@2026', role: 'DeviceManager', status: 'Active' },
  { username: 'siti_officer', password: 'Siti@2026', role: 'TrafficOfficer', status: 'Inactive' }
];

const VEHICLES = [
  { plateNumber: 'TBA1234', model: 'Perodua Myvi', lat: 5.330200, lng: 103.140800, updated: '2026-12-29 21:45:00', status: 'Active' },
  { plateNumber: 'TBB5678', model: 'Proton Saga', lat: 5.398200, lng: 103.089400, updated: '2026-12-29 20:20:00', status: 'Active' },
  { plateNumber: 'TCC2041', model: 'Perodua Bezza 1.3 X', lat: 5.367200, lng: 103.085800, updated: '2026-12-29 19:10:00', status: 'Active' },
  { plateNumber: 'TCD8830', model: 'Proton Persona 1.6', lat: 5.324800, lng: 103.136200, updated: '2026-12-29 16:05:00', status: 'Active' },
  { plateNumber: 'TCE4192', model: 'Honda City 1.5 S', lat: 5.403500, lng: 103.088200, updated: '2026-12-29 18:22:00', status: 'Active' },
  { plateNumber: 'WVX7314', model: 'Toyota Vios 1.5 G', lat: 5.318600, lng: 103.147600, updated: '2026-12-29 14:30:00', status: 'Active' },
  { plateNumber: 'VJK5508', model: 'Perodua Axia 1.0 SE', lat: 5.349000, lng: 103.109500, updated: '2026-12-28 19:40:00', status: 'Active' },
  { plateNumber: 'PQM3912', model: 'Proton X50 1.5T', lat: 5.280400, lng: 103.173100, updated: '2026-12-29 00:15:00', status: 'Active' },
  { plateNumber: 'JTR6284', model: 'Perodua Alza 1.5 AV', lat: 5.379200, lng: 103.103000, updated: '2026-12-29 17:50:00', status: 'Active' },
  { plateNumber: 'QAB1470', model: 'Toyota Hilux 2.4E', lat: 4.770500, lng: 103.421000, updated: '2026-12-28 10:00:00', status: 'Active' },
  { plateNumber: 'TCF9055', model: 'Nissan Almera 1.0 VL', lat: 5.312500, lng: 103.143200, updated: '2026-12-27 09:15:00', status: 'Active' },
  { plateNumber: 'TAQ3110', model: 'Proton Iriz 1.3', lat: 5.325600, lng: 103.118000, updated: '2026-11-18 11:20:00', status: 'Inactive' }
];

const DEVICES = [
  { mac: 'AA:BB:CC:DD:EE:01', location: 'Dashboard Center', status: 'Active', plate: 'TBA1234' },
  { mac: 'AA:BB:CC:DD:EE:02', location: 'Upper Windshield Mount', status: 'Active', plate: 'TBB5678' },
  { mac: 'B8:27:EB:4A:12:03', location: 'Dashboard Left', status: 'Active', plate: 'TCC2041' },
  { mac: 'DC:A6:32:7C:81:04', location: 'Rearview Mirror Base', status: 'Active', plate: 'TCD8830' },
  { mac: 'E4:5F:01:2B:93:05', location: 'Dashboard Center', status: 'Active', plate: 'TCE4192' },
  { mac: 'E4:5F:01:6D:44:06', location: 'A-Pillar Console', status: 'Active', plate: 'WVX7314' },
  { mac: 'DC:A6:32:1F:50:07', location: 'Dashboard Center', status: 'Active', plate: 'VJK5508' },
  { mac: 'B8:27:EB:9E:27:08', location: 'Upper Windshield Mount', status: 'Active', plate: 'PQM3912' },
  { mac: 'D8:3A:DD:3C:61:09', location: 'Roof Console Front', status: 'Active', plate: 'JTR6284' },
  { mac: 'D8:3A:DD:8B:15:10', location: 'Dashboard Right', status: 'Active', plate: 'QAB1470' },
  { mac: 'D8:3A:DD:4F:02:11', location: 'Storage Shelf A2', status: 'Active', plate: null },
  { mac: 'B8:27:EB:7A:39:12', location: 'Maintenance Bench', status: 'Inactive', plate: null }
];

// 26 collision alerts strictly obeying fixed cutoffs:
// Red (Metal Impact > 85%), Orange (Glass Shatter > 80%), Yellow (Plastic Bumper Crack > 75%)
const ALERTS = [
  // Red (9): 3 Pending, 3 Acknowledged, 3 Driver Cancelled
  { eventId: 'EVT-20261229-001', plate: 'TBA1234', ts: '2026-12-29 21:42:18', audioClass: 'Metal Impact', score: 94.60, tier: 'Red', lat: 5.333500, lng: 103.141500, status: 'Pending' },
  { eventId: 'EVT-20261229-002', plate: 'TCE4192', ts: '2026-12-29 18:17:04', audioClass: 'Metal Impact', score: 91.20, tier: 'Red', lat: 5.403500, lng: 103.088200, status: 'Pending' },
  { eventId: 'EVT-20261228-003', plate: 'PQM3912', ts: '2026-12-28 23:05:41', audioClass: 'Metal Impact', score: 88.90, tier: 'Red', lat: 5.207200, lng: 103.204100, status: 'Pending' },
  { eventId: 'EVT-20261227-004', plate: 'QAB1470', ts: '2026-12-27 19:22:33', audioClass: 'Metal Impact', score: 96.15, tier: 'Red', lat: 4.770500, lng: 103.421000, status: 'Acknowledged', officer: 'officer', delaySec: 115, remarks: 'Acknowledged by officer; verified heavy impact near Dungun coastal road.' },
  { eventId: 'EVT-20261224-005', plate: 'TCD8830', ts: '2026-12-24 08:34:19', audioClass: 'Metal Impact', score: 87.40, tier: 'Red', lat: 5.324800, lng: 103.136200, status: 'Acknowledged', officer: 'farid_officer', delaySec: 184, remarks: 'Acknowledged by farid_officer; morning traffic junction collision.' },
  { eventId: 'EVT-20261219-006', plate: 'WVX7314', ts: '2026-12-19 16:51:07', audioClass: 'Metal Impact', score: 92.85, tier: 'Red', lat: 5.318600, lng: 103.147600, status: 'Acknowledged', officer: 'ain_officer', delaySec: 92, remarks: 'Acknowledged by ain_officer; roundabout impact confirmed.' },
  { eventId: 'EVT-20261226-007', plate: 'TBB5678', ts: '2026-12-26 13:12:48', audioClass: 'Metal Impact', score: 86.10, tier: 'Red', lat: 5.388500, lng: 103.112000, status: 'Driver Cancelled', delaySec: 8, remarks: 'Push button pressed at second 8; dispatch halted (heavy toolbox dropped).' },
  { eventId: 'EVT-20261221-008', plate: 'TCC2041', ts: '2026-12-21 09:04:15', audioClass: 'Metal Impact', score: 85.75, tier: 'Red', lat: 5.367200, lng: 103.085800, status: 'Driver Cancelled', delaySec: 14, remarks: 'Push button pressed at second 14; dispatch halted (parking gate bump).' },
  { eventId: 'EVT-20261214-009', plate: 'VJK5508', ts: '2026-12-14 20:46:22', audioClass: 'Metal Impact', score: 89.30, tier: 'Red', lat: 5.349000, lng: 103.109500, status: 'Driver Cancelled', delaySec: 6, remarks: 'Push button pressed at second 6; dispatch halted (false trigger).' },

  // Orange (9): 3 Pending, 6 Acknowledged
  { eventId: 'EVT-20261229-010', plate: 'TBB5678', ts: '2026-12-29 20:11:36', audioClass: 'Glass Shatter', score: 88.45, tier: 'Orange', lat: 5.398200, lng: 103.089400, status: 'Pending' },
  { eventId: 'EVT-20261228-011', plate: 'JTR6284', ts: '2026-12-28 17:43:52', audioClass: 'Glass Shatter', score: 84.30, tier: 'Orange', lat: 5.379200, lng: 103.103000, status: 'Pending' },
  { eventId: 'EVT-20261228-012', plate: 'VJK5508', ts: '2026-12-28 07:55:11', audioClass: 'Glass Shatter', score: 81.90, tier: 'Orange', lat: 5.349000, lng: 103.109500, status: 'Pending' },
  { eventId: 'EVT-20261226-013', plate: 'TBA1234', ts: '2026-12-26 18:29:40', audioClass: 'Glass Shatter', score: 93.10, tier: 'Orange', lat: 5.330200, lng: 103.140800, status: 'Acknowledged', officer: 'officer', delaySec: 142, remarks: 'Acknowledged by officer; windshield stone impact reported.' },
  { eventId: 'EVT-20261223-014', plate: 'TCC2041', ts: '2026-12-23 14:08:25', audioClass: 'Glass Shatter', score: 86.75, tier: 'Orange', lat: 5.367200, lng: 103.085800, status: 'Acknowledged', officer: 'farid_officer', delaySec: 205, remarks: 'Acknowledged by farid_officer; side window crack during rain.' },
  { eventId: 'EVT-20261220-015', plate: 'PQM3912', ts: '2026-12-20 22:19:53', audioClass: 'Glass Shatter', score: 82.60, tier: 'Orange', lat: 5.280400, lng: 103.173100, status: 'Acknowledged', officer: 'ain_officer', delaySec: 128, remarks: 'Acknowledged by ain_officer; reviewed and logged.' },
  { eventId: 'EVT-20261217-016', plate: 'TCE4192', ts: '2026-12-17 11:36:14', audioClass: 'Glass Shatter', score: 90.20, tier: 'Orange', lat: 5.403500, lng: 103.088200, status: 'Acknowledged', officer: 'officer', delaySec: 164, remarks: 'Acknowledged by officer; debris impact along campus road.' },
  { eventId: 'EVT-20261212-017', plate: 'QAB1470', ts: '2026-12-12 16:02:49', audioClass: 'Glass Shatter', score: 85.05, tier: 'Orange', lat: 4.770500, lng: 103.421000, status: 'Acknowledged', officer: 'farid_officer', delaySec: 256, remarks: 'Acknowledged by farid_officer; follow-up noted.' },
  { eventId: 'EVT-20261206-018', plate: 'WVX7314', ts: '2026-12-06 09:41:30', audioClass: 'Glass Shatter', score: 80.85, tier: 'Orange', lat: 5.318600, lng: 103.147600, status: 'Acknowledged', officer: 'ain_officer', delaySec: 175, remarks: 'Acknowledged by ain_officer; minor glass fracture logged.' },

  // Yellow (8): 2 Pending, 6 Acknowledged
  { eventId: 'EVT-20261229-019', plate: 'TCD8830', ts: '2026-12-29 15:26:09', audioClass: 'Plastic Bumper Crack', score: 83.25, tier: 'Yellow', lat: 5.324800, lng: 103.136200, status: 'Pending' },
  { eventId: 'EVT-20261227-020', plate: 'TCC2041', ts: '2026-12-27 12:14:37', audioClass: 'Plastic Bumper Crack', score: 79.60, tier: 'Yellow', lat: 5.367200, lng: 103.085800, status: 'Pending' },
  { eventId: 'EVT-20261225-021', plate: 'WVX7314', ts: '2026-12-25 17:09:44', audioClass: 'Plastic Bumper Crack', score: 87.15, tier: 'Yellow', lat: 5.318600, lng: 103.147600, status: 'Acknowledged', officer: 'officer', delaySec: 210, remarks: 'Acknowledged by officer; low-speed parking contact.' },
  { eventId: 'EVT-20261222-022', plate: 'JTR6284', ts: '2026-12-22 08:47:20', audioClass: 'Plastic Bumper Crack', score: 76.80, tier: 'Yellow', lat: 5.379200, lng: 103.103000, status: 'Acknowledged', officer: 'farid_officer', delaySec: 312, remarks: 'Acknowledged by farid_officer; minor front bumper scrape.' },
  { eventId: 'EVT-20261218-023', plate: 'TBA1234', ts: '2026-12-18 19:53:12', audioClass: 'Plastic Bumper Crack', score: 81.40, tier: 'Yellow', lat: 5.330200, lng: 103.140800, status: 'Acknowledged', officer: 'ain_officer', delaySec: 190, remarks: 'Acknowledged by ain_officer; reviewed.' },
  { eventId: 'EVT-20261215-024', plate: 'TBB5678', ts: '2026-12-15 10:28:03', audioClass: 'Plastic Bumper Crack', score: 75.55, tier: 'Yellow', lat: 5.398200, lng: 103.089400, status: 'Acknowledged', officer: 'officer', delaySec: 245, remarks: 'Acknowledged by officer; kerb impact logged.' },
  { eventId: 'EVT-20261210-025', plate: 'VJK5508', ts: '2026-12-10 18:15:56', audioClass: 'Plastic Bumper Crack', score: 84.90, tier: 'Yellow', lat: 5.349000, lng: 103.109500, status: 'Acknowledged', officer: 'farid_officer', delaySec: 158, remarks: 'Acknowledged by farid_officer; minor bumper tap at traffic light.' },
  { eventId: 'EVT-20261203-026', plate: 'PQM3912', ts: '2026-12-03 13:40:28', audioClass: 'Plastic Bumper Crack', score: 78.30, tier: 'Yellow', lat: 5.280400, lng: 103.173100, status: 'Acknowledged', officer: 'ain_officer', delaySec: 295, remarks: 'Acknowledged by ain_officer; no injuries reported.' }
];

// 12 suppressed Grey events stored ONLY in telemetry/cloud_events.jsonl (FR-003, FR-022)
const GREY_EVENTS = [
  { eventId: 'GRY-20261229-001', plate: 'TBA1234', ts: '2026-12-29 19:02:11', audioClass: 'Door Slam', score: 92.40, lat: 5.330200, lng: 103.140800 },
  { eventId: 'GRY-20261229-002', plate: 'TBB5678', ts: '2026-12-29 16:41:08', audioClass: 'Car Horn', score: 89.70, lat: 5.398200, lng: 103.089400 },
  { eventId: 'GRY-20261229-003', plate: 'TCE4192', ts: '2026-12-29 12:18:55', audioClass: 'Road Bump', score: 87.30, lat: 5.403500, lng: 103.088200 },
  { eventId: 'GRY-20261228-004', plate: 'TCC2041', ts: '2026-12-28 21:14:22', audioClass: 'Engine Noise', score: 94.15, lat: 5.367200, lng: 103.085800 },
  { eventId: 'GRY-20261228-005', plate: 'VJK5508', ts: '2026-12-28 08:23:19', audioClass: 'Metal Impact', score: 85.00, lat: 5.349000, lng: 103.109500 },
  { eventId: 'GRY-20261227-006', plate: 'PQM3912', ts: '2026-12-27 17:37:04', audioClass: 'Glass Shatter', score: 80.00, lat: 5.280400, lng: 103.173100 },
  { eventId: 'GRY-20261226-007', plate: 'JTR6284', ts: '2026-12-26 11:09:41', audioClass: 'Plastic Bumper Crack', score: 75.00, lat: 5.379200, lng: 103.103000 },
  { eventId: 'GRY-20261225-008', plate: 'WVX7314', ts: '2026-12-25 14:55:29', audioClass: 'Metal Impact', score: 79.35, lat: 5.318600, lng: 103.147600 },
  { eventId: 'GRY-20261223-009', plate: 'QAB1470', ts: '2026-12-23 18:12:07', audioClass: 'Road Bump', score: 90.80, lat: 4.770500, lng: 103.421000 },
  { eventId: 'GRY-20261221-010', plate: 'TCD8830', ts: '2026-12-21 07:49:13', audioClass: 'Glass Shatter', score: 74.80, lat: 5.324800, lng: 103.136200 },
  { eventId: 'GRY-20261219-011', plate: 'TBA1234', ts: '2026-12-19 20:03:58', audioClass: 'Plastic Bumper Crack', score: 68.90, lat: 5.330200, lng: 103.140800 },
  { eventId: 'GRY-20261216-012', plate: 'TBB5678', ts: '2026-12-16 09:27:46', audioClass: 'Door Slam', score: 86.25, lat: 5.398200, lng: 103.089400 }
];

const REPORT_EXPORTS = [
  { officer: 'officer', ts: '2026-12-22 17:05:12', actionType: 'Report Export', remarks: 'Exported PDF report (2026-12-01 to 2026-12-22, All tiers).' },
  { officer: 'farid_officer', ts: '2026-12-28 16:40:00', actionType: 'Report Export', remarks: 'Exported Excel report (2026-12-15 to 2026-12-28, Red & Orange).' }
];

function loadExistingTelemetryIds() {
  const ids = new Set();
  if (!fs.existsSync(TELEMETRY_FILE)) return ids;
  const lines = fs.readFileSync(TELEMETRY_FILE, 'utf8').split('\n').filter(Boolean);
  for (const line of lines) {
    try {
      const parsed = JSON.parse(line);
      if (parsed.eventId) ids.add(parsed.eventId);
    } catch (_) {}
  }
  return ids;
}

async function seed() {
  fs.mkdirSync(TELEMETRY_DIR, { recursive: true });

  // 1. ThresholdRules (backend config)
  await pool.query(
    `INSERT INTO ThresholdRule (audioClass, minConfidence, severityTier) VALUES
     ('Metal Impact', 85.00, 'Red'),
     ('Glass Shatter', 80.00, 'Orange'),
     ('Plastic Bumper Crack', 75.00, 'Yellow')
     ON DUPLICATE KEY UPDATE
       minConfidence = VALUES(minConfidence),
       severityTier = VALUES(severityTier)`
  );

  // 2. Users (each new account gets its own unique salted bcrypt hash)
  const userIds = {};
  for (const u of USERS) {
    const [existing] = await pool.query('SELECT userId FROM `User` WHERE username = ? LIMIT 1', [u.username]);
    if (existing.length > 0) {
      userIds[u.username] = existing[0].userId;
    } else {
      const hash = await bcrypt.hash(u.password, 10);
      const [res] = await pool.query(
        'INSERT INTO `User` (username, passwordHash, role, status) VALUES (?, ?, ?, ?)',
        [u.username, hash, u.role, u.status]
      );
      userIds[u.username] = res.insertId;
    }
  }

  // 3. Vehicles
  const vehicleIds = {};
  for (const v of VEHICLES) {
    const [existing] = await pool.query('SELECT vehicleId FROM Vehicle WHERE plateNumber = ? LIMIT 1', [v.plateNumber]);
    if (existing.length > 0) {
      vehicleIds[v.plateNumber] = existing[0].vehicleId;
    } else {
      const [res] = await pool.query(
        `INSERT INTO Vehicle (plateNumber, model, latitude, longitude, lastLocationUpdate, status)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [v.plateNumber, v.model, v.lat, v.lng, v.updated, v.status]
      );
      vehicleIds[v.plateNumber] = res.insertId;
    }
  }

  // 4. EdgeDevices (1 active device paired per active vehicle, plus 1 spare and 1 inactive)
  const deviceByPlate = {};
  for (const d of DEVICES) {
    const vid = d.plate ? vehicleIds[d.plate] : null;
    const [existing] = await pool.query('SELECT deviceId, vehicleId FROM EdgeDevice WHERE macAddress = ? LIMIT 1', [d.mac]);
    if (existing.length > 0) {
      if (d.plate) deviceByPlate[d.plate] = existing[0].deviceId;
    } else {
      const [res] = await pool.query(
        `INSERT INTO EdgeDevice (macAddress, location, deviceStatus, vehicleId)
         VALUES (?, ?, ?, ?)`,
        [d.mac, d.location, d.status, vid]
      );
      if (d.plate) deviceByPlate[d.plate] = res.insertId;
    }
  }

  // 5. NotificationLog + matching ActionLog entries
  const existingTelemetry = loadExistingTelemetryIds();
  let newAlerts = 0;
  let newActions = 0;
  let newTelemetry = 0;

  for (const a of ALERTS) {
    const vid = vehicleIds[a.plate] || null;
    const did = deviceByPlate[a.plate] || null;
    let alertId;

    const [existing] = await pool.query('SELECT alertId FROM NotificationLog WHERE eventId = ? LIMIT 1', [a.eventId]);
    if (existing.length > 0) {
      alertId = existing[0].alertId;
    } else {
      const [res] = await pool.query(
        `INSERT INTO NotificationLog
         (eventId, vehicleId, deviceId, timestamp, audioClass, confidenceScore, severityTier, latitude, longitude, alertStatus)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [a.eventId, vid, did, a.ts, a.audioClass, a.score, a.tier, a.lat, a.lng, a.status]
      );
      alertId = res.insertId;
      newAlerts++;
    }

    if (a.status === 'Acknowledged' || a.status === 'Driver Cancelled') {
      const [actExists] = await pool.query(
        'SELECT actionId FROM ActionLog WHERE alertId = ? AND actionType = ? LIMIT 1',
        [alertId, a.status]
      );
      if (actExists.length === 0) {
        const uid = a.status === 'Acknowledged' ? (userIds[a.officer] || null) : null;
        const actionTs = addSeconds(a.ts, a.delaySec || 12);
        await pool.query(
          `INSERT INTO ActionLog (userId, alertId, deviceId, timestamp, actionType, remarks)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [uid, alertId, did, actionTs, a.status, a.remarks]
        );
        newActions++;
      }
    }

    if (!existingTelemetry.has(a.eventId)) {
      const entry = {
        eventId: a.eventId,
        vehicleId: vid,
        deviceId: did,
        timestamp: a.ts,
        audioClass: a.audioClass,
        confidenceScore: a.score,
        severityTier: a.tier,
        latitude: a.lat,
        longitude: a.lng,
        alertId,
        alertStatus: a.status,
        receivedAt: a.ts.replace(' ', 'T') + '.000Z'
      };
      fs.appendFileSync(TELEMETRY_FILE, JSON.stringify(entry) + '\n', 'utf8');
      existingTelemetry.add(a.eventId);
      newTelemetry++;
    }
  }

  // 6. Report export entries in ActionLog
  for (const r of REPORT_EXPORTS) {
    const [exists] = await pool.query(
      'SELECT actionId FROM ActionLog WHERE alertId IS NULL AND actionType = ? AND timestamp = ? LIMIT 1',
      [r.actionType, r.ts]
    );
    if (exists.length === 0) {
      await pool.query(
        `INSERT INTO ActionLog (userId, alertId, deviceId, timestamp, actionType, remarks)
         VALUES (?, NULL, NULL, ?, ?, ?)`,
        [userIds[r.officer] || null, r.ts, r.actionType, r.remarks]
      );
      newActions++;
    }
  }

  // 7. Suppressed Grey readings (Cloud JSON telemetry only)
  for (const g of GREY_EVENTS) {
    if (!existingTelemetry.has(g.eventId)) {
      const entry = {
        eventId: g.eventId,
        vehicleId: vehicleIds[g.plate] || null,
        deviceId: deviceByPlate[g.plate] || null,
        timestamp: g.ts,
        audioClass: g.audioClass,
        confidenceScore: g.score,
        severityTier: 'Grey',
        latitude: g.lat,
        longitude: g.lng,
        receivedAt: g.ts.replace(' ', 'T') + '.000Z'
      };
      fs.appendFileSync(TELEMETRY_FILE, JSON.stringify(entry) + '\n', 'utf8');
      existingTelemetry.add(g.eventId);
      newTelemetry++;
    }
  }

  console.log(`Seed complete: ${newAlerts} new alerts, ${newActions} new action logs, ${newTelemetry} new JSON telemetry lines.`);
}

seed()
  .catch((err) => {
    console.error('Seed failed:', err.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
