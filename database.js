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

    CREATE INDEX IF NOT EXISTS idx_records_employee_date ON records(employee_id, date);
    CREATE INDEX IF NOT EXISTS idx_records_date ON records(date);
    CREATE INDEX IF NOT EXISTS idx_corrections_employee ON correction_requests(employee_id);
    CREATE INDEX IF NOT EXISTS idx_corrections_status ON correction_requests(status);
    CREATE INDEX IF NOT EXISTS idx_certificates_employee ON medical_certificates(employee_id);
    CREATE INDEX IF NOT EXISTS idx_certificates_status ON medical_certificates(status);
  `);

  // Add signed columns to existing records table if missing
  try { db.prepare("SELECT signed FROM records LIMIT 1").get(); }
  catch { db.exec("ALTER TABLE records ADD COLUMN signed INTEGER NOT NULL DEFAULT 0; ALTER TABLE records ADD COLUMN signed_at TEXT;"); }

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
  return getDb().prepare('SELECT id, name, email, role, weekly_hours, active, created_at FROM employees ORDER BY name').all();
}

function getEmployee(id) {
  return getDb().prepare('SELECT id, name, email, role, weekly_hours, active, created_at FROM employees WHERE id = ?').get(id);
}

function getActiveEmployees() {
  return getDb().prepare('SELECT id, name, email, role, weekly_hours, active, created_at FROM employees WHERE active = 1 ORDER BY name').all();
}

function authenticate(email, pin) {
  const emp = getDb().prepare('SELECT * FROM employees WHERE email = ? AND active = 1').get(email);
  if (!emp) return null;
  if (!bcrypt.compareSync(pin, emp.pin_hash)) return null;
  const { pin_hash, ...safe } = emp;
  return safe;
}

function createEmployee({ name, email, pin, role, weekly_hours }) {
  const hash = bcrypt.hashSync(pin, 10);
  const result = getDb().prepare(`
    INSERT INTO employees (name, email, pin_hash, role, weekly_hours) VALUES (?, ?, ?, ?, ?)
  `).run(name, email, hash, role || 'employee', weekly_hours || 44);
  return getEmployee(result.lastInsertRowid);
}

function updateEmployee(id, { name, email, pin, role, weekly_hours, active }) {
  const emp = getDb().prepare('SELECT * FROM employees WHERE id = ?').get(id);
  if (!emp) return null;
  if (pin) {
    const hash = bcrypt.hashSync(pin, 10);
    getDb().prepare(`UPDATE employees SET name=?, email=?, pin_hash=?, role=?, weekly_hours=?, active=? WHERE id=?`)
      .run(name || emp.name, email || emp.email, hash, role ?? emp.role, weekly_hours ?? emp.weekly_hours, active ?? emp.active, id);
  } else {
    getDb().prepare(`UPDATE employees SET name=?, email=?, role=?, weekly_hours=?, active=? WHERE id=?`)
      .run(name || emp.name, email || emp.email, role ?? emp.role, weekly_hours ?? emp.weekly_hours, active ?? emp.active, id);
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

function clockAction(employee_id, action) {
  const today = new Date().toISOString().slice(0, 10);
  const now = new Date().toTimeString().slice(0, 5);
  let rec = getTodayRecord(employee_id);

  switch (action) {
    case 'entry':
      if (rec) return { error: 'Já existe registro para hoje' };
      return createRecord({ employee_id, date: today, entry: now });
    case 'break_start':
      if (!rec || !rec.entry || rec.break_start) return { error: 'Ação inválida' };
      return updateRecord(rec.id, { break_start: now });
    case 'break_end':
      if (!rec || !rec.break_start || rec.break_end) return { error: 'Ação inválida' };
      return updateRecord(rec.id, { break_end: now });
    case 'exit':
      if (!rec || !rec.entry || rec.exit_time) return { error: 'Ação inválida' };
      const updates = { exit_time: now };
      if (rec.break_start && !rec.break_end) updates.break_end = now;
      return updateRecord(rec.id, updates);
    default:
      return { error: 'Ação desconhecida' };
  }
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

module.exports = {
  getDb, ensureUploadsDir, UPLOADS_DIR,
  getEmployees, getEmployee, getActiveEmployees, authenticate,
  createEmployee, updateEmployee, deleteEmployee,
  getRecords, getRecord, getTodayRecord, createRecord, updateRecord, deleteRecord,
  hasOddPunch, clockAction,
  createCorrectionRequest, getCorrectionRequest, getCorrectionRequests,
  reviewCorrectionRequest, getPendingCorrectionsCount,
  createMedicalCertificate, getMedicalCertificate, getMedicalCertificates,
  reviewMedicalCertificate, getPendingCertificatesCount,
  signTimesheet, getTimesheetSignature, getTimesheetSignatures
};
