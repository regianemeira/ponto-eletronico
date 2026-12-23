const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const path = require('path');
const fs = require('fs');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'ponto.db');
const UPLOADS_DIR = process.env.UPLOADS_DIR || path.join(__dirname, 'uploads');
let db;

function getDb() {
  if (!db) {
    db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    init();
  }
  return db;
}

function ensureUploadsDir() {
  if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  return UPLOADS_DIR;
}

function init() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS employees (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      pin_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'employee',
      weekly_hours INTEGER NOT NULL DEFAULT 44,
      expected_entry_time TEXT NOT NULL DEFAULT '08:00',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (date('now'))
    );

    CREATE TABLE IF NOT EXISTS records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL,
      date TEXT NOT NULL,
      entry TEXT,
      break_start TEXT,
      break_end TEXT,
      exit_time TEXT,
      notes TEXT,
      signed INTEGER NOT NULL DEFAULT 0,
      signed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS correction_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL,
      record_id INTEGER,
      date TEXT NOT NULL,
      field TEXT NOT NULL,
      old_value TEXT,
      new_value TEXT NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      admin_notes TEXT,
      reviewed_by INTEGER,
      reviewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE,
      FOREIGN KEY (record_id) REFERENCES records(id) ON DELETE SET NULL,
      FOREIGN KEY (reviewed_by) REFERENCES employees(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS medical_certificates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL,
      date_from TEXT NOT NULL,
      date_to TEXT NOT NULL,
      days INTEGER NOT NULL,
      doctor_name TEXT,
      crm TEXT,
      description TEXT,
      file_path TEXT,
      file_name TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      admin_notes TEXT,
      reviewed_by INTEGER,
      reviewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE,
      FOREIGN KEY (reviewed_by) REFERENCES employees(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS timesheet_signatures (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL,
      month INTEGER NOT NULL,
      year INTEGER NOT NULL,
      signed_at TEXT NOT NULL DEFAULT (datetime('now')),
      ip_address TEXT,
      UNIQUE(employee_id, month, year),
      FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS on_call_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL,
      date TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      called_in INTEGER NOT NULL DEFAULT 0,
      called_start TEXT,
      called_end TEXT,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS monthly_closings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL,
      month INTEGER NOT NULL,
      year INTEGER NOT NULL,
      total_worked INTEGER NOT NULL DEFAULT 0,
      total_expected INTEGER NOT NULL DEFAULT 0,
      overtime INTEGER NOT NULL DEFAULT 0,
      hour_bank_balance INTEGER NOT NULL DEFAULT 0,
      absences INTEGER NOT NULL DEFAULT 0,
      late_days INTEGER NOT NULL DEFAULT 0,
      late_minutes INTEGER NOT NULL DEFAULT 0,
      on_call_hours REAL NOT NULL DEFAULT 0,
      justified_absences INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'open',
      closed_by INTEGER,
      closed_at TEXT,
      notes TEXT,
      UNIQUE(employee_id, month, year),
      FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE,
      FOREIGN KEY (closed_by) REFERENCES employees(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_records_employee_date ON records(employee_id, date);
    CREATE INDEX IF NOT EXISTS idx_records_date ON records(date);
    CREATE INDEX IF NOT EXISTS idx_corrections_employee ON correction_requests(employee_id);
    CREATE INDEX IF NOT EXISTS idx_corrections_status ON correction_requests(status);
    CREATE INDEX IF NOT EXISTS idx_certificates_employee ON medical_certificates(employee_id);
    CREATE INDEX IF NOT EXISTS idx_certificates_status ON medical_certificates(status);
    CREATE INDEX IF NOT EXISTS idx_on_call_employee ON on_call_entries(employee_id, date);
    CREATE INDEX IF NOT EXISTS idx_closings_employee ON monthly_closings(employee_id, month, year);

    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL,
      endpoint TEXT NOT NULL UNIQUE,
      keys_p256dh TEXT NOT NULL,
      keys_auth TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_push_employee ON push_subscriptions(employee_id);

    CREATE TABLE IF NOT EXISTS clock_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL,
      record_id INTEGER,
      action TEXT NOT NULL,
      time TEXT NOT NULL,
      date TEXT NOT NULL,
      latitude REAL,
      longitude REAL,
      accuracy REAL,
      address TEXT,
      ip_address TEXT,
      user_agent TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE,
      FOREIGN KEY (record_id) REFERENCES records(id) ON DELETE SET NULL
    );
    CREATE INDEX IF NOT EXISTS idx_clock_logs_employee ON clock_logs(employee_id, date);

    CREATE TABLE IF NOT EXISTS geofences (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      latitude REAL NOT NULL,
      longitude REAL NOT NULL,
      radius INTEGER NOT NULL DEFAULT 200,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  // Migrations for existing tables
  try { db.prepare("SELECT signed FROM records LIMIT 1").get(); }
  catch { db.exec("ALTER TABLE records ADD COLUMN signed INTEGER NOT NULL DEFAULT 0; ALTER TABLE records ADD COLUMN signed_at TEXT;"); }
  try { db.prepare("SELECT expected_entry_time FROM employees LIMIT 1").get(); }
  catch { db.exec("ALTER TABLE employees ADD COLUMN expected_entry_time TEXT NOT NULL DEFAULT '08:00';"); }
  try { db.prepare("SELECT geo_required FROM employees LIMIT 1").get(); }
  catch { db.exec("ALTER TABLE employees ADD COLUMN geo_required INTEGER NOT NULL DEFAULT 0;"); }

  const count = db.prepare('SELECT COUNT(*) as c FROM employees').get().c;
  if (count === 0) {
    const hash = bcrypt.hashSync('1234', 10);
    db.prepare(`
      INSERT INTO employees (name, email, pin_hash, role, weekly_hours)
      VALUES (?, ?, ?, ?, ?)
    `).run('Administrador', 'admin', hash, 'admin', 44);
  }
}

// ─── Employees ───

function getEmployees() {
  return getDb().prepare('SELECT id, name, email, role, weekly_hours, expected_entry_time, geo_required, active, created_at FROM employees ORDER BY name').all();
}

function getEmployee(id) {
  return getDb().prepare('SELECT id, name, email, role, weekly_hours, expected_entry_time, geo_required, active, created_at FROM employees WHERE id = ?').get(id);
}

function getActiveEmployees() {
  return getDb().prepare('SELECT id, name, email, role, weekly_hours, expected_entry_time, geo_required, active, created_at FROM employees WHERE active = 1 ORDER BY name').all();
}

function authenticate(email, pin) {
  const emp = getDb().prepare('SELECT * FROM employees WHERE email = ? AND active = 1').get(email);
  if (!emp) return null;
  if (!bcrypt.compareSync(pin, emp.pin_hash)) return null;
  const { pin_hash, ...safe } = emp;
  return safe;
}

function createEmployee({ name, email, pin, role, weekly_hours, expected_entry_time, geo_required }) {
  const hash = bcrypt.hashSync(pin, 10);
  const result = getDb().prepare(`
    INSERT INTO employees (name, email, pin_hash, role, weekly_hours, expected_entry_time, geo_required) VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(name, email, hash, role || 'employee', weekly_hours || 44, expected_entry_time || '08:00', geo_required ? 1 : 0);
  return getEmployee(result.lastInsertRowid);
}

function updateEmployee(id, { name, email, pin, role, weekly_hours, expected_entry_time, geo_required, active }) {
  const emp = getDb().prepare('SELECT * FROM employees WHERE id = ?').get(id);
  if (!emp) return null;
  const geoReq = geo_required != null ? (geo_required ? 1 : 0) : emp.geo_required;
  if (pin) {
    const hash = bcrypt.hashSync(pin, 10);
    getDb().prepare(`UPDATE employees SET name=?, email=?, pin_hash=?, role=?, weekly_hours=?, expected_entry_time=?, geo_required=?, active=? WHERE id=?`)
      .run(name || emp.name, email || emp.email, hash, role ?? emp.role, weekly_hours ?? emp.weekly_hours, expected_entry_time ?? emp.expected_entry_time, geoReq, active ?? emp.active, id);
  } else {
    getDb().prepare(`UPDATE employees SET name=?, email=?, role=?, weekly_hours=?, expected_entry_time=?, geo_required=?, active=? WHERE id=?`)
      .run(name || emp.name, email || emp.email, role ?? emp.role, weekly_hours ?? emp.weekly_hours, expected_entry_time ?? emp.expected_entry_time, geoReq, active ?? emp.active, id);
  }
  return getEmployee(id);
}

function deleteEmployee(id) {
  getDb().prepare('DELETE FROM employees WHERE id = ?').run(id);
}

// ─── Records ───

function getRecords({ employee_id, date_from, date_to } = {}) {
  let sql = 'SELECT r.*, e.name as employee_name FROM records r JOIN employees e ON r.employee_id = e.id WHERE 1=1';
  const params = [];
  if (employee_id) { sql += ' AND r.employee_id = ?'; params.push(employee_id); }
  if (date_from) { sql += ' AND r.date >= ?'; params.push(date_from); }
  if (date_to) { sql += ' AND r.date <= ?'; params.push(date_to); }
  sql += ' ORDER BY r.date DESC, e.name';
  return getDb().prepare(sql).all(...params);
}

function getRecord(id) {
  return getDb().prepare('SELECT r.*, e.name as employee_name FROM records r JOIN employees e ON r.employee_id = e.id WHERE r.id = ?').get(id);
}

function getTodayRecord(employee_id) {
  const today = new Date().toISOString().slice(0, 10);
  return getDb().prepare('SELECT * FROM records WHERE employee_id = ? AND date = ?').get(employee_id, today);
}

function createRecord({ employee_id, date, entry, break_start, break_end, exit_time, notes }) {
  const result = getDb().prepare(`
    INSERT INTO records (employee_id, date, entry, break_start, break_end, exit_time, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(employee_id, date, entry || null, break_start || null, break_end || null, exit_time || null, notes || null);
  return getRecord(result.lastInsertRowid);
}

function updateRecord(id, { entry, break_start, break_end, exit_time, notes, date }) {
  const rec = getDb().prepare('SELECT * FROM records WHERE id = ?').get(id);
  if (!rec) return null;
  getDb().prepare(`
    UPDATE records SET entry=?, break_start=?, break_end=?, exit_time=?, notes=?, date=?, updated_at=datetime('now') WHERE id=?
  `).run(
    entry ?? rec.entry, break_start ?? rec.break_start, break_end ?? rec.break_end,
    exit_time ?? rec.exit_time, notes ?? rec.notes, date ?? rec.date, id
  );
  return getRecord(id);
}

function deleteRecord(id) {
  getDb().prepare('DELETE FROM records WHERE id = ?').run(id);
}

function hasOddPunch(employee_id) {
  const rec = getTodayRecord(employee_id);
  if (!rec) return false;
  if (rec.entry && !rec.break_start && !rec.exit_time) return true;
  if (rec.break_start && !rec.break_end) return true;
  return false;
}

function clockAction(employee_id, action, geo) {
  const today = new Date().toISOString().slice(0, 10);
  const now = new Date().toTimeString().slice(0, 5);
  let rec = getTodayRecord(employee_id);

  // Geofence check if employee requires geo
  const emp = getEmployee(employee_id);
  if (emp && emp.geo_required && (!geo || geo.latitude == null)) {
    return { error: 'Localização obrigatória para registrar ponto' };
  }
  if (geo && geo.latitude != null) {
    const fences = getGeofences().filter(f => f.active);
    if (fences.length > 0) {
      const inside = fences.some(f => haversineDistance(geo.latitude, geo.longitude, f.latitude, f.longitude) <= f.radius);
      if (!inside) {
        return { error: 'Você está fora da área permitida para registrar ponto', geo_blocked: true };
      }
    }
  }

  let result;
  switch (action) {
    case 'entry':
      if (rec) return { error: 'Já existe registro para hoje' };
      result = createRecord({ employee_id, date: today, entry: now });
      break;
    case 'break_start':
      if (!rec || !rec.entry || rec.break_start) return { error: 'Ação inválida' };
      result = updateRecord(rec.id, { break_start: now });
      break;
    case 'break_end':
      if (!rec || !rec.break_start || rec.break_end) return { error: 'Ação inválida' };
      result = updateRecord(rec.id, { break_end: now });
      break;
    case 'exit':
      if (!rec || !rec.entry || rec.exit_time) return { error: 'Ação inválida' };
      const updates = { exit_time: now };
      if (rec.break_start && !rec.break_end) updates.break_end = now;
      result = updateRecord(rec.id, updates);
      break;
    default:
      return { error: 'Ação desconhecida' };
  }

  if (result && !result.error) {
    createClockLog({
      employee_id, record_id: result.id, action, time: now, date: today,
      latitude: geo?.latitude, longitude: geo?.longitude, accuracy: geo?.accuracy,
      ip_address: geo?.ip_address, user_agent: geo?.user_agent
    });
  }
  return result;
}

function clockActionOffline(employee_id, action, date, time, geo) {
  let rec = getDb().prepare('SELECT * FROM records WHERE employee_id = ? AND date = ?').get(employee_id, date);

  let result;
  switch (action) {
    case 'entry':
      if (rec) return { error: 'Já existe registro para esta data' };
      result = createRecord({ employee_id, date, entry: time });
      break;
    case 'break_start':
      if (!rec || !rec.entry || rec.break_start) return { error: 'Ação inválida' };
      result = updateRecord(rec.id, { break_start: time });
      break;
    case 'break_end':
      if (!rec || !rec.break_start || rec.break_end) return { error: 'Ação inválida' };
      result = updateRecord(rec.id, { break_end: time });
      break;
    case 'exit':
      if (!rec || !rec.entry || rec.exit_time) return { error: 'Ação inválida' };
      const updates = { exit_time: time };
      if (rec.break_start && !rec.break_end) updates.break_end = time;
      result = updateRecord(rec.id, updates);
      break;
    default:
      return { error: 'Ação desconhecida' };
  }

  if (result && !result.error) {
    createClockLog({
      employee_id, record_id: result.id, action, time, date,
      latitude: geo?.latitude, longitude: geo?.longitude, accuracy: geo?.accuracy,
      ip_address: geo?.ip_address, user_agent: geo?.user_agent
    });
  }
  return result;
}

// ─── Correction Requests ───

function createCorrectionRequest({ employee_id, record_id, date, field, old_value, new_value, reason }) {
  const result = getDb().prepare(`
    INSERT INTO correction_requests (employee_id, record_id, date, field, old_value, new_value, reason)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(employee_id, record_id || null, date, field, old_value || null, new_value, reason);
  return getCorrectionRequest(result.lastInsertRowid);
}

function getCorrectionRequest(id) {
  return getDb().prepare(`
    SELECT cr.*, e.name as employee_name, rv.name as reviewer_name
    FROM correction_requests cr
    JOIN employees e ON cr.employee_id = e.id
    LEFT JOIN employees rv ON cr.reviewed_by = rv.id
    WHERE cr.id = ?
  `).get(id);
}

function getCorrectionRequests({ employee_id, status } = {}) {
  let sql = `SELECT cr.*, e.name as employee_name, rv.name as reviewer_name
    FROM correction_requests cr
    JOIN employees e ON cr.employee_id = e.id
    LEFT JOIN employees rv ON cr.reviewed_by = rv.id WHERE 1=1`;
  const params = [];
  if (employee_id) { sql += ' AND cr.employee_id = ?'; params.push(employee_id); }
  if (status) { sql += ' AND cr.status = ?'; params.push(status); }
  sql += ' ORDER BY cr.created_at DESC';
  return getDb().prepare(sql).all(...params);
}

function reviewCorrectionRequest(id, { status, admin_notes, reviewed_by }) {
  getDb().prepare(`
    UPDATE correction_requests SET status=?, admin_notes=?, reviewed_by=?, reviewed_at=datetime('now') WHERE id=?
  `).run(status, admin_notes || null, reviewed_by, id);

  if (status === 'approved') {
    const cr = getDb().prepare('SELECT * FROM correction_requests WHERE id = ?').get(id);
    if (cr && cr.record_id) {
      const updateObj = {};
      updateObj[cr.field] = cr.new_value;
      updateRecord(cr.record_id, updateObj);
    } else if (cr && !cr.record_id) {
      const existing = getDb().prepare('SELECT * FROM records WHERE employee_id = ? AND date = ?').get(cr.employee_id, cr.date);
      if (existing) {
        const updateObj = {};
        updateObj[cr.field] = cr.new_value;
        updateRecord(existing.id, updateObj);
      } else {
        const newRec = {};
        newRec[cr.field] = cr.new_value;
        createRecord({ employee_id: cr.employee_id, date: cr.date, ...newRec });
      }
    }
  }
  return getCorrectionRequest(id);
}

function getPendingCorrectionsCount() {
  return getDb().prepare("SELECT COUNT(*) as c FROM correction_requests WHERE status = 'pending'").get().c;
}

// ─── Medical Certificates ───

function createMedicalCertificate({ employee_id, date_from, date_to, days, doctor_name, crm, description, file_path, file_name }) {
  const result = getDb().prepare(`
    INSERT INTO medical_certificates (employee_id, date_from, date_to, days, doctor_name, crm, description, file_path, file_name)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(employee_id, date_from, date_to, days, doctor_name || null, crm || null, description || null, file_path || null, file_name || null);
  return getMedicalCertificate(result.lastInsertRowid);
}

function getMedicalCertificate(id) {
  return getDb().prepare(`
    SELECT mc.*, e.name as employee_name, rv.name as reviewer_name
    FROM medical_certificates mc
    JOIN employees e ON mc.employee_id = e.id
    LEFT JOIN employees rv ON mc.reviewed_by = rv.id
    WHERE mc.id = ?
  `).get(id);
}

function getMedicalCertificates({ employee_id, status } = {}) {
  let sql = `SELECT mc.*, e.name as employee_name, rv.name as reviewer_name
    FROM medical_certificates mc
    JOIN employees e ON mc.employee_id = e.id
    LEFT JOIN employees rv ON mc.reviewed_by = rv.id WHERE 1=1`;
  const params = [];
  if (employee_id) { sql += ' AND mc.employee_id = ?'; params.push(employee_id); }
  if (status) { sql += ' AND mc.status = ?'; params.push(status); }
  sql += ' ORDER BY mc.created_at DESC';
  return getDb().prepare(sql).all(...params);
}

function reviewMedicalCertificate(id, { status, admin_notes, reviewed_by }) {
  getDb().prepare(`
    UPDATE medical_certificates SET status=?, admin_notes=?, reviewed_by=?, reviewed_at=datetime('now') WHERE id=?
  `).run(status, admin_notes || null, reviewed_by, id);
  return getMedicalCertificate(id);
}

function getPendingCertificatesCount() {
  return getDb().prepare("SELECT COUNT(*) as c FROM medical_certificates WHERE status = 'pending'").get().c;
}

// ─── Timesheet Signatures ───

function signTimesheet({ employee_id, month, year, ip_address }) {
  try {
    getDb().prepare(`
      INSERT INTO timesheet_signatures (employee_id, month, year, ip_address) VALUES (?, ?, ?, ?)
    `).run(employee_id, month, year, ip_address || null);
    return { signed: true };
  } catch (err) {
    if (err.message.includes('UNIQUE')) return { error: 'Folha já assinada' };
    throw err;
  }
}

function getTimesheetSignature(employee_id, month, year) {
  return getDb().prepare(`
    SELECT * FROM timesheet_signatures WHERE employee_id = ? AND month = ? AND year = ?
  `).get(employee_id, month, year);
}

function getTimesheetSignatures({ month, year } = {}) {
  let sql = `SELECT ts.*, e.name as employee_name FROM timesheet_signatures ts
    JOIN employees e ON ts.employee_id = e.id WHERE 1=1`;
  const params = [];
  if (month != null) { sql += ' AND ts.month = ?'; params.push(month); }
  if (year != null) { sql += ' AND ts.year = ?'; params.push(year); }
  sql += ' ORDER BY e.name';
  return getDb().prepare(sql).all(...params);
}

// ─── On-Call (Sobreaviso) ───

function createOnCallEntry({ employee_id, date, start_time, end_time, called_in, called_start, called_end, notes }) {
  const result = getDb().prepare(`
    INSERT INTO on_call_entries (employee_id, date, start_time, end_time, called_in, called_start, called_end, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(employee_id, date, start_time, end_time, called_in ? 1 : 0, called_start || null, called_end || null, notes || null);
  return getOnCallEntry(result.lastInsertRowid);
}

function getOnCallEntry(id) {
  return getDb().prepare(`
    SELECT oc.*, e.name as employee_name
    FROM on_call_entries oc
    JOIN employees e ON oc.employee_id = e.id
    WHERE oc.id = ?
  `).get(id);
}

function getOnCallEntries({ employee_id, date_from, date_to } = {}) {
  let sql = `SELECT oc.*, e.name as employee_name
    FROM on_call_entries oc
    JOIN employees e ON oc.employee_id = e.id WHERE 1=1`;
  const params = [];
  if (employee_id) { sql += ' AND oc.employee_id = ?'; params.push(employee_id); }
  if (date_from) { sql += ' AND oc.date >= ?'; params.push(date_from); }
  if (date_to) { sql += ' AND oc.date <= ?'; params.push(date_to); }
  sql += ' ORDER BY oc.date DESC, oc.start_time';
  return getDb().prepare(sql).all(...params);
}

function updateOnCallEntry(id, data) {
  const entry = getDb().prepare('SELECT * FROM on_call_entries WHERE id = ?').get(id);
  if (!entry) return null;
  getDb().prepare(`UPDATE on_call_entries SET employee_id=?, date=?, start_time=?, end_time=?, called_in=?, called_start=?, called_end=?, notes=? WHERE id=?`)
    .run(data.employee_id ?? entry.employee_id, data.date ?? entry.date, data.start_time ?? entry.start_time, data.end_time ?? entry.end_time, data.called_in != null ? (data.called_in ? 1 : 0) : entry.called_in, data.called_start !== undefined ? data.called_start : entry.called_start, data.called_end !== undefined ? data.called_end : entry.called_end, data.notes !== undefined ? data.notes : entry.notes, id);
  return getOnCallEntry(id);
}

function deleteOnCallEntry(id) {
  getDb().prepare('DELETE FROM on_call_entries WHERE id = ?').run(id);
}

// ─── Monthly Closings ───

function getMonthlyClosing(employee_id, month, year) {
  return getDb().prepare(`
    SELECT mc.*, e.name as employee_name, cb.name as closed_by_name
    FROM monthly_closings mc
    JOIN employees e ON mc.employee_id = e.id
    LEFT JOIN employees cb ON mc.closed_by = cb.id
    WHERE mc.employee_id = ? AND mc.month = ? AND mc.year = ?
  `).get(employee_id, month, year);
}

function getMonthlyClosings({ month, year, status } = {}) {
  let sql = `SELECT mc.*, e.name as employee_name, cb.name as closed_by_name
    FROM monthly_closings mc
    JOIN employees e ON mc.employee_id = e.id
    LEFT JOIN employees cb ON mc.closed_by = cb.id WHERE 1=1`;
  const params = [];
  if (month != null) { sql += ' AND mc.month = ?'; params.push(month); }
  if (year != null) { sql += ' AND mc.year = ?'; params.push(year); }
  if (status) { sql += ' AND mc.status = ?'; params.push(status); }
  sql += ' ORDER BY e.name';
  return getDb().prepare(sql).all(...params);
}

function upsertMonthlyClosing({ employee_id, month, year, total_worked, total_expected, overtime, hour_bank_balance, absences, late_days, late_minutes, on_call_hours, justified_absences, status, closed_by, notes }) {
  const existing = getDb().prepare('SELECT id FROM monthly_closings WHERE employee_id=? AND month=? AND year=?').get(employee_id, month, year);
  if (existing) {
    getDb().prepare(`UPDATE monthly_closings SET total_worked=?, total_expected=?, overtime=?, hour_bank_balance=?, absences=?, late_days=?, late_minutes=?, on_call_hours=?, justified_absences=?, status=?, closed_by=?, closed_at=?, notes=? WHERE id=?`)
      .run(total_worked, total_expected, overtime, hour_bank_balance, absences, late_days, late_minutes, on_call_hours || 0, justified_absences || 0, status, closed_by || null, status === 'closed' ? new Date().toISOString() : null, notes || null, existing.id);
  } else {
    getDb().prepare(`INSERT INTO monthly_closings (employee_id, month, year, total_worked, total_expected, overtime, hour_bank_balance, absences, late_days, late_minutes, on_call_hours, justified_absences, status, closed_by, closed_at, notes) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(employee_id, month, year, total_worked, total_expected, overtime, hour_bank_balance, absences, late_days, late_minutes, on_call_hours || 0, justified_absences || 0, status, closed_by || null, status === 'closed' ? new Date().toISOString() : null, notes || null);
  }
  return getMonthlyClosing(employee_id, month, year);
}

function getPreviousHourBankBalance(employee_id, month, year) {
  let m = month - 1, y = year;
  if (m < 1) { m = 12; y--; }
  const prev = getDb().prepare('SELECT hour_bank_balance FROM monthly_closings WHERE employee_id=? AND month=? AND year=? AND status=?').get(employee_id, m, y, 'closed');
  return prev ? prev.hour_bank_balance : 0;
}

// ─── Calculation helpers ───

function calcMinutesFromTimes(entry, break_start, break_end, exit_time) {
  if (!entry || !exit_time) return null;
  const toMin = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  let total = toMin(exit_time) - toMin(entry);
  if (break_start && break_end) total -= (toMin(break_end) - toMin(break_start));
  return Math.max(0, total);
}

function calculateMonthSummary(employee_id, month, year) {
  const emp = getEmployee(employee_id);
  if (!emp) return null;
  const startDate = `${year}-${String(month).padStart(2, '0')}-01`;
  const lastDay = new Date(year, month, 0).getDate();
  const endDate = `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
  const dailyExpected = (emp.weekly_hours / 6) * 60;
  const entryTime = emp.expected_entry_time || '08:00';
  const toMin = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  const expectedEntryMin = toMin(entryTime);

  const records = getDb().prepare('SELECT * FROM records WHERE employee_id = ? AND date >= ? AND date <= ? ORDER BY date').all(employee_id, startDate, endDate);

  const approvedCerts = getDb().prepare(`SELECT * FROM medical_certificates WHERE employee_id = ? AND status = 'approved' AND ((date_from >= ? AND date_from <= ?) OR (date_to >= ? AND date_to <= ?) OR (date_from <= ? AND date_to >= ?))`)
    .all(employee_id, startDate, endDate, startDate, endDate, startDate, endDate);

  const justifiedDates = new Set();
  for (const cert of approvedCerts) {
    let d = new Date(cert.date_from + 'T00:00:00');
    const end = new Date(cert.date_to + 'T00:00:00');
    while (d <= end) {
      const ds = d.toISOString().slice(0, 10);
      if (ds >= startDate && ds <= endDate) justifiedDates.add(ds);
      d.setDate(d.getDate() + 1);
    }
  }

  const onCallEntries = getDb().prepare('SELECT * FROM on_call_entries WHERE employee_id = ? AND date >= ? AND date <= ?').all(employee_id, startDate, endDate);
  let onCallMinutes = 0;
  for (const oc of onCallEntries) {
    onCallMinutes += toMin(oc.end_time) - toMin(oc.start_time);
  }

  let totalWorked = 0, overtime = 0, lateDays = 0, lateMinutes = 0, daysWorked = 0;
  const businessDates = new Set();
  const recordDates = new Set();
  const dailyDetails = [];

  for (let day = 1; day <= lastDay; day++) {
    const d = new Date(year, month - 1, day);
    const dow = d.getDay();
    if (dow >= 1 && dow <= 6) {
      businessDates.add(`${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`);
    }
  }

  for (const rec of records) {
    recordDates.add(rec.date);
    const mins = calcMinutesFromTimes(rec.entry, rec.break_start, rec.break_end, rec.exit_time);
    const isBusinessDay = businessDates.has(rec.date);
    const dayExpected = isBusinessDay ? dailyExpected : 0;
    let dayBalance = 0, dayOvertime = 0, isLate = false, lateAmount = 0;

    if (mins != null) {
      totalWorked += mins;
      daysWorked++;
      dayBalance = mins - dayExpected;
      if (dayBalance > 0) dayOvertime = dayBalance;
      overtime += dayOvertime;
    }

    if (rec.entry && isBusinessDay) {
      const entryMin = toMin(rec.entry);
      if (entryMin > expectedEntryMin + 10) {
        isLate = true;
        lateAmount = entryMin - expectedEntryMin;
        lateDays++;
        lateMinutes += lateAmount;
      }
    }

    dailyDetails.push({
      date: rec.date,
      entry: rec.entry, break_start: rec.break_start, break_end: rec.break_end, exit_time: rec.exit_time,
      total_minutes: mins, expected: dayExpected, balance: mins != null ? dayBalance : null,
      overtime: dayOvertime, is_late: isLate, late_minutes: lateAmount
    });
  }

  const totalExpected = businessDates.size * dailyExpected;
  let absences = 0;
  for (const bd of businessDates) {
    if (!recordDates.has(bd) && !justifiedDates.has(bd)) {
      const d = new Date(bd + 'T00:00:00');
      if (d <= new Date()) absences++;
    }
  }
  const justifiedAbsences = [...justifiedDates].filter(d => !recordDates.has(d) && businessDates.has(d)).length;

  const prevBalance = getPreviousHourBankBalance(employee_id, month, year);
  const monthBalance = totalWorked - totalExpected + (justifiedAbsences * dailyExpected);
  const hourBankBalance = prevBalance + monthBalance;

  return {
    employee: emp,
    month, year,
    total_worked: totalWorked,
    total_expected: totalExpected,
    overtime,
    balance: monthBalance,
    hour_bank_balance: hourBankBalance,
    prev_balance: prevBalance,
    days_worked: daysWorked,
    business_days: businessDates.size,
    absences,
    justified_absences: justifiedAbsences,
    late_days: lateDays,
    late_minutes: lateMinutes,
    on_call_hours: Math.round(onCallMinutes / 60 * 100) / 100,
    on_call_entries: onCallEntries.length,
    daily_details: dailyDetails
  };
}

// ─── Clock Logs (Geolocation) ───

function createClockLog({ employee_id, record_id, action, time, date, latitude, longitude, accuracy, ip_address, user_agent }) {
  getDb().prepare(`
    INSERT INTO clock_logs (employee_id, record_id, action, time, date, latitude, longitude, accuracy, ip_address, user_agent)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(employee_id, record_id || null, action, time, date, latitude || null, longitude || null, accuracy || null, ip_address || null, user_agent || null);
}

function getClockLogs({ employee_id, date_from, date_to } = {}) {
  let sql = `SELECT cl.*, e.name as employee_name FROM clock_logs cl JOIN employees e ON cl.employee_id = e.id WHERE 1=1`;
  const params = [];
  if (employee_id) { sql += ' AND cl.employee_id = ?'; params.push(employee_id); }
  if (date_from) { sql += ' AND cl.date >= ?'; params.push(date_from); }
  if (date_to) { sql += ' AND cl.date <= ?'; params.push(date_to); }
  sql += ' ORDER BY cl.date DESC, cl.time DESC';
  return getDb().prepare(sql).all(...params);
}

// ─── Geofences ───

function getGeofences() {
  return getDb().prepare('SELECT * FROM geofences ORDER BY name').all();
}

function createGeofence({ name, latitude, longitude, radius }) {
  const result = getDb().prepare('INSERT INTO geofences (name, latitude, longitude, radius) VALUES (?, ?, ?, ?)').run(name, latitude, longitude, radius || 200);
  return getDb().prepare('SELECT * FROM geofences WHERE id = ?').get(result.lastInsertRowid);
}

function updateGeofence(id, { name, latitude, longitude, radius, active }) {
  const fence = getDb().prepare('SELECT * FROM geofences WHERE id = ?').get(id);
  if (!fence) return null;
  getDb().prepare('UPDATE geofences SET name=?, latitude=?, longitude=?, radius=?, active=? WHERE id=?')
    .run(name ?? fence.name, latitude ?? fence.latitude, longitude ?? fence.longitude, radius ?? fence.radius, active != null ? (active ? 1 : 0) : fence.active, id);
  return getDb().prepare('SELECT * FROM geofences WHERE id = ?').get(id);
}

function deleteGeofence(id) {
  getDb().prepare('DELETE FROM geofences WHERE id = ?').run(id);
}

function haversineDistance(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = d => d * Math.PI / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// ─── Push Subscriptions ───

function savePushSubscription(employee_id, subscription) {
  const { endpoint, keys } = subscription;
  try {
    getDb().prepare(`INSERT OR REPLACE INTO push_subscriptions (employee_id, endpoint, keys_p256dh, keys_auth) VALUES (?, ?, ?, ?)`)
      .run(employee_id, endpoint, keys.p256dh, keys.auth);
  } catch (err) {
    if (!err.message.includes('UNIQUE')) throw err;
  }
}

function removePushSubscription(endpoint) {
  getDb().prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(endpoint);
}

function getPushSubscriptions(employee_id) {
  if (employee_id) {
    return getDb().prepare('SELECT * FROM push_subscriptions WHERE employee_id = ?').all(employee_id);
  }
  return getDb().prepare('SELECT * FROM push_subscriptions').all();
}

function getAdminPushSubscriptions() {
  return getDb().prepare(`SELECT ps.* FROM push_subscriptions ps JOIN employees e ON ps.employee_id = e.id WHERE e.role = 'admin'`).all();
}

module.exports = {
  getDb, ensureUploadsDir, UPLOADS_DIR,
  getEmployees, getEmployee, getActiveEmployees, authenticate,
  createEmployee, updateEmployee, deleteEmployee,
  getRecords, getRecord, getTodayRecord, createRecord, updateRecord, deleteRecord,
  hasOddPunch, clockAction, clockActionOffline,
  createCorrectionRequest, getCorrectionRequest, getCorrectionRequests,
  reviewCorrectionRequest, getPendingCorrectionsCount,
  createMedicalCertificate, getMedicalCertificate, getMedicalCertificates,
  reviewMedicalCertificate, getPendingCertificatesCount,
  signTimesheet, getTimesheetSignature, getTimesheetSignatures,
  createOnCallEntry, getOnCallEntry, getOnCallEntries, updateOnCallEntry, deleteOnCallEntry,
  getMonthlyClosing, getMonthlyClosings, upsertMonthlyClosing, getPreviousHourBankBalance,
  calcMinutesFromTimes, calculateMonthSummary,
  createClockLog, getClockLogs,
  getGeofences, createGeofence, updateGeofence, deleteGeofence, haversineDistance,
  savePushSubscription, removePushSubscription, getPushSubscriptions, getAdminPushSubscriptions
};
