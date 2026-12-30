require('dotenv').config();

const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const ExcelJS = require('exceljs');
const pool = require('./db');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const EDGE_API_KEY = process.env.EDGE_API_KEY || 'crashecho-edge-key-2026';
const GOOGLE_MAPS_API_KEY = (process.env.GOOGLE_MAPS_API_KEY || '').trim();

const TELEMETRY_DIR = path.join(__dirname, 'telemetry');
const TELEMETRY_FILE = path.join(TELEMETRY_DIR, 'cloud_events.jsonl');
const PUBLIC_DIR = path.join(__dirname, 'public');

const TIER_ORDER = { Red: 1, Orange: 2, Yellow: 3 };

fs.mkdirSync(TELEMETRY_DIR, { recursive: true });

app.use(cors({ origin: true, credentials: true }));
app.use(express.json());
app.use(express.urlencoded({ extended: false }));

app.use((err, req, res, next) => {
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Malformed JSON payload.' });
  }
  return next(err);
});

app.use(
  session({
    secret: process.env.SESSION_SECRET || 'crashecho-dev-secret-change-this-2026',
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 1000 * 60 * 60 * 8
    }
  })
);

function parseCoord(value, min, max) {
  if (value === undefined || value === null || value === '') {
    return { ok: true, value: null };
  }
  const num = Number(value);
  if (!Number.isFinite(num) || num < min || num > max) {
    return { ok: false, value: null };
  }
  return { ok: true, value: Number(num.toFixed(6)) };
}

function normalizeMac(raw) {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toUpperCase().replace(/-/g, ':');
  return /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(cleaned) ? cleaned : null;
}

function toMySqlDatetime(input) {
  const date = input ? new Date(input) : new Date();
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

function formatSqlDate(val) {
  if (!val) return '';
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const pad = (n) => String(n).padStart(2, '0');
    return (
      `${val.getFullYear()}-${pad(val.getMonth() + 1)}-${pad(val.getDate())} ` +
      `${pad(val.getHours())}:${pad(val.getMinutes())}:${pad(val.getSeconds())}`
    );
  }
  return String(val).replace('T', ' ').slice(0, 19);
}

