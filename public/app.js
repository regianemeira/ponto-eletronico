// ─── API client ───
async function api(method, url, body) {
  const opts = { method, headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin' };
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch(url, opts);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Erro na requisição');
  return data;
}

// ─── Helpers ───
function esc(str) {
  const d = document.createElement('div');
  d.textContent = str;
  return d.innerHTML;
}
function formatDateBR(str) {
  if (!str) return '-';
  const [y, m, d] = str.split('-');
  return `${d}/${m}/${y}`;
}
function formatDate(d) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function formatTime(d) {
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') + ':' + String(d.getSeconds()).padStart(2, '0');
}
function calcMinutes(entry, breakStart, breakEnd, exit) {
  if (!entry || !exit) return null;
  const toMin = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  let total = toMin(exit) - toMin(entry);
  if (breakStart && breakEnd) total -= (toMin(breakEnd) - toMin(breakStart));
  return total;
}
function minutesToStr(min) {
  if (min == null || isNaN(min)) return '-';
  const h = Math.floor(Math.abs(min) / 60);
  const m = Math.abs(min) % 60;
  return `${min < 0 ? '-' : ''}${h}h${String(m).padStart(2, '0')}`;
}
function getDayOfWeek(dateStr) {
  const days = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sab'];
  return days[new Date(dateStr + 'T12:00:00').getDay()];
}
function getMonthName(m) {
  return ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'][m];
}
function showToast(msg) {
  document.querySelectorAll('.toast').forEach(t => t.remove());
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 3000);
}

// ─── State ───
let state = { user: null, view: 'clock' };

// ─── Init ───
async function init() {
  try {
    const data = await api('GET', '/api/me');
    state.user = data.user;
    state.view = state.user.role === 'admin' ? 'employees' : 'clock';
    render();
  } catch {
    state.user = null;
    render();
  }
}

// ─── Render ───
function render() {
  const app = document.getElementById('app');
  if (!state.user) {
    app.innerHTML = renderLogin();
    setupLogin();
  } else if (state.user.role === 'admin') {
    app.innerHTML = renderHeader() + renderMobileNav() + '<main class="main" id="content"></main><div id="modal"></div>';
    setupHeader();
    renderAdminView();
  } else {
    app.innerHTML = renderHeader() + renderMobileNav() + '<main class="main" id="content"></main>';
    setupHeader();
    renderEmployeeView();
  }
}

// ─── Login ───
function renderLogin() {
  return `
    <div class="login-container">
      <div class="login-box">
        <div style="text-align:center;margin-bottom:24px">
          <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
        </div>
        <h1>Ponto Eletrônico</h1>
        <p>Faça login para registrar seu ponto</p>
        <form id="loginForm">
          <div class="form-group">
            <label for="loginEmail">Usuário</label>
            <input type="text" id="loginEmail" placeholder="Seu usuário" required>
          </div>
          <div class="form-group">
            <label for="loginPin">PIN</label>
            <input type="password" id="loginPin" placeholder="Seu PIN" required inputmode="numeric" maxlength="6">
          </div>
          <div id="loginError" style="color:var(--danger);font-size:13px;margin-bottom:12px;display:none"></div>
          <button type="submit" class="btn btn-primary btn-full">Entrar</button>
        </form>
        <div style="margin-top:16px;text-align:center;font-size:12px;color:var(--text-secondary)">
          Acesso admin padrão: admin / 1234
        </div>
      </div>
    </div>`;
}
function setupLogin() {
  document.getElementById('loginForm').addEventListener('submit', async e => {
    e.preventDefault();
    try {
      const data = await api('POST', '/api/login', {
        email: document.getElementById('loginEmail').value.trim(),
        pin: document.getElementById('loginPin').value.trim()
      });
      state.user = data.user;
      state.view = state.user.role === 'admin' ? 'employees' : 'clock';
      render();
    } catch (err) {
      const el = document.getElementById('loginError');
      el.textContent = err.message;
      el.style.display = 'block';
    }
  });
}

