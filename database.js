const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const path = require('path');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'ponto.db');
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
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_records_employee_date ON records(employee_id, date);
    CREATE INDEX IF NOT EXISTS idx_records_date ON records(date);
  `);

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
    getDb().prepare(`
      UPDATE employees SET name=?, email=?, pin_hash=?, role=?, weekly_hours=?, active=? WHERE id=?
    `).run(name || emp.name, email || emp.email, hash, role ?? emp.role, weekly_hours ?? emp.weekly_hours, active ?? emp.active, id);
  } else {
    getDb().prepare(`
      UPDATE employees SET name=?, email=?, role=?, weekly_hours=?, active=? WHERE id=?
    `).run(name || emp.name, email || emp.email, role ?? emp.role, weekly_hours ?? emp.weekly_hours, active ?? emp.active, id);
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
    entry ?? rec.entry,
    break_start ?? rec.break_start,
    break_end ?? rec.break_end,
    exit_time ?? rec.exit_time,
    notes ?? rec.notes,
    date ?? rec.date,
    id
  );
  return getRecord(id);
}

function deleteRecord(id) {
  getDb().prepare('DELETE FROM records WHERE id = ?').run(id);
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

module.exports = {
  getDb, getEmployees, getEmployee, getActiveEmployees, authenticate,
  createEmployee, updateEmployee, deleteEmployee,
  getRecords, getRecord, getTodayRecord, createRecord, updateRecord, deleteRecord,
  clockAction
};