function isValidDateStr(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

function appendTelemetry(record) {
  fs.appendFileSync(TELEMETRY_FILE, JSON.stringify(record) + '\n', 'utf8');
}

function readGreyEvents(start, end, vehicleMap, deviceMap) {
  if (!fs.existsSync(TELEMETRY_FILE)) return [];
  const lines = fs.readFileSync(TELEMETRY_FILE, 'utf8').split('\n').filter(Boolean);
  const results = [];
  for (const line of lines) {
    try {
      const entry = JSON.parse(line);
      if (entry.severityTier !== 'Grey') continue;
      const ts = formatSqlDate(entry.timestamp || entry.receivedAt);
      const day = ts.slice(0, 10);
      if (day < start || day > end) continue;
      const veh = entry.vehicleId ? vehicleMap[entry.vehicleId] : null;
      const dev = entry.deviceId ? deviceMap[entry.deviceId] : null;
      results.push({
        eventId: entry.eventId || 'N/A',
        timestamp: ts,
        audioClass: entry.audioClass || 'Unknown',
        confidenceScore: Number(entry.confidenceScore || 0),
        severityTier: 'Grey',
        alertStatus: 'Suppressed (Telemetry)',
        latitude: entry.latitude ?? null,
        longitude: entry.longitude ?? null,
        plateNumber: veh ? veh.plateNumber : 'Unassigned',
        model: veh ? veh.model : 'N/A',
        macAddress: dev ? dev.macAddress : 'N/A'
      });
    } catch (_) {}
  }
  results.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  return results;
}

function parseReportQuery(query) {
  const start = typeof query.start === 'string' ? query.start.trim() : '';
  const end = typeof query.end === 'string' ? query.end.trim() : '';
  const severity = typeof query.severity === 'string' && query.severity.trim()
    ? query.severity.trim()
    : 'All';

  if (!start || !end) {
    return { ok: false, error: 'Start date and end date are both required.' };
  }
  if (!isValidDateStr(start) || !isValidDateStr(end)) {
    return { ok: false, error: 'Invalid date format. Use YYYY-MM-DD.' };
  }
  if (end < start) {
    return { ok: false, error: 'End date cannot be earlier than start date.' };
  }
  if (!['All', 'Red', 'Orange', 'Yellow', 'Grey'].includes(severity)) {
    return { ok: false, error: 'Severity must be All, Red, Orange, Yellow, or Grey.' };
  }
  return { ok: true, start, end, severity };
}

async function fetchReportData(start, end, severity) {
  const startDt = `${start} 00:00:00`;
  const endDt = `${end} 23:59:59`;

  const [vehRows] = await pool.query('SELECT vehicleId, plateNumber, model FROM Vehicle');
  const [devRows] = await pool.query('SELECT deviceId, macAddress FROM EdgeDevice');

  const vehicleMap = {};
  for (const v of vehRows) vehicleMap[v.vehicleId] = v;
  const deviceMap = {};
  for (const d of devRows) deviceMap[d.deviceId] = d;

  const [allNotifs] = await pool.query(
    `SELECT n.alertId, n.eventId, n.vehicleId, n.deviceId, n.timestamp,
            n.audioClass, n.confidenceScore, n.severityTier,
            n.latitude, n.longitude, n.alertStatus,
            COALESCE(v.plateNumber, 'Unassigned') AS plateNumber,
            COALESCE(v.model, 'N/A') AS model,
            COALESCE(d.macAddress, 'N/A') AS macAddress
     FROM NotificationLog n
     LEFT JOIN Vehicle v ON v.vehicleId = n.vehicleId
     LEFT JOIN EdgeDevice d ON d.deviceId = n.deviceId
     WHERE n.timestamp >= ? AND n.timestamp <= ?
     ORDER BY n.timestamp DESC, n.alertId DESC`,
    [startDt, endDt]
  );

  const normalizedNotifs = allNotifs.map((n) => ({
    ...n,
    timestamp: formatSqlDate(n.timestamp),
    confidenceScore: Number(n.confidenceScore)
  }));

  const greyEvents = readGreyEvents(start, end, vehicleMap, deviceMap);

  const counts = {
    red: normalizedNotifs.filter((n) => n.severityTier === 'Red').length,
    orange: normalizedNotifs.filter((n) => n.severityTier === 'Orange').length,
    yellow: normalizedNotifs.filter((n) => n.severityTier === 'Yellow').length,
    grey: greyEvents.length,
    pending: normalizedNotifs.filter((n) => n.alertStatus === 'Pending').length,
    acknowledged: normalizedNotifs.filter((n) => n.alertStatus === 'Acknowledged').length,
    cancelled: normalizedNotifs.filter((n) => n.alertStatus === 'Driver Cancelled').length
  };
  counts.collisionsTotal = counts.red + counts.orange + counts.yellow;

  let rows;
  if (severity === 'All') {
    rows = normalizedNotifs;
  } else if (severity === 'Grey') {
    rows = greyEvents;
  } else {
    rows = normalizedNotifs.filter((n) => n.severityTier === severity);
  }

  return { start, end, severity, rows, counts };
}

function buildPdfBuffer({ start, end, severity, rows, counts, generatedBy }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      layout: 'landscape',
      margin: 36,
      bufferPages: true
    });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const startX = 36;
    const pageW = doc.page.width - 72;
    const cols = [
      { key: 'eventId', label: 'Event ID', w: 118 },
      { key: 'timestamp', label: 'Timestamp', w: 112 },
      { key: 'plateNumber', label: 'Vehicle', w: 74 },
      { key: 'macAddress', label: 'Device MAC', w: 110 },
      { key: 'audioClass', label: 'Detected Sound', w: 124 },
      { key: 'confidenceScore', label: 'Conf.', w: 54 },
      { key: 'severityTier', label: 'Tier', w: 58 },
      { key: 'alertStatus', label: 'Status', w: 118 }
    ];

    // Header band
    doc.rect(startX, 32, pageW, 56).fill('#0F172A');
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(17)
      .text('CrashEcho Historical Incident Report', startX + 16, 44, { lineBreak: false });
    doc.fillColor('#CBD5E1').font('Helvetica').fontSize(9.5)
      .text(
        `Date Range: ${start} to ${end}   |   Filter: ${severity}   |   Generated by: ${generatedBy}   |   ${formatSqlDate(new Date())}`,
        startX + 16,
        68,
        { lineBreak: false }
      );

    // Summary boxes
    const boxes = [
      { label: 'Collisions (R/O/Y)', val: String(counts.collisionsTotal), color: '#0F172A' },
      { label: 'Red (Critical)', val: String(counts.red), color: '#DC2626' },
      { label: 'Orange', val: String(counts.orange), color: '#EA580C' },
      { label: 'Yellow', val: String(counts.yellow), color: '#A16207' },
      { label: 'Grey (Suppressed)', val: String(counts.grey), color: '#475569' }
    ];
    const gap = 10;
    const boxW = (pageW - gap * (boxes.length - 1)) / boxes.length;
    let bx = startX;
    for (const b of boxes) {
      doc.roundedRect(bx, 100, boxW, 44, 5).fillAndStroke('#F8FAFC', '#CBD5E1');
      doc.fillColor('#64748B').font('Helvetica-Bold').fontSize(8)
        .text(b.label.toUpperCase(), bx + 10, 109, { width: boxW - 20, lineBreak: false });
      doc.fillColor(b.color).font('Helvetica-Bold').fontSize(15)
        .text(b.val, bx + 10, 122, { width: boxW - 20, lineBreak: false });
      bx += boxW + gap;
    }

    function drawTableHeader(yPos) {
      doc.rect(startX, yPos, pageW, 22).fill('#1E293B');
      let cx = startX;
      doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(8.5);
      for (const col of cols) {
        doc.text(col.label, cx + 6, yPos + 7, { width: col.w - 10, lineBreak: false });
        cx += col.w;
      }
      return yPos + 22;
    }

    let y = drawTableHeader(158);
    const rowH = 20;

    rows.forEach((row, idx) => {
      if (y + rowH > doc.page.height - 46) {
        doc.addPage();
        y = drawTableHeader(36);
      }
      if (idx % 2 === 1) {
        doc.rect(startX, y, pageW, rowH).fill('#F8FAFC');
      }
      doc.moveTo(startX, y + rowH).lineTo(startX + pageW, y + rowH)
        .strokeColor('#E2E8F0').lineWidth(0.5).stroke();

      let cx = startX;
      doc.font('Helvetica').fontSize(8);
      for (const col of cols) {
        let text = row[col.key] ?? 'N/A';
        if (col.key === 'confidenceScore') text = `${Number(text).toFixed(1)}%`;
        if (col.key === 'severityTier') {
          const tierColor = row.severityTier === 'Red'
            ? '#B91C1C'
            : row.severityTier === 'Orange'
              ? '#C2410C'
              : row.severityTier === 'Yellow'
                ? '#A16207'
                : '#475569';
          doc.fillColor(tierColor).font('Helvetica-Bold');
        } else {
          doc.fillColor('#0F172A').font('Helvetica');
        }
        doc.text(String(text), cx + 6, y + 6, { width: col.w - 10, lineBreak: false, ellipsis: true });
        cx += col.w;
      }
      y += rowH;
    });

    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      doc.fillColor('#64748B').font('Helvetica').fontSize(8)
        .text(
          `CrashEcho Incident Report (${start} to ${end}) | Page ${i - range.start + 1} of ${range.count}`,
          startX,
          doc.page.height - 28,
          { width: pageW, align: 'center', lineBreak: false }
        );
    }

    doc.end();
  });
}