// ─── Header ───
function renderHeader() {
  const u = state.user;
  const initials = u.name.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase();
  const isAdmin = u.role === 'admin';
  const views = isAdmin
    ? [['employees', 'Funcionários'], ['records', 'Registros'], ['reports', 'Relatórios']]
    : [['clock', 'Ponto'], ['myrecords', 'Meus Registros']];
  const navBtns = views.map(([v, label]) =>
    `<button data-view="${v}" class="${state.view === v ? 'active' : ''}">${label}</button>`
  ).join('');
  return `
    <header class="header">
      <div class="header-left">
        <div class="header-logo">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
          Ponto
        </div>
        <nav class="header-nav">${navBtns}</nav>
      </div>
      <div class="header-right">
        <div class="user-badge">
          <div class="user-avatar">${esc(initials)}</div>
          <span>${esc(u.name)}</span>
        </div>
        <button class="btn btn-ghost btn-sm" id="logoutBtn">Sair</button>
      </div>
    </header>`;
}
function renderMobileNav() {
  const isAdmin = state.user.role === 'admin';
  const views = isAdmin
    ? [['employees', 'Funcionários'], ['records', 'Registros'], ['reports', 'Relatórios']]
    : [['clock', 'Ponto'], ['myrecords', 'Meus Registros']];
  const btns = views.map(([v, label]) =>
    `<button data-view="${v}" class="${state.view === v ? 'active' : ''}">${label}</button>`
  ).join('');
  return `<div class="mobile-nav">${btns}</div>`;
}
function setupHeader() {
  document.getElementById('logoutBtn').addEventListener('click', async () => {
    await api('POST', '/api/logout');
    state.user = null;
    render();
  });
  document.querySelectorAll('[data-view]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.view = btn.dataset.view;
      render();
    });
  });
}

