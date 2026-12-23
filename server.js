const express = require('express');
const session = require('express-session');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const db = require('./database');

const app = express();
const PORT = process.env.PORT || 3000;

// File upload config
db.ensureUploadsDir();
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, db.UPLOADS_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = /\.(jpg|jpeg|png|gif|pdf|doc|docx)$/i;
    if (allowed.test(path.extname(file.originalname))) cb(null, true);
    else cb(new Error('Tipo de arquivo não permitido'));
  }
});

app.set('trust proxy', 1);
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(session({
  secret: process.env.SESSION_SECRET || 'ponto-eletronico-secret-change-me',
  resave: false,
  saveUninitialized: false,
  cookie: {
    maxAge: 24 * 60 * 60 * 1000,
    secure: process.env.NODE_ENV === 'production' ? 'auto' : false
  }
}));

app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(db.UPLOADS_DIR));

// ─── Auth middleware ───

function requireAuth(req, res, next) {
  if (!req.session.user) return res.status(401).json({ error: 'Não autenticado' });
  next();
}

function requireAdmin(req, res, next) {
  if (!req.session.user) return res.status(401).json({ error: 'Não autenticado' });
  if (req.session.user.role !== 'admin') return res.status(403).json({ error: 'Acesso negado' });
  next();
}

// ─── Auth routes ───

app.post('/api/login', (req, res) => {
  const { email, pin } = req.body;
  if (!email || !pin) return res.status(400).json({ error: 'Usuário e PIN obrigatórios' });
  const user = db.authenticate(email, pin);
  if (!user) return res.status(401).json({ error: 'Usuário ou PIN incorretos' });
  req.session.user = user;
  res.json({ user });
});

app.post('/api/logout', (req, res) => {
  req.session.destroy();
  res.json({ ok: true });
});

app.get('/api/me', requireAuth, (req, res) => {
  const user = db.getEmployee(req.session.user.id);
  if (!user) return res.status(401).json({ error: 'Usuário não encontrado' });
  req.session.user = user;
  const pending_corrections = req.session.user.role === 'admin' ? db.getPendingCorrectionsCount() : 0;
  const pending_certificates = req.session.user.role === 'admin' ? db.getPendingCertificatesCount() : 0;
  res.json({ user, pending_corrections, pending_certificates });
});

// ─── Clock routes ───

app.get('/api/clock/status', requireAuth, (req, res) => {
  const record = db.getTodayRecord(req.session.user.id);
  const odd_punch = db.hasOddPunch(req.session.user.id);
  res.json({ record, odd_punch });
});

app.post('/api/clock/:action', requireAuth, (req, res) => {
  const result = db.clockAction(req.session.user.id, req.params.action);
  if (result.error) return res.status(400).json(result);
  res.json({ record: result });
});

// ─── Employee record routes ───

app.get('/api/my-records', requireAuth, (req, res) => {
  const { date_from, date_to } = req.query;
  const records = db.getRecords({ employee_id: req.session.user.id, date_from, date_to });
  res.json({ records });
});

// ─── Correction Requests ───

app.get('/api/corrections', requireAuth, (req, res) => {
  const isAdmin = req.session.user.role === 'admin';
  const corrections = db.getCorrectionRequests(isAdmin ? { status: req.query.status } : { employee_id: req.session.user.id });
  res.json({ corrections });
});

app.post('/api/corrections', requireAuth, (req, res) => {
  const { record_id, date, field, old_value, new_value, reason } = req.body;
  if (!date || !field || !new_value || !reason) {
    return res.status(400).json({ error: 'Preencha todos os campos obrigatórios' });
  }
  const valid_fields = ['entry', 'break_start', 'break_end', 'exit_time'];
  if (!valid_fields.includes(field)) {
    return res.status(400).json({ error: 'Campo inválido' });
  }
  const correction = db.createCorrectionRequest({
    employee_id: req.session.user.id, record_id, date, field, old_value, new_value, reason
  });
  res.status(201).json({ correction });
});

app.put('/api/corrections/:id', requireAdmin, (req, res) => {
  const { status, admin_notes } = req.body;
  if (!['approved', 'rejected'].includes(status)) {
    return res.status(400).json({ error: 'Status inválido' });
  }
  const correction = db.reviewCorrectionRequest(+req.params.id, {
    status, admin_notes, reviewed_by: req.session.user.id
  });
  if (!correction) return res.status(404).json({ error: 'Solicitação não encontrada' });
  res.json({ correction });
});

// ─── Medical Certificates ───

app.get('/api/certificates', requireAuth, (req, res) => {
  const isAdmin = req.session.user.role === 'admin';
  const certificates = db.getMedicalCertificates(isAdmin ? { status: req.query.status } : { employee_id: req.session.user.id });
  res.json({ certificates });
});

app.post('/api/certificates', requireAuth, upload.single('file'), (req, res) => {
  const { date_from, date_to, days, doctor_name, crm, description } = req.body;
  if (!date_from || !date_to || !days) {
    return res.status(400).json({ error: 'Datas e dias são obrigatórios' });
  }
  const cert = db.createMedicalCertificate({
    employee_id: req.session.user.id,
    date_from, date_to, days: +days,
    doctor_name, crm, description,
    file_path: req.file ? req.file.filename : null,
    file_name: req.file ? req.file.originalname : null
  });
  res.status(201).json({ certificate: cert });
});