async function buildExcelBuffer({ start, end, severity, rows, counts, generatedBy }) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'CrashEcho Web Portal';
  wb.created = new Date();

  const thinBorder = {
    top: { style: 'thin', color: { argb: 'FFD1D5DB' } },
    left: { style: 'thin', color: { argb: 'FFD1D5DB' } },
    bottom: { style: 'thin', color: { argb: 'FFD1D5DB' } },
    right: { style: 'thin', color: { argb: 'FFD1D5DB' } }
  };

  // ---------- SHEET 1: SUMMARY ----------
  const summarySheet = wb.addWorksheet('Summary', { views: [{ showGridLines: true }] });
  summarySheet.columns = [
    { key: 'field', width: 44 },
    { key: 'value', width: 34 }
  ];

  summarySheet.mergeCells('A1:B1');
  const sumTitle = summarySheet.getCell('A1');
  sumTitle.value = 'CrashEcho Historical Incident Report';
  sumTitle.font = { name: 'Calibri', size: 15, bold: true, color: { argb: 'FFFFFFFF' } };
  sumTitle.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  sumTitle.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  summarySheet.getRow(1).height = 32;

  summarySheet.mergeCells('A2:B2');
  const sumSub = summarySheet.getCell('A2');
  sumSub.value = `Period: ${start} to ${end}  |  Filter: ${severity}  |  Generated: ${formatSqlDate(new Date())}`;
  sumSub.font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FFCBD5E1' } };
  sumSub.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
  sumSub.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  summarySheet.getRow(2).height = 22;

  const sumHead = summarySheet.getRow(4);
  sumHead.values = ['Metric / Field', 'Value'];
  sumHead.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF0F172A' } };
  sumHead.height = 24;
  sumHead.eachCell((cell, col) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
    cell.border = thinBorder;
    cell.alignment = { vertical: 'middle', horizontal: col === 2 ? 'right' : 'left', indent: col === 1 ? 1 : 0 };
  });

  const summaryRows = [
    ['Generated By', generatedBy, false],
    ['Verified Collisions (Red / Orange / Yellow)', counts.collisionsTotal, true],
    ['Red (Critical)', counts.red, true],
    ['Orange (Moderate)', counts.orange, true],
    ['Yellow (Minor)', counts.yellow, true],
    ['Grey (Suppressed Telemetry)', counts.grey, true],
    ['Pending Review', counts.pending, true],
    ['Acknowledged', counts.acknowledged, true],
    ['Driver Cancelled', counts.cancelled, true],
    ['Rows Exported in Incidents Sheet', rows.length, true]
  ];

  summaryRows.forEach(([label, val, isNum], idx) => {
    const r = summarySheet.addRow([label, val]);
    r.height = 22;
    const zebra = idx % 2 === 1 ? 'FFF8FAFC' : 'FFFFFFFF';
    r.getCell(1).font = { name: 'Calibri', size: 11, bold: label.startsWith('Verified'), color: { argb: 'FF0F172A' } };
    r.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: zebra } };
    r.getCell(1).alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    r.getCell(1).border = thinBorder;

    r.getCell(2).font = { name: 'Calibri', size: 11, bold: isNum, color: { argb: 'FF0F172A' } };
    r.getCell(2).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: zebra } };
    r.getCell(2).alignment = { vertical: 'middle', horizontal: isNum ? 'right' : 'left' };
    if (isNum) r.getCell(2).numFmt = '#,##0';
    r.getCell(2).border = thinBorder;
  });

  // ---------- SHEET 2: INCIDENTS ----------
  const ws = wb.addWorksheet('Incidents', { views: [{ state: 'frozen', ySplit: 4 }] });
  const cols = [
    { header: 'Event ID', key: 'eventId', width: 22, align: 'left' },
    { header: 'Timestamp', key: 'timestamp', width: 21, align: 'center' },
    { header: 'Vehicle Plate', key: 'plateNumber', width: 15, align: 'center' },
    { header: 'Vehicle Model', key: 'model', width: 24, align: 'left' },
    { header: 'Device MAC', key: 'macAddress', width: 21, align: 'center' },
    { header: 'Detected Sound', key: 'audioClass', width: 22, align: 'left' },
    { header: 'Confidence (%)', key: 'confidenceScore', width: 16, align: 'right' },
    { header: 'Severity Tier', key: 'severityTier', width: 15, align: 'center' },
    { header: 'Latitude', key: 'latitude', width: 13, align: 'right' },
    { header: 'Longitude', key: 'longitude', width: 13, align: 'right' },
    { header: 'Status', key: 'alertStatus', width: 20, align: 'center' }
  ];
  ws.columns = cols.map(({ key, width }) => ({ key, width }));

  const lastColLetter = 'K';
  ws.mergeCells(`A1:${lastColLetter}1`);
  const incTitle = ws.getCell('A1');
  incTitle.value = 'CrashEcho Incident Log Export';
  incTitle.font = { name: 'Calibri', size: 15, bold: true, color: { argb: 'FFFFFFFF' } };
  incTitle.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  incTitle.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(1).height = 32;

  ws.mergeCells(`A2:${lastColLetter}2`);
  const incSub = ws.getCell('A2');
  incSub.value = `Date Range: ${start} to ${end}  |  Severity Filter: ${severity}  |  Total Rows: ${rows.length}  |  By: ${generatedBy}`;
  incSub.font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FFCBD5E1' } };
  incSub.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
  incSub.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(2).height = 22;

  ws.getRow(3).height = 8;

  const headerRow = ws.getRow(4);
  headerRow.values = cols.map((c) => c.header);
  headerRow.height = 26;
  headerRow.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.eachCell((cell, idx) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    cell.alignment = { vertical: 'middle', horizontal: cols[idx - 1].align, wrapText: true };
    cell.border = thinBorder;
  });

  const tierStyle = {
    Red: { fill: 'FFFEE2E2', font: 'FFB91C1C' },
    Orange: { fill: 'FFFFEDD5', font: 'FFC2410C' },
    Yellow: { fill: 'FFFEF9C3', font: 'FFA16207' },
    Grey: { fill: 'FFE2E8F0', font: 'FF475569' }
  };

  rows.forEach((r, rowIdx) => {
    const rowNum = 5 + rowIdx;
    const added = ws.getRow(rowNum);
    added.values = [
      r.eventId,
      r.timestamp,
      r.plateNumber || 'Unassigned',
      r.model || 'N/A',
      r.macAddress || 'N/A',
      r.audioClass,
      Number(r.confidenceScore || 0),
      r.severityTier,
      r.latitude !== null && r.latitude !== undefined ? Number(r.latitude) : '',
      r.longitude !== null && r.longitude !== undefined ? Number(r.longitude) : '',
      r.alertStatus
    ];
    added.height = 22;

    const zebra = rowIdx % 2 === 1 ? 'FFF8FAFC' : 'FFFFFFFF';
    added.eachCell((cell, idx) => {
      const colDef = cols[idx - 1];
      cell.font = { name: 'Calibri', size: 10.5, color: { argb: 'FF0F172A' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: zebra } };
      cell.alignment = { vertical: 'middle', horizontal: colDef.align };
      cell.border = thinBorder;
    });

    added.getCell(7).numFmt = '0.00';
    added.getCell(9).numFmt = '0.000000';
    added.getCell(10).numFmt = '0.000000';

    const t = tierStyle[r.severityTier];
    if (t) {
      added.getCell(8).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: t.fill } };
      added.getCell(8).font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: t.font } };
    }
  });

  if (rows.length > 0) {
    ws.autoFilter = `A4:${lastColLetter}${4 + rows.length}`;
  }
  ws.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 };

  const raw = await wb.xlsx.writeBuffer();
  return Buffer.from(raw);
}


function requireAuth(req, res, next) {
  if (!req.session || !req.session.user) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  return next();
}

function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.session || !req.session.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    if (!allowedRoles.includes(req.session.user.role)) {
      return res.status(403).json({ error: 'Access denied for your role.' });
    }
    return next();
  };
}

function setNoCache(res) {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.set('Pragma', 'no-cache');
  res.set('Expires', '0');
}