// ─── Employee Views ───
let clockInterval;
async function renderEmployeeView() {
  if (state.view === 'myrecords') { renderMyRecords(); return; }
  const content = document.getElementById('content');
  content.innerHTML = '<div class="loading">Carregando...</div>';
  try {
    const { record } = await api('GET', '/api/clock/status');
    const rec = record;
    let statusHtml = '', buttonsHtml = '';
    if (!rec) {
      statusHtml = '<div class="status-badge status-off">Aguardando registro</div>';
      buttonsHtml = '<button class="clock-btn clock-btn-entry" data-action="entry">Registrar Entrada</button>';
    } else if (rec.entry && !rec.break_start) {
      statusHtml = '<div class="status-badge status-working">Trabalhando</div>';
      buttonsHtml = `<button class="clock-btn clock-btn-break" data-action="break_start">Início Intervalo</button>
        <button class="clock-btn clock-btn-exit" data-action="exit">Registrar Saída</button>`;
    } else if (rec.break_start && !rec.break_end) {
      statusHtml = '<div class="status-badge status-break">Em intervalo</div>';
      buttonsHtml = '<button class="clock-btn clock-btn-break" data-action="break_end">Fim Intervalo</button>';
    } else if (rec.break_end && !rec.exit_time) {
      statusHtml = '<div class="status-badge status-working">Trabalhando</div>';
      buttonsHtml = '<button class="clock-btn clock-btn-exit" data-action="exit">Registrar Saída</button>';
    } else {
      statusHtml = '<div class="status-badge status-off">Expediente encerrado</div>';
    }
    const now = new Date();
    const nowStr = now.toTimeString().slice(0, 5);
    const todayMins = rec ? calcMinutes(rec.entry, rec.break_start, rec.break_end, rec.exit_time || nowStr) : 0;

    const weekStart = new Date(now);
    weekStart.setDate(now.getDate() - ((now.getDay() || 7) - 1));
    const { records: weekRecs } = await api('GET', `/api/my-records?date_from=${formatDate(weekStart)}&date_to=${formatDate(now)}`);
    const weekMins = weekRecs.filter(r => r.exit_time).reduce((s, r) => s + (calcMinutes(r.entry, r.break_start, r.break_end, r.exit_time) || 0), 0);

    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const { records: monthRecs } = await api('GET', `/api/my-records?date_from=${formatDate(monthStart)}&date_to=${formatDate(now)}`);
    const doneMonth = monthRecs.filter(r => r.exit_time);
    const monthMins = doneMonth.reduce((s, r) => s + (calcMinutes(r.entry, r.break_start, r.break_end, r.exit_time) || 0), 0);
    const dailyExp = (state.user.weekly_hours || 44) / 5 * 60;
    const monthExp = doneMonth.length * dailyExp;
    const balance = monthMins - monthExp;

    content.innerHTML = `
      <div class="clock-section">
        <div class="current-time" id="liveClock">${formatTime(now)}</div>
        <div class="current-date">${now.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</div>
        ${statusHtml}
        ${rec ? `<div class="record-info">
          <span>Entrada: <strong class="mono">${rec.entry || '-'}</strong></span>
          <span>Intervalo: <strong class="mono">${rec.break_start || '-'} ~ ${rec.break_end || '-'}</strong></span>
          <span>Saída: <strong class="mono">${rec.exit_time || '-'}</strong></span>
        </div>` : ''}
        <div class="clock-actions">${buttonsHtml}</div>
      </div>
      <div class="cards-grid">
        <div class="stat-card"><div class="stat-card-label">Hoje</div><div class="stat-card-value">${minutesToStr(todayMins || 0)}</div><div class="stat-card-sub">Tempo trabalhado</div></div>
        <div class="stat-card"><div class="stat-card-label">Esta semana</div><div class="stat-card-value">${minutesToStr(weekMins)}</div><div class="stat-card-sub">de ${state.user.weekly_hours || 44}h semanais</div></div>
        <div class="stat-card"><div class="stat-card-label">Este mês</div><div class="stat-card-value">${minutesToStr(monthMins)}</div><div class="stat-card-sub">${doneMonth.length} dias trabalhados</div></div>
        <div class="stat-card"><div class="stat-card-label">Banco de horas</div><div class="stat-card-value" style="color:${balance >= 0 ? 'var(--success)' : 'var(--danger)'}">${balance >= 0 ? '+' : ''}${minutesToStr(balance)}</div><div class="stat-card-sub">Saldo mensal</div></div>
      </div>`;

    clearInterval(clockInterval);
    clockInterval = setInterval(() => {
      const el = document.getElementById('liveClock');
      if (el) el.textContent = formatTime(new Date());
    }, 1000);

    content.querySelectorAll('[data-action]').forEach(btn => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          await api('POST', `/api/clock/${btn.dataset.action}`);
          showToast('Ponto registrado');
          renderEmployeeView();
        } catch (err) { showToast(err.message); btn.disabled = false; }
      });
    });
  } catch (err) { content.innerHTML = `<div class="empty-state"><p>${esc(err.message)}</p></div>`; }
}