app.put('/api/certificates/:id', requireAdmin, (req, res) => {
  const { status, admin_notes } = req.body;
  if (!['approved', 'rejected'].includes(status)) {
    return res.status(400).json({ error: 'Status inválido' });
  }
  const cert = db.reviewMedicalCertificate(+req.params.id, {
    status, admin_notes, reviewed_by: req.session.user.id
  });
  if (!cert) return res.status(404).json({ error: 'Atestado não encontrado' });
  res.json({ certificate: cert });
});

// ─── Timesheet Signatures ───

app.get('/api/timesheet/signature', requireAuth, (req, res) => {
  const { month, year } = req.query;
  const sig = db.getTimesheetSignature(req.session.user.id, +month, +year);
  res.json({ signature: sig || null });
});

app.post('/api/timesheet/sign', requireAuth, (req, res) => {
  const { month, year } = req.body;
  if (month == null || year == null) return res.status(400).json({ error: 'Mês e ano são obrigatórios' });
  const result = db.signTimesheet({
    employee_id: req.session.user.id,
    month: +month, year: +year,
    ip_address: req.ip
  });
  if (result.error) return res.status(400).json(result);
  res.json({ signed: true });
});

app.get('/api/timesheet/signatures', requireAdmin, (req, res) => {
  const { month, year } = req.query;
  const signatures = db.getTimesheetSignatures({ month: month != null ? +month : undefined, year: year != null ? +year : undefined });
  res.json({ signatures });
});

// ─── Admin: employees ───

app.get('/api/employees', requireAdmin, (req, res) => {
  const employees = db.getEmployees();
  const enriched = employees.map(e => {
    const rec = db.getTodayRecord(e.id);
    let today_status = 'none';
    if (rec && rec.exit_time) today_status = 'done';
    else if (rec && rec.break_start && !rec.break_end) today_status = 'break';
    else if (rec && rec.entry) today_status = 'working';
    return { ...e, today_status };
  });
  res.json({ employees: enriched });
});

app.post('/api/employees', requireAdmin, (req, res) => {
  try {
    const emp = db.createEmployee(req.body);
    res.status(201).json({ employee: emp });
  } catch (err) {
    if (err.message.includes('UNIQUE')) return res.status(400).json({ error: 'Usuário já cadastrado' });
    res.status(500).json({ error: 'Erro ao cadastrar' });
  }
});

app.put('/api/employees/:id', requireAdmin, (req, res) => {
  const emp = db.updateEmployee(+req.params.id, req.body);
  if (!emp) return res.status(404).json({ error: 'Funcionário não encontrado' });
  if (+req.params.id === req.session.user.id) req.session.user = emp;
  res.json({ employee: emp });
});

app.delete('/api/employees/:id', requireAdmin, (req, res) => {
  if (+req.params.id === req.session.user.id) return res.status(400).json({ error: 'Não é possível excluir a si mesmo' });
  db.deleteEmployee(+req.params.id);
  res.json({ ok: true });
});

// ─── Admin: records ───

app.get('/api/records', requireAdmin, (req, res) => {
  const { employee_id, date_from, date_to } = req.query;
  const records = db.getRecords({ employee_id: employee_id ? +employee_id : undefined, date_from, date_to });
  res.json({ records });
});

app.post('/api/records', requireAdmin, (req, res) => {
  const record = db.createRecord(req.body);
  res.status(201).json({ record });
});

app.put('/api/records/:id', requireAdmin, (req, res) => {
  const record = db.updateRecord(+req.params.id, req.body);
  if (!record) return res.status(404).json({ error: 'Registro não encontrado' });
  res.json({ record });
});

app.delete('/api/records/:id', requireAdmin, (req, res) => {
  db.deleteRecord(+req.params.id);
  res.json({ ok: true });
});

// ─── Admin: reports ───

app.get('/api/reports', requireAdmin, (req, res) => {
  const { employee_id, date_from, date_to } = req.query;
  if (!employee_id) return res.status(400).json({ error: 'Selecione um funcionário' });
  const employee = db.getEmployee(+employee_id);
  if (!employee) return res.status(404).json({ error: 'Funcionário não encontrado' });
  const records = db.getRecords({ employee_id: +employee_id, date_from, date_to });
  records.sort((a, b) => a.date < b.date ? -1 : 1);
  const daily_expected = (employee.weekly_hours || 44) / 5 * 60;
  let total_minutes = 0, total_expected = 0, days_worked = 0, days_late = 0;
  const details = records.map(r => {
    const mins = calcMinutes(r.entry, r.break_start, r.break_end, r.exit_time);
    if (mins != null) {
      total_minutes += mins;
      total_expected += daily_expected;
      days_worked++;
      if (r.entry > '09:00') days_late++;
    }
    return { ...r, total_minutes: mins, balance: mins != null ? mins - daily_expected : null };
  });
  res.json({
    employee,
    summary: { days_worked, total_minutes, total_expected, balance: total_minutes - total_expected, overtime: Math.max(0, total_minutes - total_expected), days_late },
    records: details
  });
});

function calcMinutes(entry, breakStart, breakEnd, exit) {
  if (!entry || !exit) return null;
  const toMin = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  let total = toMin(exit) - toMin(entry);
  if (breakStart && breakEnd) total -= (toMin(breakEnd) - toMin(breakStart));
  return total;
}

// ─── SPA fallback ───
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Ponto Eletrônico rodando em http://localhost:${PORT}`);
});