// Protected page routes (must come before express.static)
app.get('/', (req, res) => {
  setNoCache(res);
  if (!req.session.user) return res.redirect('/login.html');
  if (req.session.user.role === 'DeviceManager') return res.redirect('/manager.html');
  return res.redirect('/officer.html');
});

app.get('/login.html', (req, res) => {
  setNoCache(res);
  return res.sendFile(path.join(PUBLIC_DIR, 'login.html'));
});

app.get('/manager.html', (req, res) => {
  setNoCache(res);
  if (!req.session.user) return res.redirect('/login.html');
  if (req.session.user.role !== 'DeviceManager') return res.redirect('/officer.html');
  return res.sendFile(path.join(PUBLIC_DIR, 'manager.html'));
});

app.get('/officer.html', (req, res) => {
  setNoCache(res);
  if (!req.session.user) return res.redirect('/login.html');
  if (req.session.user.role !== 'TrafficOfficer') return res.redirect('/manager.html');
  return res.sendFile(path.join(PUBLIC_DIR, 'officer.html'));
});

app.get('/map.html', (req, res) => {
  setNoCache(res);
  if (!req.session.user) return res.redirect('/login.html');
  if (req.session.user.role !== 'TrafficOfficer') return res.redirect('/manager.html');
  return res.sendFile(path.join(PUBLIC_DIR, 'map.html'));
});

app.get('/reports.html', (req, res) => {
  setNoCache(res);
  if (!req.session.user) return res.redirect('/login.html');
  if (req.session.user.role !== 'TrafficOfficer') return res.redirect('/manager.html');
  return res.sendFile(path.join(PUBLIC_DIR, 'reports.html'));
});

app.use(express.static(PUBLIC_DIR, { index: false }));

// ---------- AUTH (FR-013, NFR-004) ----------
app.post('/api/auth/login', async (req, res) => {
  try {
    const username = typeof req.body.username === 'string' ? req.body.username.trim() : '';
    const password = typeof req.body.password === 'string' ? req.body.password : '';

    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required.' });
    }

    const [rows] = await pool.query(
      'SELECT userId, username, passwordHash, role, status FROM `User` WHERE username = ? LIMIT 1',
      [username]
    );

    if (rows.length === 0) {
      return res.status(401).json({ error: 'Invalid username or password.' });
    }

    const user = rows[0];
    if (user.status !== 'Active') {
      return res.status(403).json({ error: 'This account is inactive.' });
    }

    const match = await bcrypt.compare(password, user.passwordHash);
    if (!match) {
      return res.status(401).json({ error: 'Invalid username or password.' });
    }

    req.session.user = {
      userId: user.userId,
      username: user.username,
      role: user.role
    };

    return res.json({ user: req.session.user });
  } catch (err) {
    console.error('Login error:', err);
    return res.status(500).json({ error: 'Server error during login.' });
  }
});

app.post('/api/auth/logout', (req, res) => {
  if (!req.session) return res.json({ message: 'Logged out.' });
  req.session.destroy((err) => {
    res.clearCookie('connect.sid');
    if (err) return res.status(500).json({ error: 'Failed to end session.' });
    return res.json({ message: 'Logged out.' });
  });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  return res.json({ user: req.session.user });
});

app.get('/api/config/maps', requireRole('TrafficOfficer'), (req, res) => {
  return res.json({ apiKey: GOOGLE_MAPS_API_KEY });
});

// ---------- VEHICLES CRUD (FR-014, DeviceManager only) ----------
app.get('/api/vehicles', requireRole('DeviceManager'), async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT v.vehicleId, v.plateNumber, v.model, v.latitude, v.longitude,
              v.lastLocationUpdate, v.status,
              d.deviceId AS pairedDeviceId, d.macAddress AS pairedMac
       FROM Vehicle v
       LEFT JOIN EdgeDevice d ON d.vehicleId = v.vehicleId
       ORDER BY v.vehicleId DESC`
    );
    return res.json({ vehicles: rows });
  } catch (err) {
    console.error('GET /api/vehicles error:', err);
    return res.status(500).json({ error: 'Failed to load vehicles.' });
  }
});

app.post('/api/vehicles', requireRole('DeviceManager'), async (req, res) => {
  try {
    const plateNumber = typeof req.body.plateNumber === 'string'
      ? req.body.plateNumber.trim().toUpperCase()
      : '';
    const model = typeof req.body.model === 'string' ? req.body.model.trim() : '';
    const status = req.body.status === 'Inactive' ? 'Inactive' : 'Active';

    if (!plateNumber || !model) {
      return res.status(400).json({ error: 'Plate number and model are required.' });
    }

    const lat = parseCoord(req.body.latitude, -90, 90);
    const lng = parseCoord(req.body.longitude, -180, 180);
    if (!lat.ok || !lng.ok) {
      return res.status(400).json({ error: 'Latitude must be -90 to 90 and longitude -180 to 180.' });
    }

    const hasCoords = lat.value !== null && lng.value !== null;
    const [result] = await pool.query(
      `INSERT INTO Vehicle (plateNumber, model, latitude, longitude, lastLocationUpdate, status)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [plateNumber, model, lat.value, lng.value, hasCoords ? new Date() : null, status]
    );

    return res.status(201).json({ vehicleId: result.insertId, plateNumber, model, status });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'Plate number already exists.' });
    }
    console.error('POST /api/vehicles error:', err);
    return res.status(500).json({ error: 'Failed to create vehicle.' });
  }
});

app.put('/api/vehicles/:id', requireRole('DeviceManager'), async (req, res) => {
  try {
    const vehicleId = Number(req.params.id);
    if (!Number.isInteger(vehicleId) || vehicleId <= 0) {
      return res.status(400).json({ error: 'Invalid vehicle ID.' });
    }

    const plateNumber = typeof req.body.plateNumber === 'string'
      ? req.body.plateNumber.trim().toUpperCase()
      : '';
    const model = typeof req.body.model === 'string' ? req.body.model.trim() : '';
    const status = req.body.status === 'Inactive' ? 'Inactive' : 'Active';

    if (!plateNumber || !model) {
      return res.status(400).json({ error: 'Plate number and model are required.' });
    }

    const lat = parseCoord(req.body.latitude, -90, 90);
    const lng = parseCoord(req.body.longitude, -180, 180);
    if (!lat.ok || !lng.ok) {
      return res.status(400).json({ error: 'Latitude must be -90 to 90 and longitude -180 to 180.' });
    }

    const hasCoords = lat.value !== null && lng.value !== null;
    const [result] = await pool.query(
      `UPDATE Vehicle
       SET plateNumber = ?, model = ?, latitude = ?, longitude = ?,
           lastLocationUpdate = ?, status = ?
       WHERE vehicleId = ?`,
      [plateNumber, model, lat.value, lng.value, hasCoords ? new Date() : null, status, vehicleId]
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Vehicle not found.' });
    }

    return res.json({ message: 'Vehicle updated.' });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'Plate number already exists.' });
    }
    console.error('PUT /api/vehicles error:', err);
    return res.status(500).json({ error: 'Failed to update vehicle.' });
  }
});