async function renderMyRecords() {
  const content = document.getElementById('content');
  const now = new Date();
  content.innerHTML = `
    <h2 class="section-title">Meus Registros</h2>
    <div class="filter-bar">
      <label style="font-size:13px;font-weight:500">Mês:</label>
      <select id="myMonth">${Array.from({ length: 12 }, (_, i) => `<option value="${i}" ${i === now.getMonth() ? 'selected' : ''}>${getMonthName(i)}</option>`).join('')}</select>
      <select id="myYear">${[now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1].map(y => `<option value="${y}" ${y === now.getFullYear() ? 'selected' : ''}>${y}</option>`).join('')}</select>
    </div>
    <div id="myRecordsTable"><div class="loading">Carregando...</div></div>`;

  async function refresh() {
    const m = +document.getElementById('myMonth').value;
    const y = +document.getElementById('myYear').value;
    const start = `${y}-${String(m + 1).padStart(2, '0')}-01`;
    const endDate = new Date(y, m + 1, 0);
    const end = formatDate(endDate);
    const { records } = await api('GET', `/api/my-records?date_from=${start}&date_to=${end}`);
    records.sort((a, b) => a.date < b.date ? -1 : 1);
    const dailyExp = (state.user.weekly_hours || 44) / 5 * 60;
    let totalMins = 0, totalExp = 0;
    const container = document.getElementById('myRecordsTable');
    if (!records.length) { container.innerHTML = '<div class="empty-state"><p>Nenhum registro neste período.</p></div>'; return; }
    let rows = '';
    records.forEach(r => {
      const mins = calcMinutes(r.entry, r.break_start, r.break_end, r.exit_time);
      if (mins != null) { totalMins += mins; totalExp += dailyExp; }
      const diff = mins != null ? mins - dailyExp : null;
      rows += `<tr>
        <td>${formatDateBR(r.date)}</td><td>${getDayOfWeek(r.date)}</td>
        <td class="mono">${r.entry || '-'}</td><td class="mono">${r.break_start || '-'}</td>
        <td class="mono">${r.break_end || '-'}</td><td class="mono">${r.exit_time || '-'}</td>
        <td class="mono">${minutesToStr(mins)}</td>
        <td>${diff != null ? `<span class="badge ${diff >= 0 ? 'badge-success' : 'badge-danger'}">${diff >= 0 ? '+' : ''}${minutesToStr(diff)}</span>` : '-'}</td>
      </tr>`;
    });
    const bal = totalMins - totalExp;
    container.innerHTML = `
      <div class="cards-grid" style="margin-bottom:16px">
        <div class="stat-card"><div class="stat-card-label">Total trabalhado</div><div class="stat-card-value">${minutesToStr(totalMins)}</div></div>
        <div class="stat-card"><div class="stat-card-label">Esperado</div><div class="stat-card-value">${minutesToStr(totalExp)}</div></div>
        <div class="stat-card"><div class="stat-card-label">Saldo</div><div class="stat-card-value" style="color:${bal >= 0 ? 'var(--success)' : 'var(--danger)'}">${bal >= 0 ? '+' : ''}${minutesToStr(bal)}</div></div>
      </div>
      <div class="table-container"><table>
        <thead><tr><th>Data</th><th>Dia</th><th>Entrada</th><th>Int. Início</th><th>Int. Fim</th><th>Saída</th><th>Total</th><th>Saldo</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>`;
  }
  document.getElementById('myMonth').addEventListener('change', refresh);
  document.getElementById('myYear').addEventListener('change', refresh);
  refresh();
}

// ─── Admin Views ───
function renderAdminView() {
  if (state.view === 'employees') renderAdminEmployees();
  else if (state.view === 'records') renderAdminRecords();
  else if (state.view === 'reports') renderAdminReports();
}

