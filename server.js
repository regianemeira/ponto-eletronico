const express = require('express');
const session = require('express-session');
const multer = require('multer');
const webpush = require('web-push');
const path = require('path');
const fs = require('fs');
const db = require('./database');

// VAPID keys for push notifications
const VAPID_PUBLIC = process.env.VAPID_PUBLIC_KEY || 'BNOFQUBl2e3pjiGcTZfkGfZVxmKo8BzNYND1EpGkgJeLHk3QDsuOZZ2z7S2cA2etIsoODo3-5m4mJg90DLgbgGA';
const VAPID_PRIVATE = process.env.VAPID_PRIVATE_KEY || 'oe-0fqaQeLUUBVxXSgAltBXbJpXpoHBF4C90xQcR7Ks';
webpush.setVapidDetails('mailto:ponto@appdigital.tech', VAPID_PUBLIC, VAPID_PRIVATE);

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
  const { latitude, longitude, accuracy } = req.body || {};
  const geo = {
    latitude, longitude, accuracy,
    ip_address: req.ip,
    user_agent: req.get('User-Agent')
  };
  const result = db.clockAction(req.session.user.id, req.params.action, geo);
  if (result.error) return res.status(400).json(result);
  res.json({ record: result });
});

// ─── Offline sync ───

app.post('/api/clock/sync', requireAuth, (req, res) => {
  const { punches } = req.body;
  if (!punches || !Array.isArray(punches)) return res.status(400).json({ error: 'Dados inválidos' });
  const results = [];
  for (const punch of punches) {
    try {
      const geo = {
        latitude: punch.body?.latitude,
        longitude: punch.body?.longitude,
        accuracy: punch.body?.accuracy,
        ip_address: req.ip,
        user_agent: req.get('User-Agent')
      };
      const result = db.clockActionOffline(req.session.user.id, punch.action, punch.date, punch.time, geo);
      results.push({ action: punch.action, date: punch.date, time: punch.time, ok: !result.error, error: result.error || null });
    } catch (err) {
      results.push({ action: punch.action, date: punch.date, time: punch.time, ok: false, error: err.message });
    }
  }
  res.json({ results });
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
  sendNotificationToAdmins({ title: 'Nova correção de batida', body: `${req.session.user.name} solicitou correção`, tag: 'corr-' + correction.id });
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
  const sl = status === 'approved' ? 'aprovada' : 'rejeitada';
  sendNotificationToEmployee(correction.employee_id, { title: `Correção ${sl}`, body: `Sua correção de ${correction.date} foi ${sl}`, tag: 'corr-rev-' + correction.id });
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
  sendNotificationToAdmins({ title: 'Novo atestado médico', body: `${req.session.user.name} enviou um atestado`, tag: 'cert-' + cert.id });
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
  const sl = status === 'approved' ? 'aprovado' : 'rejeitado';
  sendNotificationToEmployee(cert.employee_id, { title: `Atestado ${sl}`, body: `Seu atestado médico foi ${sl}`, tag: 'cert-rev-' + cert.id });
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

// ─── Admin: reports (enhanced) ───

app.get('/api/reports', requireAdmin, (req, res) => {
  const { employee_id, month, year } = req.query;
  if (!employee_id) return res.status(400).json({ error: 'Selecione um funcionário' });
  const m = month ? +month : new Date().getMonth() + 1;
  const y = year ? +year : new Date().getFullYear();
  const summary = db.calculateMonthSummary(+employee_id, m, y);
  if (!summary) return res.status(404).json({ error: 'Funcionário não encontrado' });
  const closing = db.getMonthlyClosing(+employee_id, m, y);
  res.json({
    employee: summary.employee,
    summary: {
      days_worked: summary.days_worked,
      business_days: summary.business_days,
      total_minutes: summary.total_worked,
      total_expected: summary.total_expected,
      balance: summary.balance,
      overtime: summary.overtime,
      hour_bank_balance: summary.hour_bank_balance,
      prev_balance: summary.prev_balance,
      late_days: summary.late_days,
      late_minutes: summary.late_minutes,
      absences: summary.absences,
      justified_absences: summary.justified_absences,
      on_call_hours: summary.on_call_hours,
      on_call_entries: summary.on_call_entries
    },
    records: summary.daily_details,
    closing: closing || null
  });
});

// ─── Admin: dashboard (real-time overview) ───

app.get('/api/dashboard', requireAdmin, (req, res) => {
  const employees = db.getActiveEmployees().filter(e => e.role !== 'admin');
  const now = new Date();
  const month = now.getMonth() + 1;
  const year = now.getFullYear();
  const today = now.toISOString().slice(0, 10);

  let totalPresent = 0, totalOnBreak = 0, totalAbsent = 0, totalDone = 0;
  const employeeSummaries = employees.map(emp => {
    const rec = db.getTodayRecord(emp.id);
    let status = 'absent';
    if (rec && rec.exit_time) { status = 'done'; totalDone++; }
    else if (rec && rec.break_start && !rec.break_end) { status = 'break'; totalOnBreak++; }
    else if (rec && rec.entry) { status = 'working'; totalPresent++; }
    else { totalAbsent++; }

    const summary = db.calculateMonthSummary(emp.id, month, year);
    return {
      id: emp.id, name: emp.name, today_status: status,
      entry: rec ? rec.entry : null,
      month_worked: summary.total_worked,
      month_overtime: summary.overtime,
      month_balance: summary.balance,
      hour_bank: summary.hour_bank_balance,
      late_days: summary.late_days,
      absences: summary.absences
    };
  });

  res.json({
    date: today, month, year,
    totals: { present: totalPresent, on_break: totalOnBreak, done: totalDone, absent: totalAbsent, total: employees.length },
    employees: employeeSummaries
  });
});

// ─── On-Call (Sobreaviso) ───

app.get('/api/on-call', requireAdmin, (req, res) => {
  const { employee_id, date_from, date_to } = req.query;
  const entries = db.getOnCallEntries({ employee_id: employee_id ? +employee_id : undefined, date_from, date_to });
  res.json({ entries });
});

app.post('/api/on-call', requireAdmin, (req, res) => {
  const { employee_id, date, start_time, end_time, called_in, called_start, called_end, notes } = req.body;
  if (!employee_id || !date || !start_time || !end_time) {
    return res.status(400).json({ error: 'Funcionário, data e horários são obrigatórios' });
  }
  const entry = db.createOnCallEntry({ employee_id, date, start_time, end_time, called_in, called_start, called_end, notes });
  res.status(201).json({ entry });
});

app.put('/api/on-call/:id', requireAdmin, (req, res) => {
  const entry = db.updateOnCallEntry(+req.params.id, req.body);
  if (!entry) return res.status(404).json({ error: 'Registro não encontrado' });
  res.json({ entry });
});

app.delete('/api/on-call/:id', requireAdmin, (req, res) => {
  db.deleteOnCallEntry(+req.params.id);
  res.json({ ok: true });
});

// ─── Monthly Closing ───

app.get('/api/closings', requireAdmin, (req, res) => {
  const { month, year, status } = req.query;
  const closings = db.getMonthlyClosings({
    month: month != null ? +month : undefined,
    year: year != null ? +year : undefined,
    status: status || undefined
  });
  res.json({ closings });
});

app.post('/api/closings', requireAdmin, (req, res) => {
  const { employee_id, month, year, notes } = req.body;
  if (!employee_id || !month || !year) {
    return res.status(400).json({ error: 'Funcionário, mês e ano são obrigatórios' });
  }
  const summary = db.calculateMonthSummary(+employee_id, +month, +year);
  if (!summary) return res.status(404).json({ error: 'Funcionário não encontrado' });

  const closing = db.upsertMonthlyClosing({
    employee_id: +employee_id, month: +month, year: +year,
    total_worked: summary.total_worked,
    total_expected: summary.total_expected,
    overtime: summary.overtime,
    hour_bank_balance: summary.hour_bank_balance,
    absences: summary.absences,
    late_days: summary.late_days,
    late_minutes: summary.late_minutes,
    on_call_hours: summary.on_call_hours,
    justified_absences: summary.justified_absences,
    status: 'closed',
    closed_by: req.session.user.id,
    notes: notes || null
  });
  res.json({ closing });
});

app.post('/api/closings/reopen', requireAdmin, (req, res) => {
  const { employee_id, month, year } = req.body;
  const closing = db.getMonthlyClosing(+employee_id, +month, +year);
  if (!closing) return res.status(404).json({ error: 'Fechamento não encontrado' });
  const summary = db.calculateMonthSummary(+employee_id, +month, +year);
  db.upsertMonthlyClosing({
    employee_id: +employee_id, month: +month, year: +year,
    total_worked: summary.total_worked,
    total_expected: summary.total_expected,
    overtime: summary.overtime,
    hour_bank_balance: summary.hour_bank_balance,
    absences: summary.absences,
    late_days: summary.late_days,
    late_minutes: summary.late_minutes,
    on_call_hours: summary.on_call_hours,
    justified_absences: summary.justified_absences,
    status: 'open',
    closed_by: null,
    notes: closing.notes
  });
  res.json({ ok: true });
});

app.post('/api/closings/close-all', requireAdmin, (req, res) => {
  const { month, year, notes } = req.body;
  if (!month || !year) return res.status(400).json({ error: 'Mês e ano são obrigatórios' });
  const employees = db.getActiveEmployees().filter(e => e.role !== 'admin');
  const results = [];
  for (const emp of employees) {
    const summary = db.calculateMonthSummary(emp.id, +month, +year);
    const closing = db.upsertMonthlyClosing({
      employee_id: emp.id, month: +month, year: +year,
      total_worked: summary.total_worked,
      total_expected: summary.total_expected,
      overtime: summary.overtime,
      hour_bank_balance: summary.hour_bank_balance,
      absences: summary.absences,
      late_days: summary.late_days,
      late_minutes: summary.late_minutes,
      on_call_hours: summary.on_call_hours,
      justified_absences: summary.justified_absences,
      status: 'closed',
      closed_by: req.session.user.id,
      notes: notes || null
    });
    results.push(closing);
  }
  res.json({ closings: results });
});

// ─── Geofences ───

app.get('/api/geofences', requireAdmin, (req, res) => {
  res.json({ geofences: db.getGeofences() });
});

app.post('/api/geofences', requireAdmin, (req, res) => {
  const { name, latitude, longitude, radius } = req.body;
  if (!name || latitude == null || longitude == null) {
    return res.status(400).json({ error: 'Nome e coordenadas são obrigatórios' });
  }
  const fence = db.createGeofence({ name, latitude: +latitude, longitude: +longitude, radius: +radius || 200 });
  res.status(201).json({ geofence: fence });
});

app.put('/api/geofences/:id', requireAdmin, (req, res) => {
  const fence = db.updateGeofence(+req.params.id, req.body);
  if (!fence) return res.status(404).json({ error: 'Geofence não encontrada' });
  res.json({ geofence: fence });
});

app.delete('/api/geofences/:id', requireAdmin, (req, res) => {
  db.deleteGeofence(+req.params.id);
  res.json({ ok: true });
});

// ─── Clock Logs ───

app.get('/api/clock-logs', requireAdmin, (req, res) => {
  const { employee_id, date_from, date_to } = req.query;
  const logs = db.getClockLogs({ employee_id: employee_id ? +employee_id : undefined, date_from, date_to });
  res.json({ logs });
});

// ─── Push Notifications ───

app.get('/api/push/vapid-key', (req, res) => {
  res.json({ publicKey: VAPID_PUBLIC });
});

app.post('/api/push/subscribe', requireAuth, (req, res) => {
  const { subscription } = req.body;
  if (!subscription || !subscription.endpoint || !subscription.keys) {
    return res.status(400).json({ error: 'Subscription inválida' });
  }
  db.savePushSubscription(req.session.user.id, subscription);
  res.json({ ok: true });
});

app.post('/api/push/unsubscribe', requireAuth, (req, res) => {
  const { endpoint } = req.body;
  if (endpoint) db.removePushSubscription(endpoint);
  res.json({ ok: true });
});

app.post('/api/push/test', requireAuth, (req, res) => {
  const subs = db.getPushSubscriptions(req.session.user.id);
  let sent = 0;
  for (const sub of subs) {
    const pushSub = { endpoint: sub.endpoint, keys: { p256dh: sub.keys_p256dh, auth: sub.keys_auth } };
    webpush.sendNotification(pushSub, JSON.stringify({
      title: 'Ponto Eletrônico',
      body: 'Notificações ativas! Você será notificado sobre eventos importantes.',
      tag: 'test'
    })).then(() => sent++).catch(() => db.removePushSubscription(sub.endpoint));
  }
  res.json({ ok: true, subscriptions: subs.length });
});

function sendNotificationToEmployee(employeeId, payload) {
  const subs = db.getPushSubscriptions(employeeId);
  for (const sub of subs) {
    const pushSub = { endpoint: sub.endpoint, keys: { p256dh: sub.keys_p256dh, auth: sub.keys_auth } };
    webpush.sendNotification(pushSub, JSON.stringify(payload))
      .catch(() => db.removePushSubscription(sub.endpoint));
  }
}

function sendNotificationToAdmins(payload) {
  const subs = db.getAdminPushSubscriptions();
  for (const sub of subs) {
    const pushSub = { endpoint: sub.endpoint, keys: { p256dh: sub.keys_p256dh, auth: sub.keys_auth } };
    webpush.sendNotification(pushSub, JSON.stringify(payload))
      .catch(() => db.removePushSubscription(sub.endpoint));
  }
}


// ─── SPA fallback ───
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Ponto Eletrônico rodando em http://localhost:${PORT}`);
});