app.delete('/api/vehicles/:id', requireRole('DeviceManager'), async (req, res) => {
  try {
    const vehicleId = Number(req.params.id);
    if (!Number.isInteger(vehicleId) || vehicleId <= 0) {
      return res.status(400).json({ error: 'Invalid vehicle ID.' });
    }

    const [result] = await pool.query('DELETE FROM Vehicle WHERE vehicleId = ?', [vehicleId]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Vehicle not found.' });
    }

    return res.json({ message: 'Vehicle deleted.' });
  } catch (err) {
    console.error('DELETE /api/vehicles error:', err);
    return res.status(500).json({ error: 'Failed to delete vehicle.' });
  }
});

// ---------- EDGE DEVICES CRUD (FR-015, DeviceManager only) ----------
app.get('/api/devices', requireRole('DeviceManager'), async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT d.deviceId, d.macAddress, d.location, d.deviceStatus, d.vehicleId,
              v.plateNumber, v.model
       FROM EdgeDevice d
       LEFT JOIN Vehicle v ON v.vehicleId = d.vehicleId
       ORDER BY d.deviceId DESC`
    );
    return res.json({ devices: rows });
  } catch (err) {
    console.error('GET /api/devices error:', err);
    return res.status(500).json({ error: 'Failed to load edge devices.' });
  }
});

app.post('/api/devices', requireRole('DeviceManager'), async (req, res) => {
  try {
    const macAddress = normalizeMac(req.body.macAddress);
    const location = typeof req.body.location === 'string' ? req.body.location.trim() : '';
    const deviceStatus = req.body.deviceStatus === 'Inactive' ? 'Inactive' : 'Active';
    const rawVehicleId = req.body.vehicleId;
    const vehicleId = rawVehicleId === '' || rawVehicleId === null || rawVehicleId === undefined
      ? null
      : Number(rawVehicleId);

    if (!macAddress) {
      return res.status(400).json({ error: 'Valid MAC address required (e.g. AA:BB:CC:DD:EE:FF).' });
    }
    if (!location) {
      return res.status(400).json({ error: 'Mount location is required.' });
    }
    if (vehicleId !== null && (!Number.isInteger(vehicleId) || vehicleId <= 0)) {
      return res.status(400).json({ error: 'Invalid vehicle selection.' });
    }

    if (vehicleId !== null) {
      const [vehRows] = await pool.query('SELECT vehicleId FROM Vehicle WHERE vehicleId = ?', [vehicleId]);
      if (vehRows.length === 0) {
        return res.status(400).json({ error: 'Selected vehicle does not exist.' });
      }
      const [pairedRows] = await pool.query(
        'SELECT deviceId FROM EdgeDevice WHERE vehicleId = ? LIMIT 1',
        [vehicleId]
      );
      if (pairedRows.length > 0) {
        return res.status(409).json({ error: 'That vehicle is already paired with another device.' });
      }
    }

    const [result] = await pool.query(
      `INSERT INTO EdgeDevice (macAddress, location, deviceStatus, vehicleId)
       VALUES (?, ?, ?, ?)`,
      [macAddress, location, deviceStatus, vehicleId]
    );

    return res.status(201).json({ deviceId: result.insertId, macAddress, location, deviceStatus, vehicleId });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      const msg = String(err.sqlMessage || '').toLowerCase();
      if (msg.includes('mac')) {
        return res.status(409).json({ error: 'MAC address already registered.' });
      }
      return res.status(409).json({ error: 'That vehicle is already paired with another device.' });
    }
    console.error('POST /api/devices error:', err);
    return res.status(500).json({ error: 'Failed to register edge device.' });
  }
});

app.put('/api/devices/:id', requireRole('DeviceManager'), async (req, res) => {
  try {
    const deviceId = Number(req.params.id);
    if (!Number.isInteger(deviceId) || deviceId <= 0) {
      return res.status(400).json({ error: 'Invalid device ID.' });
    }

    const macAddress = normalizeMac(req.body.macAddress);
    const location = typeof req.body.location === 'string' ? req.body.location.trim() : '';
    const deviceStatus = req.body.deviceStatus === 'Inactive' ? 'Inactive' : 'Active';
    const rawVehicleId = req.body.vehicleId;
    const vehicleId = rawVehicleId === '' || rawVehicleId === null || rawVehicleId === undefined
      ? null
      : Number(rawVehicleId);

    if (!macAddress) {
      return res.status(400).json({ error: 'Valid MAC address required (e.g. AA:BB:CC:DD:EE:FF).' });
    }
    if (!location) {
      return res.status(400).json({ error: 'Mount location is required.' });
    }
    if (vehicleId !== null && (!Number.isInteger(vehicleId) || vehicleId <= 0)) {
      return res.status(400).json({ error: 'Invalid vehicle selection.' });
    }

    if (vehicleId !== null) {
      const [vehRows] = await pool.query('SELECT vehicleId FROM Vehicle WHERE vehicleId = ?', [vehicleId]);
      if (vehRows.length === 0) {
        return res.status(400).json({ error: 'Selected vehicle does not exist.' });
      }
      const [pairedRows] = await pool.query(
        'SELECT deviceId FROM EdgeDevice WHERE vehicleId = ? AND deviceId <> ? LIMIT 1',
        [vehicleId, deviceId]
      );
      if (pairedRows.length > 0) {
        return res.status(409).json({ error: 'That vehicle is already paired with another device.' });
      }
    }

    const [result] = await pool.query(
      `UPDATE EdgeDevice
       SET macAddress = ?, location = ?, deviceStatus = ?, vehicleId = ?
       WHERE deviceId = ?`,
      [macAddress, location, deviceStatus, vehicleId, deviceId]
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Edge device not found.' });
    }

    return res.json({ message: 'Edge device updated.' });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      const msg = String(err.sqlMessage || '').toLowerCase();
      if (msg.includes('mac')) {
        return res.status(409).json({ error: 'MAC address already registered.' });
      }
      return res.status(409).json({ error: 'That vehicle is already paired with another device.' });
    }
    console.error('PUT /api/devices error:', err);
    return res.status(500).json({ error: 'Failed to update edge device.' });
  }
});

app.delete('/api/devices/:id', requireRole('DeviceManager'), async (req, res) => {
  try {
    const deviceId = Number(req.params.id);
    if (!Number.isInteger(deviceId) || deviceId <= 0) {
      return res.status(400).json({ error: 'Invalid device ID.' });
    }

    const [result] = await pool.query('DELETE FROM EdgeDevice WHERE deviceId = ?', [deviceId]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Edge device not found.' });
    }

    return res.json({ message: 'Edge device deleted.' });
  } catch (err) {
    console.error('DELETE /api/devices error:', err);
    return res.status(500).json({ error: 'Failed to delete edge device.' });
  }
});

// ---------- USERS CRUD (FR-016, DeviceManager only) ----------
app.get('/api/users', requireRole('DeviceManager'), async (req, res) => {
  try {
    const [rows] = await pool.query(
      'SELECT userId, username, role, status FROM `User` ORDER BY userId DESC'
    );
    return res.json({ users: rows });
  } catch (err) {
    console.error('GET /api/users error:', err);
    return res.status(500).json({ error: 'Failed to load users.' });
  }
});

app.post('/api/users', requireRole('DeviceManager'), async (req, res) => {
  try {
    const username = typeof req.body.username === 'string' ? req.body.username.trim() : '';
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    const role = req.body.role;
    const status = req.body.status === 'Inactive' ? 'Inactive' : 'Active';

    if (!username) {
      return res.status(400).json({ error: 'Username is required.' });
    }
    if (password.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    }
    if (role !== 'TrafficOfficer' && role !== 'DeviceManager') {
      return res.status(400).json({ error: 'Role must be TrafficOfficer or DeviceManager.' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const [result] = await pool.query(
      'INSERT INTO `User` (username, passwordHash, role, status) VALUES (?, ?, ?, ?)',
      [username, passwordHash, role, status]
    );

    return res.status(201).json({ userId: result.insertId, username, role, status });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'Username already exists.' });
    }
    console.error('POST /api/users error:', err);
    return res.status(500).json({ error: 'Failed to create user.' });
  }
});

app.put('/api/users/:id', requireRole('DeviceManager'), async (req, res) => {
  try {
    const userId = Number(req.params.id);
    if (!Number.isInteger(userId) || userId <= 0) {
      return res.status(400).json({ error: 'Invalid user ID.' });
    }

    const username = typeof req.body.username === 'string' ? req.body.username.trim() : '';
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    const role = req.body.role;
    const status = req.body.status === 'Inactive' ? 'Inactive' : 'Active';

    if (!username) {
      return res.status(400).json({ error: 'Username is required.' });
    }
    if (role !== 'TrafficOfficer' && role !== 'DeviceManager') {
      return res.status(400).json({ error: 'Role must be TrafficOfficer or DeviceManager.' });
    }
    if (userId === req.session.user.userId && status !== 'Active') {
      return res.status(400).json({ error: 'You cannot set your own active account to Inactive.' });
    }

    let result;
    if (password.length > 0) {
      if (password.length < 8) {
        return res.status(400).json({ error: 'New password must be at least 8 characters.' });
      }
      const passwordHash = await bcrypt.hash(password, 10);
      [result] = await pool.query(
        'UPDATE `User` SET username = ?, passwordHash = ?, role = ?, status = ? WHERE userId = ?',
        [username, passwordHash, role, status, userId]
      );
    } else {
      [result] = await pool.query(
        'UPDATE `User` SET username = ?, role = ?, status = ? WHERE userId = ?',
        [username, role, status, userId]
      );
    }

    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'User not found.' });
    }

    return res.json({ message: 'User updated.' });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'Username already exists.' });
    }
    console.error('PUT /api/users error:', err);
    return res.status(500).json({ error: 'Failed to update user.' });
  }
});

app.delete('/api/users/:id', requireRole('DeviceManager'), async (req, res) => {
  try {
    const userId = Number(req.params.id);
    if (!Number.isInteger(userId) || userId <= 0) {
      return res.status(400).json({ error: 'Invalid user ID.' });
    }
    if (userId === req.session.user.userId) {
      return res.status(400).json({ error: 'You cannot delete your own active account.' });
    }

    const [result] = await pool.query('DELETE FROM `User` WHERE userId = ?', [userId]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'User not found.' });
    }

    return res.json({ message: 'User deleted.' });
  } catch (err) {
    console.error('DELETE /api/users error:', err);
    return res.status(500).json({ error: 'Failed to delete user.' });
  }
});

// ---------- ALERTS INGEST & REVIEW (FR-008, FR-009, FR-010) ----------
app.post('/api/alerts', async (req, res) => {
  const apiKey = req.get('x-api-key');
  if (!apiKey || apiKey !== EDGE_API_KEY) {
    return res.status(401).json({ error: 'Valid edge API key required.' });
  }

  try {
    const eventId = typeof req.body.eventId === 'string' ? req.body.eventId.trim() : '';
    const audioClass = typeof req.body.audioClass === 'string' ? req.body.audioClass.trim() : '';
    const severityTier = typeof req.body.severityTier === 'string' ? req.body.severityTier.trim() : '';
    const confidenceScore = Number(req.body.confidenceScore);
    const mysqlTime = toMySqlDatetime(req.body.timestamp);

    if (!eventId || !audioClass || !Number.isFinite(confidenceScore) || confidenceScore < 0 || confidenceScore > 100) {
      return res.status(400).json({ error: 'eventId, audioClass, and confidenceScore (0 to 100) are required.' });
    }
    if (!['Red', 'Orange', 'Yellow', 'Grey'].includes(severityTier)) {
      return res.status(400).json({ error: 'severityTier must be Red, Orange, Yellow, or Grey.' });
    }
    if (!mysqlTime) {
      return res.status(400).json({ error: 'Invalid timestamp format.' });
    }

    const lat = parseCoord(req.body.latitude, -90, 90);
    const lng = parseCoord(req.body.longitude, -180, 180);
    if (!lat.ok || !lng.ok) {
      return res.status(400).json({ error: 'Invalid latitude or longitude.' });
    }

    const vehicleId = req.body.vehicleId ? Number(req.body.vehicleId) : null;
    const deviceId = req.body.deviceId ? Number(req.body.deviceId) : null;

    if (vehicleId !== null && (!Number.isInteger(vehicleId) || vehicleId <= 0)) {
      return res.status(400).json({ error: 'Invalid vehicleId.' });
    }
    if (deviceId !== null && (!Number.isInteger(deviceId) || deviceId <= 0)) {
      return res.status(400).json({ error: 'Invalid deviceId.' });
    }

    const telemetryEntry = {
      eventId,
      vehicleId,
      deviceId,
      timestamp: mysqlTime,
      audioClass,
      confidenceScore: Number(confidenceScore.toFixed(2)),
      severityTier,
      latitude: lat.value,
      longitude: lng.value,
      receivedAt: new Date().toISOString()
    };

    if (severityTier === 'Grey') {
      appendTelemetry(telemetryEntry);
      return res.status(201).json({ message: 'Grey event logged to cloud JSON telemetry.', stored: 'telemetry_only' });
    }

    const [result] = await pool.query(
      `INSERT INTO NotificationLog
       (eventId, vehicleId, deviceId, timestamp, audioClass, confidenceScore, severityTier, latitude, longitude, alertStatus)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending')`,
      [
        eventId,
        vehicleId,
        deviceId,
        mysqlTime,
        audioClass,
        Number(confidenceScore.toFixed(2)),
        severityTier,
        lat.value,
        lng.value
      ]
    );

    appendTelemetry({ ...telemetryEntry, alertId: result.insertId, alertStatus: 'Pending' });

    return res.status(201).json({
      message: 'Collision alert saved.',
      alertId: result.insertId,
      eventId,
      severityTier,
      alertStatus: 'Pending'
    });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'Duplicate eventId rejected.' });
    }
    if (err.code === 'ER_NO_REFERENCED_ROW_2') {
      return res.status(400).json({ error: 'Referenced vehicleId or deviceId does not exist.' });
    }
    console.error('POST /api/alerts error:', err);
    return res.status(500).json({ error: 'Failed to store alert.' });
  }
});