async function renderAdminEmployees() {
  const content = document.getElementById('content');
  content.innerHTML = '<div class="loading">Carregando...</div>';
  const { employees } = await api('GET', '/api/employees');
  const statusMap = { none: '<span class="badge badge-info">Sem registro</span>', working: '<span class="badge badge-success">Trabalhando</span>', break: '<span class="badge badge-warning">Intervalo</span>', done: '<span class="badge badge-success">Encerrado</span>' };
  let rows = employees.map(e => `<tr>
    <td><strong>${esc(e.name)}</strong></td>
    <td>${esc(e.email)}</td>
    <td>${e.role === 'admin' ? '<span class="badge badge-info">Admin</span>' : '<span class="badge badge-success">Funcionário</span>'}</td>
    <td>${e.weekly_hours}h</td>
    <td>${statusMap[e.today_status]}</td>
    <td>${e.active ? '<span class="badge badge-success">Ativo</span>' : '<span class="badge badge-danger">Inativo</span>'}</td>
    <td>
      <button class="btn btn-ghost btn-sm" data-edit="${e.id}">Editar</button>
      ${e.id !== state.user.id ? `<button class="btn btn-ghost btn-sm" style="color:var(--danger)" data-del="${e.id}" data-name="${esc(e.name)}">Excluir</button>` : ''}
    </td>
  </tr>`).join('');

  content.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:20px;flex-wrap:wrap;gap:12px">
      <h2 class="section-title" style="margin:0">Funcionários</h2>
      <button class="btn btn-primary btn-sm" id="addEmpBtn">+ Novo Funcionário</button>
    </div>
    <div class="table-container"><table>
      <thead><tr><th>Nome</th><th>Usuário</th><th>Cargo</th><th>CH Semanal</th><th>Hoje</th><th>Status</th><th>Ações</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>`;

  document.getElementById('addEmpBtn').addEventListener('click', () => showEmployeeModal(null));
  content.querySelectorAll('[data-edit]').forEach(btn => btn.addEventListener('click', () => showEmployeeModal(+btn.dataset.edit)));
  content.querySelectorAll('[data-del]').forEach(btn => btn.addEventListener('click', async () => {
    if (!confirm(`Excluir ${btn.dataset.name}? Todos os registros serão removidos.`)) return;
    await api('DELETE', `/api/employees/${btn.dataset.del}`);
    showToast('Funcionário excluído');
    renderAdminEmployees();
  }));
}

async function showEmployeeModal(id) {
  let emp = null;
  if (id) {
    const employees = (await api('GET', '/api/employees')).employees;
    emp = employees.find(e => e.id === id);
  }
  const modal = document.getElementById('modal');
  modal.innerHTML = `
    <div class="modal-overlay" id="empOverlay">
      <div class="modal">
        <div class="modal-header"><h3>${emp ? 'Editar Funcionário' : 'Novo Funcionário'}</h3><button class="btn btn-ghost btn-sm" id="closeModal">&times;</button></div>
        <form id="empForm">
          <div class="modal-body">
            <div class="form-group"><label>Nome completo</label><input type="text" id="empName" value="${emp ? esc(emp.name) : ''}" required></div>
            <div class="form-group"><label>Usuário (login)</label><input type="text" id="empEmail" value="${emp ? esc(emp.email) : ''}" required></div>
            <div class="form-group"><label>PIN</label><input type="text" id="empPin" inputmode="numeric" maxlength="6" placeholder="${emp ? 'Deixe vazio para manter' : ''}" ${emp ? '' : 'required'}></div>
            <div class="form-group"><label>Cargo</label><select id="empRole"><option value="employee" ${!emp || emp.role === 'employee' ? 'selected' : ''}>Funcionário</option><option value="admin" ${emp && emp.role === 'admin' ? 'selected' : ''}>Administrador</option></select></div>
            <div class="form-group"><label>CH Semanal</label><input type="number" id="empHours" value="${emp ? emp.weekly_hours : 44}" min="1" max="60" required></div>
            <div class="form-group"><label>Situação</label><select id="empActive"><option value="1" ${!emp || emp.active ? 'selected' : ''}>Ativo</option><option value="0" ${emp && !emp.active ? 'selected' : ''}>Inativo</option></select></div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary btn-sm" id="cancelModal">Cancelar</button>
            <button type="submit" class="btn btn-primary btn-sm">${emp ? 'Salvar' : 'Cadastrar'}</button>
          </div>
        </form>
      </div>
    </div>`;
  const close = () => { modal.innerHTML = ''; };
  document.getElementById('closeModal').addEventListener('click', close);
  document.getElementById('cancelModal').addEventListener('click', close);
  document.getElementById('empOverlay').addEventListener('click', e => { if (e.target.id === 'empOverlay') close(); });
  document.getElementById('empForm').addEventListener('submit', async e => {
    e.preventDefault();
    const data = {
      name: document.getElementById('empName').value.trim(),
      email: document.getElementById('empEmail').value.trim(),
      role: document.getElementById('empRole').value,
      weekly_hours: +document.getElementById('empHours').value,
      active: +document.getElementById('empActive').value
    };
    const pin = document.getElementById('empPin').value.trim();
    if (pin) data.pin = pin;
    try {
      if (emp) {
        const result = await api('PUT', `/api/employees/${emp.id}`, data);
        if (emp.id === state.user.id) state.user = result.employee;
        showToast('Funcionário atualizado');
      } else {
        if (!pin) { showToast('PIN obrigatório'); return; }
        await api('POST', '/api/employees', data);
        showToast('Funcionário cadastrado');
      }
      close();
      renderAdminEmployees();
    } catch (err) { showToast(err.message); }
  });
}

async function renderAdminRecords() {
  const content = document.getElementById('content');
  const now = new Date();
  const { employees } = await api('GET', '/api/employees');
  content.innerHTML = `
    <h2 class="section-title">Registros de Ponto</h2>
    <div class="filter-bar">
      <select id="recEmployee"><option value="">Todos os funcionários</option>${employees.map(e => `<option value="${e.id}">${esc(e.name)}</option>`).join('')}</select>
      <input type="date" id="recFrom" value="${formatDate(new Date(now.getFullYear(), now.getMonth(), 1))}">
      <input type="date" id="recTo" value="${formatDate(now)}">
      <button class="btn btn-primary btn-sm" id="addRecBtn">+ Adicionar Registro</button>
    </div>
    <div id="recTable"><div class="loading">Carregando...</div></div>`;

  async function refresh() {
    const empId = document.getElementById('recEmployee').value;
    const from = document.getElementById('recFrom').value;
    const to = document.getElementById('recTo').value;
    let url = `/api/records?date_from=${from}&date_to=${to}`;
    if (empId) url += `&employee_id=${empId}`;
    const { records } = await api('GET', url);
    const container = document.getElementById('recTable');
    if (!records.length) { container.innerHTML = '<div class="empty-state"><p>Nenhum registro encontrado.</p></div>'; return; }
    let rows = records.map(r => {
      const mins = calcMinutes(r.entry, r.break_start, r.break_end, r.exit_time);
      return `<tr>
        <td>${esc(r.employee_name)}</td><td>${formatDateBR(r.date)}</td><td>${getDayOfWeek(r.date)}</td>
        <td class="mono">${r.entry || '-'}</td><td class="mono">${r.break_start || '-'}</td>
        <td class="mono">${r.break_end || '-'}</td><td class="mono">${r.exit_time || '-'}</td>
        <td class="mono">${minutesToStr(mins)}</td>
        <td>
          <button class="btn btn-ghost btn-sm" data-editrec="${r.id}">Editar</button>
          <button class="btn btn-ghost btn-sm" style="color:var(--danger)" data-delrec="${r.id}">Excluir</button>
        </td>
      </tr>`;
    }).join('');
    container.innerHTML = `<div class="table-container"><table>
      <thead><tr><th>Funcionário</th><th>Data</th><th>Dia</th><th>Entrada</th><th>Int. Início</th><th>Int. Fim</th><th>Saída</th><th>Total</th><th>Ações</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>`;
    container.querySelectorAll('[data-editrec]').forEach(btn => btn.addEventListener('click', () => showRecordModal(+btn.dataset.editrec, employees, refresh)));
    container.querySelectorAll('[data-delrec]').forEach(btn => btn.addEventListener('click', async () => {
      if (!confirm('Excluir este registro?')) return;
      await api('DELETE', `/api/records/${btn.dataset.delrec}`);
      showToast('Registro excluído');
      refresh();
    }));
  }
  document.getElementById('recEmployee').addEventListener('change', refresh);
  document.getElementById('recFrom').addEventListener('change', refresh);
  document.getElementById('recTo').addEventListener('change', refresh);
  document.getElementById('addRecBtn').addEventListener('click', () => showRecordModal(null, employees, refresh));
  refresh();
}

async function showRecordModal(id, employees, onSave) {
  let rec = null;
  if (id) rec = (await api('GET', `/api/records?date_from=2000-01-01&date_to=2099-12-31`)).records.find(r => r.id === id);
  const modal = document.getElementById('modal');
  const active = employees.filter(e => e.active);
  modal.innerHTML = `
    <div class="modal-overlay" id="recOverlay">
      <div class="modal">
        <div class="modal-header"><h3>${rec ? 'Editar Registro' : 'Novo Registro'}</h3><button class="btn btn-ghost btn-sm" id="closeRecModal">&times;</button></div>
        <form id="recForm">
          <div class="modal-body">
            <div class="form-group"><label>Funcionário</label><select id="recEmp" ${rec ? 'disabled' : ''} required>${active.map(e => `<option value="${e.id}" ${rec && rec.employee_id === e.id ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}</select></div>
            <div class="form-group"><label>Data</label><input type="date" id="recDate" value="${rec ? rec.date : formatDate(new Date())}" required></div>
            <div class="form-group"><label>Entrada</label><input type="time" id="recEntry" value="${rec ? rec.entry || '' : ''}"></div>
            <div class="form-group"><label>Início Intervalo</label><input type="time" id="recBreakS" value="${rec ? rec.break_start || '' : ''}"></div>
            <div class="form-group"><label>Fim Intervalo</label><input type="time" id="recBreakE" value="${rec ? rec.break_end || '' : ''}"></div>
            <div class="form-group"><label>Saída</label><input type="time" id="recExit" value="${rec ? rec.exit_time || '' : ''}"></div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary btn-sm" id="cancelRecModal">Cancelar</button>
            <button type="submit" class="btn btn-primary btn-sm">${rec ? 'Salvar' : 'Adicionar'}</button>
          </div>
        </form>
      </div>
    </div>`;
  const close = () => { modal.innerHTML = ''; };
  document.getElementById('closeRecModal').addEventListener('click', close);
  document.getElementById('cancelRecModal').addEventListener('click', close);
  document.getElementById('recOverlay').addEventListener('click', e => { if (e.target.id === 'recOverlay') close(); });
  document.getElementById('recForm').addEventListener('submit', async e => {
    e.preventDefault();
    const data = {
      employee_id: rec ? rec.employee_id : +document.getElementById('recEmp').value,
      date: document.getElementById('recDate').value,
      entry: document.getElementById('recEntry').value || null,
      break_start: document.getElementById('recBreakS').value || null,
      break_end: document.getElementById('recBreakE').value || null,
      exit_time: document.getElementById('recExit').value || null
    };
    try {
      if (rec) { await api('PUT', `/api/records/${rec.id}`, data); showToast('Registro atualizado'); }
      else { await api('POST', '/api/records', data); showToast('Registro adicionado'); }
      close(); if (onSave) onSave();
    } catch (err) { showToast(err.message); }
  });
}

async function renderAdminReports() {
  const content = document.getElementById('content');
  const now = new Date();
  const { employees } = await api('GET', '/api/employees');
  const nonAdmin = employees.filter(e => e.role !== 'admin');
  content.innerHTML = `
    <h2 class="section-title">Relatórios</h2>
    <div class="filter-bar">
      <select id="rptEmp"><option value="">Selecione um funcionário</option>${nonAdmin.map(e => `<option value="${e.id}">${esc(e.name)}</option>`).join('')}</select>
      <select id="rptMonth">${Array.from({ length: 12 }, (_, i) => `<option value="${i}" ${i === now.getMonth() ? 'selected' : ''}>${getMonthName(i)}</option>`).join('')}</select>
      <select id="rptYear">${[now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1].map(y => `<option value="${y}" ${y === now.getFullYear() ? 'selected' : ''}>${y}</option>`).join('')}</select>
      <button class="btn btn-primary btn-sm" id="genRpt">Gerar Relatório</button>
      <button class="btn btn-secondary btn-sm" id="exportCsv" style="display:none">Exportar CSV</button>
    </div>
    <div id="rptContent"></div>`;

  let lastData = null;
  document.getElementById('genRpt').addEventListener('click', async () => {
    const empId = document.getElementById('rptEmp').value;
    const m = +document.getElementById('rptMonth').value;
    const y = +document.getElementById('rptYear').value;
    if (!empId) { showToast('Selecione um funcionário'); return; }
    const start = `${y}-${String(m + 1).padStart(2, '0')}-01`;
    const end = formatDate(new Date(y, m + 1, 0));
    const data = await api('GET', `/api/reports?employee_id=${empId}&date_from=${start}&date_to=${end}`);
    lastData = data;
    const { employee: emp, summary: s, records } = data;
    let rows = records.map(r => `<tr>
      <td>${formatDateBR(r.date)}</td><td>${getDayOfWeek(r.date)}</td>
      <td class="mono">${r.entry || '-'}</td><td class="mono">${r.break_start || '-'}</td>
      <td class="mono">${r.break_end || '-'}</td><td class="mono">${r.exit_time || '-'}</td>
      <td class="mono">${minutesToStr(r.total_minutes)}</td>
      <td>${r.balance != null ? `<span class="badge ${r.balance >= 0 ? 'badge-success' : 'badge-danger'}">${r.balance >= 0 ? '+' : ''}${minutesToStr(r.balance)}</span>` : '-'}</td>
    </tr>`).join('');
    document.getElementById('rptContent').innerHTML = `
      <div style="background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);padding:24px;margin-bottom:16px">
        <h3 style="margin-bottom:4px">Relatório de ${getMonthName(m)} ${y}</h3>
        <p style="color:var(--text-secondary);font-size:14px;margin-bottom:20px">${esc(emp.name)} &middot; ${emp.weekly_hours}h semanais</p>
        <div class="cards-grid">
          <div class="stat-card"><div class="stat-card-label">Dias trabalhados</div><div class="stat-card-value">${s.days_worked}</div></div>
          <div class="stat-card"><div class="stat-card-label">Total trabalhado</div><div class="stat-card-value">${minutesToStr(s.total_minutes)}</div></div>
          <div class="stat-card"><div class="stat-card-label">Horas extras</div><div class="stat-card-value" style="color:var(--success)">${minutesToStr(s.overtime)}</div></div>
          <div class="stat-card"><div class="stat-card-label">Banco de horas</div><div class="stat-card-value" style="color:${s.balance >= 0 ? 'var(--success)' : 'var(--danger)'}">${s.balance >= 0 ? '+' : ''}${minutesToStr(s.balance)}</div></div>
          <div class="stat-card"><div class="stat-card-label">Atrasos</div><div class="stat-card-value" style="color:${s.days_late > 0 ? 'var(--danger)' : 'var(--success)'}">${s.days_late}</div><div class="stat-card-sub">entradas após 09:00</div></div>
        </div>
      </div>
      ${records.length ? `<div class="table-container"><table>
        <thead><tr><th>Data</th><th>Dia</th><th>Entrada</th><th>Int. Início</th><th>Int. Fim</th><th>Saída</th><th>Total</th><th>Saldo</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>` : '<div class="empty-state"><p>Nenhum registro neste período.</p></div>'}`;
    document.getElementById('exportCsv').style.display = '';
  });

  document.getElementById('exportCsv').addEventListener('click', () => {
    if (!lastData) return;
    const { employee: emp, records } = lastData;
    let csv = '\uFEFFData,Dia,Entrada,Int. Inicio,Int. Fim,Saida,Total (min),Saldo (min)\n';
    records.forEach(r => {
      csv += `${r.date},${getDayOfWeek(r.date)},${r.entry || ''},${r.break_start || ''},${r.break_end || ''},${r.exit_time || ''},${r.total_minutes != null ? r.total_minutes : ''},${r.balance != null ? r.balance : ''}\n`;
    });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `ponto_${emp.name.replace(/\s+/g, '_')}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
    showToast('CSV exportado');
  });
}

// ─── Boot ───
init();