app.get('/api/alerts', requireRole('TrafficOfficer'), async (req, res) => {
  try {
    const [alerts] = await pool.query(
      `SELECT n.alertId, n.eventId, n.vehicleId, n.deviceId, n.timestamp,
              n.audioClass, n.confidenceScore, n.severityTier,
              n.latitude, n.longitude, n.alertStatus,
              COALESCE(v.plateNumber, 'Unassigned') AS plateNumber,
              COALESCE(v.model, 'N/A') AS model,
              COALESCE(d.macAddress, 'N/A') AS macAddress,
              COALESCE(d.location, 'N/A') AS deviceLocation
       FROM NotificationLog n
       LEFT JOIN Vehicle v ON v.vehicleId = n.vehicleId
       LEFT JOIN EdgeDevice d ON d.deviceId = n.deviceId
       WHERE n.severityTier IN ('Red', 'Orange', 'Yellow')
       ORDER BY FIELD(n.severityTier, 'Red', 'Orange', 'Yellow') ASC, n.timestamp DESC`
    );

    const [actions] = await pool.query(
      `SELECT a.actionId, a.alertId, a.timestamp, a.actionType, a.remarks,
              COALESCE(u.username, 'In-Vehicle') AS actorName
       FROM ActionLog a
       LEFT JOIN \`User\` u ON u.userId = a.userId
       WHERE a.alertId IS NOT NULL
       ORDER BY a.timestamp DESC`
    );

    const actionsByAlert = {};
    for (const act of actions) {
      if (!actionsByAlert[act.alertId]) actionsByAlert[act.alertId] = [];
      actionsByAlert[act.alertId].push({ ...act, timestamp: formatSqlDate(act.timestamp) });
    }

    const enriched = alerts.map((a) => ({
      ...a,
      timestamp: formatSqlDate(a.timestamp),
      actions: actionsByAlert[a.alertId] || []
    }));

    return res.json({ alerts: enriched });
  } catch (err) {
    console.error('GET /api/alerts error:', err);
    return res.status(500).json({ error: 'Failed to load alerts.' });
  }
});

app.patch('/api/alerts/:id/acknowledge', requireRole('TrafficOfficer'), async (req, res) => {
  const alertId = Number(req.params.id);
  if (!Number.isInteger(alertId) || alertId <= 0) {
    return res.status(400).json({ error: 'Invalid alert ID.' });
  }

  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();

    const [rows] = await conn.query(
      'SELECT alertId, deviceId, alertStatus FROM NotificationLog WHERE alertId = ? FOR UPDATE',
      [alertId]
    );

    if (rows.length === 0) {
      await conn.rollback();
      return res.status(404).json({ error: 'Alert not found.' });
    }

    if (rows[0].alertStatus !== 'Pending') {
      await conn.rollback();
      return res.status(400).json({ error: 'Only Pending alerts can be acknowledged.' });
    }

    await conn.query(
      "UPDATE NotificationLog SET alertStatus = 'Acknowledged' WHERE alertId = ?",
      [alertId]
    );

    const remarks = `Acknowledged by ${req.session.user.username}`;
    await conn.query(
      `INSERT INTO ActionLog (userId, alertId, deviceId, actionType, remarks)
       VALUES (?, ?, ?, 'Acknowledged', ?)`,
      [req.session.user.userId, alertId, rows[0].deviceId, remarks]
    );

    await conn.commit();
    return res.json({ message: 'Alert acknowledged.', alertId, alertStatus: 'Acknowledged' });
  } catch (err) {
    if (conn) await conn.rollback();
    console.error('PATCH /api/alerts/:id/acknowledge error:', err);
    return res.status(500).json({ error: 'Failed to acknowledge alert.' });
  } finally {
    if (conn) conn.release();
  }
});

// ---------- REAL-TIME VEHICLE MAP (UC-004: FR-011, FR-012) ----------
app.get('/api/map/vehicles', requireRole('TrafficOfficer'), async (req, res) => {
  try {
    const [vehicles] = await pool.query(
      `SELECT v.vehicleId, v.plateNumber, v.model, v.latitude, v.longitude,
              v.lastLocationUpdate, v.status,
              d.deviceId, d.macAddress, d.location AS deviceLocation
       FROM Vehicle v
       LEFT JOIN EdgeDevice d ON d.vehicleId = v.vehicleId
       ORDER BY v.plateNumber ASC`
    );

    const [alerts] = await pool.query(
      `SELECT alertId, eventId, vehicleId, timestamp, audioClass, confidenceScore,
              severityTier, latitude, longitude, alertStatus
       FROM NotificationLog
       WHERE vehicleId IS NOT NULL
         AND severityTier IN ('Red', 'Orange', 'Yellow')
       ORDER BY timestamp DESC, alertId DESC`
    );

    const latestByVehicle = {};
    const activeByVehicle = {};
    for (const raw of alerts) {
      const a = { ...raw, timestamp: formatSqlDate(raw.timestamp), confidenceScore: Number(raw.confidenceScore) };
      if (!latestByVehicle[a.vehicleId]) {
        latestByVehicle[a.vehicleId] = a;
      }
      if (a.alertStatus === 'Pending') {
        const cur = activeByVehicle[a.vehicleId];
        if (!cur || TIER_ORDER[a.severityTier] < TIER_ORDER[cur.severityTier]) {
          activeByVehicle[a.vehicleId] = a;
        }
      }
    }

    const RECENT_MS = 72 * 60 * 60 * 1000;
    const now = Date.now();

    const mapped = vehicles.map((v) => {
      const latestAlert = latestByVehicle[v.vehicleId] || null;
      const activeAlert = activeByVehicle[v.vehicleId] || null;
      const useAlertCoords =
        activeAlert && activeAlert.latitude !== null && activeAlert.longitude !== null;

      const displayLat = useAlertCoords
        ? Number(activeAlert.latitude)
        : v.latitude !== null ? Number(v.latitude) : null;
      const displayLng = useAlertCoords
        ? Number(activeAlert.longitude)
        : v.longitude !== null ? Number(v.longitude) : null;

      const lastUpdDate = v.lastLocationUpdate ? new Date(v.lastLocationUpdate) : null;
      const isRecentUpdate =
        Boolean(activeAlert) ||
        Boolean(lastUpdDate && !Number.isNaN(lastUpdDate.getTime()) && now - lastUpdDate.getTime() <= RECENT_MS);

      return {
        vehicleId: v.vehicleId,
        plateNumber: v.plateNumber,
        model: v.model,
        status: v.status,
        deviceId: v.deviceId || null,
        macAddress: v.macAddress || null,
        deviceLocation: v.deviceLocation || null,
        registeredLatitude: v.latitude !== null ? Number(v.latitude) : null,
        registeredLongitude: v.longitude !== null ? Number(v.longitude) : null,
        lastLocationUpdate: formatSqlDate(v.lastLocationUpdate) || null,
        displayLatitude: displayLat,
        displayLongitude: displayLng,
        coordSource: useAlertCoords ? 'Alert Coordinates' : 'Registered Coordinates',
        isRecentUpdate,
        pinTier: activeAlert ? activeAlert.severityTier : 'Normal',
        activeAlert,
        latestAlert
      };
    });

    mapped.sort((a, b) => {
      const rank = { Red: 1, Orange: 2, Yellow: 3, Normal: 4 };
      if (rank[a.pinTier] !== rank[b.pinTier]) return rank[a.pinTier] - rank[b.pinTier];
      return a.plateNumber.localeCompare(b.plateNumber);
    });

    return res.json({ vehicles: mapped });
  } catch (err) {
    console.error('GET /api/map/vehicles error:', err);
    return res.status(500).json({ error: 'Failed to load map vehicle locations.' });
  }
});

// ---------- HISTORICAL INCIDENT REPORTS (UC-006: FR-019, FR-020, FR-021) ----------
app.get('/api/reports', requireRole('TrafficOfficer'), async (req, res) => {
  const parsed = parseReportQuery(req.query);
  if (!parsed.ok) {
    return res.status(400).json({ error: parsed.error });
  }

  try {
    const data = await fetchReportData(parsed.start, parsed.end, parsed.severity);
    return res.json(data);
  } catch (err) {
    console.error('GET /api/reports error:', err);
    return res.status(500).json({ error: 'Failed to load incident report.' });
  }
});

app.get('/api/reports/export/pdf', requireRole('TrafficOfficer'), async (req, res) => {
  const parsed = parseReportQuery(req.query);
  if (!parsed.ok) {
    return res.status(400).json({ error: parsed.error });
  }

  try {
    const data = await fetchReportData(parsed.start, parsed.end, parsed.severity);
    if (data.rows.length === 0) {
      return res.status(400).json({ error: 'No matching records to export.' });
    }

    const pdfBuffer = await buildPdfBuffer({
      ...data,
      generatedBy: req.session.user.username
    });

    const remarks = `Exported PDF report (${parsed.start} to ${parsed.end}, ${parsed.severity}, ${data.rows.length} rows).`;
    await pool.query(
      `INSERT INTO ActionLog (userId, alertId, deviceId, actionType, remarks)
       VALUES (?, NULL, NULL, 'Report Export', ?)`,
      [req.session.user.userId, remarks]
    );

    const filename = `crashecho_report_${parsed.start}_to_${parsed.end}_${parsed.severity.toLowerCase()}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(pdfBuffer);
  } catch (err) {
    console.error('PDF export error:', err);
    return res.status(500).json({ error: 'Failed to generate PDF report.' });
  }
});

app.get('/api/reports/export/excel', requireRole('TrafficOfficer'), async (req, res) => {
  const parsed = parseReportQuery(req.query);
  if (!parsed.ok) {
    return res.status(400).json({ error: parsed.error });
  }

  try {
    const data = await fetchReportData(parsed.start, parsed.end, parsed.severity);
    if (data.rows.length === 0) {
      return res.status(400).json({ error: 'No matching records to export.' });
    }

    const excelBuffer = await buildExcelBuffer({
      ...data,
      generatedBy: req.session.user.username
    });

    const remarks = `Exported Excel report (${parsed.start} to ${parsed.end}, ${parsed.severity}, ${data.rows.length} rows).`;
    await pool.query(
      `INSERT INTO ActionLog (userId, alertId, deviceId, actionType, remarks)
       VALUES (?, NULL, NULL, 'Report Export', ?)`,
      [req.session.user.userId, remarks]
    );

    const filename = `crashecho_report_${parsed.start}_to_${parsed.end}_${parsed.severity.toLowerCase()}.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(excelBuffer);
  } catch (err) {
    console.error('Excel export error:', err);
    return res.status(500).json({ error: 'Failed to generate Excel report.' });
  }
});

// ---------- STARTUP & DEMO ACCOUNT SEED ----------
async function ensureDemoUsers() {
  const demoUsers = [
    { username: 'manager', password: 'Manager@123', role: 'DeviceManager' },
    { username: 'officer', password: 'Officer@123', role: 'TrafficOfficer' }
  ];

  for (const acc of demoUsers) {
    const [existing] = await pool.query(
      'SELECT userId FROM `User` WHERE username = ? LIMIT 1',
      [acc.username]
    );
    if (existing.length === 0) {
      const hash = await bcrypt.hash(acc.password, 10);
      await pool.query(
        'INSERT INTO `User` (username, passwordHash, role, status) VALUES (?, ?, ?, ?)',
        [acc.username, hash, acc.role, 'Active']
      );
      console.log(`Seeded demo user: ${acc.username} (${acc.role})`);
    }
  }
}

async function startServer() {
  await pool.query('SELECT 1');
  await ensureDemoUsers();
  app.listen(PORT, () => {
    console.log(`CrashEcho server running at http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Startup failed. Is MySQL running in XAMPP and schema.sql loaded?', err.message);
  process.exit(1);
});
