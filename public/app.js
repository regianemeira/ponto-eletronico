// ─── API client ───
async function api(method, url, body) {
  const opts = { method, headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin' };
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch(url, opts);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Erro na requisição');
  return data;
}
async function apiForm(url, formData) {
  const res = await fetch(url, { method: 'POST', body: formData, credentials: 'same-origin' });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Erro na requisição');
  return data;
}

// ─── Helpers ───
function esc(str) { const d = document.createElement('div'); d.textContent = str; return d.innerHTML; }
function formatDateBR(str) { if (!str) return '-'; const [y, m, d] = str.split('-'); return `${d}/${m}/${y}`; }
function formatDate(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
function formatTime(d) { return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') + ':' + String(d.getSeconds()).padStart(2, '0'); }
function formatDateTimeBR(str) { if (!str) return '-'; const d = new Date(str); return d.toLocaleDateString('pt-BR') + ' ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }); }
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
function getGeolocation() {
  return new Promise(resolve => {
    if (!navigator.geolocation) { resolve({}); return; }
    navigator.geolocation.getCurrentPosition(
      pos => resolve({ latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracy: Math.round(pos.coords.accuracy) }),
      () => resolve({}),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  });
}
const fieldLabels = { entry: 'Entrada', break_start: 'Início Intervalo', break_end: 'Fim Intervalo', exit_time: 'Saída' };
function statusBadge(status) {
  const map = { pending: ['Pendente', 'badge-warning'], approved: ['Aprovado', 'badge-success'], rejected: ['Rejeitado', 'badge-danger'] };
  const [label, cls] = map[status] || ['?', 'badge-info'];
  return `<span class="badge ${cls}">${label}</span>`;
}

// ─── Offline Queue ───
function openOfflineDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('ponto-offline', 1);
    req.onupgradeneeded = () => { const db = req.result; if (!db.objectStoreNames.contains('queue')) db.createObjectStore('queue', { keyPath: 'id', autoIncrement: true }); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function getOfflineQueueCount() {
  try {
    const db = await openOfflineDB();
    return new Promise(resolve => {
      const tx = db.transaction('queue', 'readonly');
      const req = tx.objectStore('queue').count();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(0);
    });
  } catch { return 0; }
}
async function syncOffline() {
  if (!navigator.serviceWorker || !navigator.serviceWorker.controller) return;
  navigator.serviceWorker.controller.postMessage({ type: 'sync-offline' });
}

// ─── State ───
let state = { user: null, view: 'clock', pendingCorrections: 0, pendingCertificates: 0, pushSupported: false, pushSubscribed: false, isOffline: !navigator.onLine, offlineQueue: 0 };

// ─── Push Notifications ───
async function initPush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
  state.pushSupported = true;
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    state.pushSubscribed = !!sub;
  } catch {}
}

async function subscribePush() {
  try {
    const reg = await navigator.serviceWorker.ready;
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') { showToast('Permissão de notificação negada'); return; }
    const { publicKey } = await api('GET', '/api/push/vapid-key');
    const sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey)
    });
    await api('POST', '/api/push/subscribe', { subscription: sub.toJSON() });
    state.pushSubscribed = true;
    showToast('Notificações ativadas');
    render();
  } catch (err) { showToast('Erro ao ativar notificações: ' + err.message); }
}

async function unsubscribePush() {
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      await api('POST', '/api/push/unsubscribe', { endpoint: sub.endpoint });
      await sub.unsubscribe();
    }
    state.pushSubscribed = false;
    showToast('Notificações desativadas');
    render();
  } catch (err) { showToast('Erro: ' + err.message); }
}

async function testPush() {
  try {
    await api('POST', '/api/push/test');
    showToast('Notificação de teste enviada');
  } catch (err) { showToast(err.message); }
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - base64String.length % 4) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i);
  return outputArray;
}

// ─── Init ───
async function init() {
  // Online/offline listeners
  window.addEventListener('online', async () => {
    state.isOffline = false;
    updateOfflineBanner();
    showToast('Conexão restaurada! Sincronizando...');
    await syncOffline();
    setTimeout(() => { if (state.user && state.view === 'clock') renderEmployeeView(); }, 2000);
  });
  window.addEventListener('offline', () => {
    state.isOffline = true;
    updateOfflineBanner();
    showToast('Sem conexão. Modo offline ativo.');
  });

  // Listen for SW messages
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', async event => {
      if (event.data.type === 'offline-punch-queued') {
        state.offlineQueue = await getOfflineQueueCount();
        updateOfflineBanner();
        showToast(`Ponto registrado offline (${event.data.action}). Será sincronizado quando voltar a conexão.`);
        if (state.view === 'clock') renderEmployeeView();
      }
      if (event.data.type === 'offline-sync-complete') {
        state.offlineQueue = 0;
        updateOfflineBanner();
        const ok = event.data.results.filter(r => r.ok).length;
        const fail = event.data.results.filter(r => !r.ok).length;
        let msg = `${ok} registro(s) sincronizado(s)`;
        if (fail) msg += `, ${fail} com erro`;
        showToast(msg);
        if (state.view === 'clock') renderEmployeeView();
      }
    });
  }

  try {
    const data = await api('GET', '/api/me');
    state.user = data.user;
    state.pendingCorrections = data.pending_corrections || 0;
    state.pendingCertificates = data.pending_certificates || 0;
    state.view = state.user.role === 'admin' ? 'dashboard' : 'clock';
    state.offlineQueue = await getOfflineQueueCount();
    await initPush();
    render();
    if (state.offlineQueue > 0 && navigator.onLine) syncOffline();
  } catch {
    state.user = null;
    state.offlineQueue = await getOfflineQueueCount();
    render();
  }
}

function updateOfflineBanner() {
  let banner = document.getElementById('offlineBanner');
  if (state.isOffline || state.offlineQueue > 0) {
    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'offlineBanner';
      banner.className = 'offline-banner';
      document.body.prepend(banner);
    }
    if (state.isOffline) {
      banner.innerHTML = `<span>Sem conexão — modo offline ativo</span>${state.offlineQueue > 0 ? `<span class="badge badge-warning">${state.offlineQueue} pendente(s)</span>` : ''}`;
      banner.style.background = 'var(--warning)';
    } else if (state.offlineQueue > 0) {
      banner.innerHTML = `<span>Sincronizando ${state.offlineQueue} registro(s)...</span><button class="btn btn-ghost btn-sm" onclick="syncOffline()">Sincronizar</button>`;
      banner.style.background = 'var(--accent)';
    }
  } else if (banner) {
    banner.remove();
  }
}

// ─── Render ───
function render() {
  const app = document.getElementById('app');
  if (!state.user) {
    if (state.isOffline && state.offlineQueue > 0) {
      app.innerHTML = renderLogin();
      setupLogin();
      updateOfflineBanner();
    } else {
      app.innerHTML = renderLogin();
      setupLogin();
    }
  } else if (state.user.role === 'admin') {
    app.innerHTML = renderHeader() + renderMobileNav() + '<main class="main" id="content"></main><div id="modal"></div>';
    setupHeader();
    renderAdminView();
  } else {
    app.innerHTML = renderHeader() + renderMobileNav() + '<main class="main" id="content"></main><div id="modal"></div>';
    setupHeader();
    renderEmployeeView();
  }
  updateOfflineBanner();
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
      state.view = state.user.role === 'admin' ? 'dashboard' : 'clock';
      render();
    } catch (err) {
      const el = document.getElementById('loginError');
      el.textContent = err.message;
      el.style.display = 'block';
    }
  });
}

// ─── Header ───
function getNavViews() {
  const isAdmin = state.user.role === 'admin';
  const totalPending = state.pendingCorrections + state.pendingCertificates;
  if (isAdmin) {
    const pendingLabel = totalPending > 0 ? ` <span class="nav-badge">${totalPending}</span>` : '';
    return [
      ['dashboard', 'Dashboard'], ['employees', 'Funcionários'], ['records', 'Registros'],
      ['reports', 'Relatórios'], ['on_call', 'Sobreaviso'], ['closing', 'Fechamento'],
      ['geofences', 'Geofencing'], ['clock_logs', 'Localizações'],
      ['admin_corrections', 'Solicitações' + pendingLabel]
    ];
  }
  return [
    ['clock', 'Ponto'], ['myrecords', 'Meus Registros'],
    ['corrections', 'Correções'], ['certificates', 'Atestados'], ['timesheet', 'Folha de Ponto']
  ];
}

function renderHeader() {
  const u = state.user;
  const initials = u.name.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase();
  const views = getNavViews();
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
        ${state.pushSupported ? `<button class="btn btn-ghost btn-sm" id="pushToggle" title="${state.pushSubscribed ? 'Desativar notificações' : 'Ativar notificações'}">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="${state.pushSubscribed ? 'var(--accent)' : 'none'}" stroke="${state.pushSubscribed ? 'var(--accent)' : 'currentColor'}" stroke-width="2" stroke-linecap="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
        </button>` : ''}
        <div class="user-badge">
          <div class="user-avatar">${esc(initials)}</div>
          <span>${esc(u.name)}</span>
        </div>
        <button class="btn btn-ghost btn-sm" id="logoutBtn">Sair</button>
      </div>
    </header>`;
}
function renderMobileNav() {
  const views = getNavViews();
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
  const pushBtn = document.getElementById('pushToggle');
  if (pushBtn) {
    pushBtn.addEventListener('click', () => {
      if (state.pushSubscribed) unsubscribePush();
      else subscribePush();
    });
  }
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
  if (state.view === 'corrections') { renderMyCorrections(); return; }
  if (state.view === 'certificates') { renderMyCertificates(); return; }
  if (state.view === 'timesheet') { renderMyTimesheet(); return; }
  const content = document.getElementById('content');
  content.innerHTML = '<div class="loading">Carregando...</div>';
  try {
    const { record, odd_punch } = await api('GET', '/api/clock/status');
    const rec = record;
    let statusHtml = '', buttonsHtml = '', oddWarning = '';
    if (odd_punch) {
      oddWarning = `<div class="alert alert-warning">
        <strong>Batida ímpar detectada!</strong> Você tem um registro pendente. Complete sua jornada para evitar inconsistências.
      </div>`;
    }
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
      ${oddWarning}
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
        btn.textContent = 'Obtendo localização...';
        try {
          const geo = await getGeolocation();
          const result = await api('POST', `/api/clock/${btn.dataset.action}`, geo);
          if (result.offline) {
            showToast('Ponto registrado offline. Será sincronizado automaticamente.');
          } else {
            showToast('Ponto registrado' + (geo.latitude ? ' (com localização)' : ''));
          }
          renderEmployeeView();
        } catch (err) { showToast(err.message); btn.disabled = false; renderEmployeeView(); }
      });
    });
  } catch (err) {
    if (state.isOffline) {
      content.innerHTML = `
        <div class="clock-section">
          <div class="current-time" id="liveClock">${formatTime(new Date())}</div>
          <div class="current-date">${new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</div>
          <div class="status-badge" style="background:var(--warning);color:#fff">Modo Offline</div>
          <p style="margin:16px 0;font-size:14px;color:var(--text-secondary)">Registre seu ponto normalmente. Os dados serão sincronizados quando a conexão for restaurada.</p>
          <div class="clock-actions">
            <button class="clock-btn clock-btn-entry" data-action="entry">Registrar Entrada</button>
            <button class="clock-btn clock-btn-break" data-action="break_start">Início Intervalo</button>
            <button class="clock-btn clock-btn-break" data-action="break_end">Fim Intervalo</button>
            <button class="clock-btn clock-btn-exit" data-action="exit">Registrar Saída</button>
          </div>
        </div>`;
      clearInterval(clockInterval);
      clockInterval = setInterval(() => {
        const el = document.getElementById('liveClock');
        if (el) el.textContent = formatTime(new Date());
      }, 1000);
      content.querySelectorAll('[data-action]').forEach(btn => {
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          btn.textContent = 'Obtendo localização...';
          try {
            const geo = await getGeolocation();
            await api('POST', `/api/clock/${btn.dataset.action}`, geo);
            renderEmployeeView();
          } catch (e) { showToast(e.message); btn.disabled = false; renderEmployeeView(); }
        });
      });
    } else {
      content.innerHTML = `<div class="empty-state"><p>${esc(err.message)}</p></div>`;
    }
  }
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
        <td><button class="btn btn-ghost btn-sm" data-correction="${r.id}" data-date="${r.date}" data-entry="${r.entry || ''}" data-break_start="${r.break_start || ''}" data-break_end="${r.break_end || ''}" data-exit_time="${r.exit_time || ''}">Solicitar Correção</button></td>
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
        <thead><tr><th>Data</th><th>Dia</th><th>Entrada</th><th>Int. Início</th><th>Int. Fim</th><th>Saída</th><th>Total</th><th>Saldo</th><th>Ações</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>`;

    container.querySelectorAll('[data-correction]').forEach(btn => {
      btn.addEventListener('click', () => {
        showCorrectionModal({
          record_id: +btn.dataset.correction,
          date: btn.dataset.date,
          entry: btn.dataset.entry,
          break_start: btn.dataset.break_start,
          break_end: btn.dataset.break_end,
          exit_time: btn.dataset.exit_time
        });
      });
    });
  }
  document.getElementById('myMonth').addEventListener('change', refresh);
  document.getElementById('myYear').addEventListener('change', refresh);
  refresh();
}

// ─── Correction Request Modal ───
function showCorrectionModal(rec) {
  const modal = document.getElementById('modal');
  modal.innerHTML = `
    <div class="modal-overlay" id="corrOverlay">
      <div class="modal">
        <div class="modal-header"><h3>Solicitar Correção de Batida</h3><button class="btn btn-ghost btn-sm" id="closeCorrModal">&times;</button></div>
        <form id="corrForm">
          <div class="modal-body">
            <p style="font-size:13px;color:var(--text-secondary);margin-bottom:16px">Data: <strong>${formatDateBR(rec.date)}</strong></p>
            <div class="form-group">
              <label>Campo a corrigir</label>
              <select id="corrField">
                <option value="entry">Entrada (atual: ${rec.entry || '-'})</option>
                <option value="break_start">Início Intervalo (atual: ${rec.break_start || '-'})</option>
                <option value="break_end">Fim Intervalo (atual: ${rec.break_end || '-'})</option>
                <option value="exit_time">Saída (atual: ${rec.exit_time || '-'})</option>
              </select>
            </div>
            <div class="form-group">
              <label>Novo horário</label>
              <input type="time" id="corrNewValue" required>
            </div>
            <div class="form-group">
              <label>Motivo da correção</label>
              <textarea id="corrReason" rows="3" style="width:100%;padding:10px 14px;border:1px solid var(--border);border-radius:var(--radius-sm);font-family:var(--font);font-size:14px;background:var(--bg);color:var(--text);resize:vertical" required placeholder="Explique o motivo da correção..."></textarea>
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary btn-sm" id="cancelCorrModal">Cancelar</button>
            <button type="submit" class="btn btn-primary btn-sm">Enviar Solicitação</button>
          </div>
        </form>
      </div>
    </div>`;
  const close = () => { modal.innerHTML = ''; };
  document.getElementById('closeCorrModal').addEventListener('click', close);
  document.getElementById('cancelCorrModal').addEventListener('click', close);
  document.getElementById('corrOverlay').addEventListener('click', e => { if (e.target.id === 'corrOverlay') close(); });
  document.getElementById('corrForm').addEventListener('submit', async e => {
    e.preventDefault();
    const field = document.getElementById('corrField').value;
    try {
      await api('POST', '/api/corrections', {
        record_id: rec.record_id, date: rec.date, field,
        old_value: rec[field] || null,
        new_value: document.getElementById('corrNewValue').value,
        reason: document.getElementById('corrReason').value.trim()
      });
      showToast('Solicitação enviada');
      close();
    } catch (err) { showToast(err.message); }
  });
}

// ─── My Corrections ───
async function renderMyCorrections() {
  const content = document.getElementById('content');
  content.innerHTML = '<div class="loading">Carregando...</div>';
  const { corrections } = await api('GET', '/api/corrections');
  if (!corrections.length) {
    content.innerHTML = `<h2 class="section-title">Minhas Correções</h2>
      <div class="empty-state"><p>Nenhuma solicitação de correção.</p><p style="font-size:12px;margin-top:8px">Vá em "Meus Registros" para solicitar correções.</p></div>`;
    return;
  }
  let rows = corrections.map(c => `<tr>
    <td>${formatDateBR(c.date)}</td>
    <td>${fieldLabels[c.field] || c.field}</td>
    <td class="mono">${c.old_value || '-'}</td>
    <td class="mono">${c.new_value}</td>
    <td>${esc(c.reason)}</td>
    <td>${statusBadge(c.status)}</td>
    <td>${c.admin_notes ? esc(c.admin_notes) : '-'}</td>
    <td>${formatDateTimeBR(c.created_at)}</td>
  </tr>`).join('');
  content.innerHTML = `
    <h2 class="section-title">Minhas Correções</h2>
    <div class="table-container"><table>
      <thead><tr><th>Data</th><th>Campo</th><th>Valor Atual</th><th>Novo Valor</th><th>Motivo</th><th>Status</th><th>Obs. Admin</th><th>Enviado em</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>`;
}

// ─── My Certificates ───
async function renderMyCertificates() {
  const content = document.getElementById('content');
  content.innerHTML = '<div class="loading">Carregando...</div>';
  const { certificates } = await api('GET', '/api/certificates');
  let rows = certificates.map(c => `<tr>
    <td>${formatDateBR(c.date_from)} a ${formatDateBR(c.date_to)}</td>
    <td>${c.days} dia${c.days > 1 ? 's' : ''}</td>
    <td>${esc(c.doctor_name || '-')}</td>
    <td>${esc(c.crm || '-')}</td>
    <td>${c.file_name ? `<a href="/uploads/${esc(c.file_path)}" target="_blank" class="link">${esc(c.file_name)}</a>` : '-'}</td>
    <td>${statusBadge(c.status)}</td>
    <td>${c.admin_notes ? esc(c.admin_notes) : '-'}</td>
    <td>${formatDateTimeBR(c.created_at)}</td>
  </tr>`).join('');
  content.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:20px;flex-wrap:wrap;gap:12px">
      <h2 class="section-title" style="margin:0">Meus Atestados</h2>
      <button class="btn btn-primary btn-sm" id="addCertBtn">+ Novo Atestado</button>
    </div>
    ${certificates.length ? `<div class="table-container"><table>
      <thead><tr><th>Período</th><th>Dias</th><th>Médico</th><th>CRM</th><th>Arquivo</th><th>Status</th><th>Obs. Admin</th><th>Enviado em</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>` : '<div class="empty-state"><p>Nenhum atestado enviado.</p></div>'}`;
  document.getElementById('addCertBtn').addEventListener('click', () => showCertificateModal());
}

function showCertificateModal() {
  const modal = document.getElementById('modal');
  modal.innerHTML = `
    <div class="modal-overlay" id="certOverlay">
      <div class="modal">
        <div class="modal-header"><h3>Enviar Atestado Médico</h3><button class="btn btn-ghost btn-sm" id="closeCertModal">&times;</button></div>
        <form id="certForm" enctype="multipart/form-data">
          <div class="modal-body">
            <div class="form-row">
              <div class="form-group"><label>Data início</label><input type="date" id="certFrom" required></div>
              <div class="form-group"><label>Data fim</label><input type="date" id="certTo" required></div>
              <div class="form-group"><label>Dias</label><input type="number" id="certDays" min="1" required></div>
            </div>
            <div class="form-row">
              <div class="form-group"><label>Nome do médico</label><input type="text" id="certDoctor" placeholder="Dr(a). ..."></div>
              <div class="form-group"><label>CRM</label><input type="text" id="certCRM" placeholder="CRM/UF 00000"></div>
            </div>
            <div class="form-group"><label>Descrição / CID</label><textarea id="certDesc" rows="2" style="width:100%;padding:10px 14px;border:1px solid var(--border);border-radius:var(--radius-sm);font-family:var(--font);font-size:14px;background:var(--bg);color:var(--text);resize:vertical" placeholder="Opcional"></textarea></div>
            <div class="form-group">
              <label>Arquivo do atestado (PDF, imagem)</label>
              <input type="file" id="certFile" accept=".pdf,.jpg,.jpeg,.png,.gif,.doc,.docx" style="font-size:13px">
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary btn-sm" id="cancelCertModal">Cancelar</button>
            <button type="submit" class="btn btn-primary btn-sm">Enviar Atestado</button>
          </div>
        </form>
      </div>
    </div>`;
  const close = () => { modal.innerHTML = ''; };
  document.getElementById('closeCertModal').addEventListener('click', close);
  document.getElementById('cancelCertModal').addEventListener('click', close);
  document.getElementById('certOverlay').addEventListener('click', e => { if (e.target.id === 'certOverlay') close(); });

  document.getElementById('certFrom').addEventListener('change', () => {
    const from = document.getElementById('certFrom').value;
    const to = document.getElementById('certTo').value;
    if (from && to) {
      const diff = Math.ceil((new Date(to) - new Date(from)) / 86400000) + 1;
      if (diff > 0) document.getElementById('certDays').value = diff;
    }
  });
  document.getElementById('certTo').addEventListener('change', () => {
    const from = document.getElementById('certFrom').value;
    const to = document.getElementById('certTo').value;
    if (from && to) {
      const diff = Math.ceil((new Date(to) - new Date(from)) / 86400000) + 1;
      if (diff > 0) document.getElementById('certDays').value = diff;
    }
  });

  document.getElementById('certForm').addEventListener('submit', async e => {
    e.preventDefault();
    const fd = new FormData();
    fd.append('date_from', document.getElementById('certFrom').value);
    fd.append('date_to', document.getElementById('certTo').value);
    fd.append('days', document.getElementById('certDays').value);
    fd.append('doctor_name', document.getElementById('certDoctor').value.trim());
    fd.append('crm', document.getElementById('certCRM').value.trim());
    fd.append('description', document.getElementById('certDesc').value.trim());
    const file = document.getElementById('certFile').files[0];
    if (file) fd.append('file', file);
    try {
      await apiForm('/api/certificates', fd);
      showToast('Atestado enviado');
      close();
      renderMyCertificates();
    } catch (err) { showToast(err.message); }
  });
}

// ─── My Timesheet ───
async function renderMyTimesheet() {
  const content = document.getElementById('content');
  const now = new Date();
  content.innerHTML = `
    <h2 class="section-title">Folha de Ponto</h2>
    <div class="filter-bar">
      <label style="font-size:13px;font-weight:500">Mês:</label>
      <select id="tsMonth">${Array.from({ length: 12 }, (_, i) => `<option value="${i}" ${i === now.getMonth() ? 'selected' : ''}>${getMonthName(i)}</option>`).join('')}</select>
      <select id="tsYear">${[now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1].map(y => `<option value="${y}" ${y === now.getFullYear() ? 'selected' : ''}>${y}</option>`).join('')}</select>
    </div>
    <div id="tsContent"><div class="loading">Carregando...</div></div>`;

  async function refresh() {
    const m = +document.getElementById('tsMonth').value;
    const y = +document.getElementById('tsYear').value;
    const start = `${y}-${String(m + 1).padStart(2, '0')}-01`;
    const end = formatDate(new Date(y, m + 1, 0));
    const [recData, sigData] = await Promise.all([
      api('GET', `/api/my-records?date_from=${start}&date_to=${end}`),
      api('GET', `/api/timesheet/signature?month=${m + 1}&year=${y}`)
    ]);
    const records = recData.records;
    records.sort((a, b) => a.date < b.date ? -1 : 1);
    const signature = sigData.signature;
    const dailyExp = (state.user.weekly_hours || 44) / 5 * 60;
    let totalMins = 0, totalExp = 0;
    const container = document.getElementById('tsContent');

    let rows = '';
    records.forEach(r => {
      const mins = calcMinutes(r.entry, r.break_start, r.break_end, r.exit_time);
      if (mins != null) { totalMins += mins; totalExp += dailyExp; }
      rows += `<tr>
        <td>${formatDateBR(r.date)}</td><td>${getDayOfWeek(r.date)}</td>
        <td class="mono">${r.entry || '-'}</td><td class="mono">${r.break_start || '-'}</td>
        <td class="mono">${r.break_end || '-'}</td><td class="mono">${r.exit_time || '-'}</td>
        <td class="mono">${minutesToStr(mins)}</td>
      </tr>`;
    });
    const bal = totalMins - totalExp;

    let signSection = '';
    if (signature) {
      signSection = `<div class="alert alert-success">
        <strong>Folha assinada</strong> em ${formatDateTimeBR(signature.signed_at)}
      </div>`;
    } else {
      signSection = `<div class="sign-section">
        <p style="font-size:14px;margin-bottom:12px">Ao assinar, você confirma que os registros acima estão corretos para <strong>${getMonthName(m)} de ${y}</strong>.</p>
        <button class="btn btn-primary" id="signBtn">Assinar Folha de Ponto</button>
      </div>`;
    }

    container.innerHTML = `
      <div class="timesheet-header">
        <h3>Folha de Ponto — ${getMonthName(m)} de ${y}</h3>
        <p>${esc(state.user.name)} &middot; ${state.user.weekly_hours || 44}h semanais</p>
      </div>
      ${records.length ? `<div class="table-container" style="margin-bottom:16px"><table>
        <thead><tr><th>Data</th><th>Dia</th><th>Entrada</th><th>Int. Início</th><th>Int. Fim</th><th>Saída</th><th>Total</th></tr></thead>
        <tbody>${rows}</tbody>
        <tfoot><tr><td colspan="6" style="text-align:right;font-weight:600">Total:</td><td class="mono" style="font-weight:600">${minutesToStr(totalMins)}</td></tr>
        <tr><td colspan="6" style="text-align:right;font-weight:600">Saldo:</td><td class="mono" style="font-weight:600;color:${bal >= 0 ? 'var(--success)' : 'var(--danger)'}">${bal >= 0 ? '+' : ''}${minutesToStr(bal)}</td></tr></tfoot>
      </table></div>` : '<div class="empty-state" style="margin-bottom:16px"><p>Nenhum registro neste período.</p></div>'}
      ${signSection}`;

    if (!signature && document.getElementById('signBtn')) {
      document.getElementById('signBtn').addEventListener('click', async () => {
        if (!confirm(`Deseja assinar a folha de ponto de ${getMonthName(m)} de ${y}? Esta ação não pode ser desfeita.`)) return;
        try {
          await api('POST', '/api/timesheet/sign', { month: m + 1, year: y });
          showToast('Folha assinada');
          refresh();
        } catch (err) { showToast(err.message); }
      });
    }
  }
  document.getElementById('tsMonth').addEventListener('change', refresh);
  document.getElementById('tsYear').addEventListener('change', refresh);
  refresh();
}

// ─── Admin Views ───
function renderAdminView() {
  if (state.view === 'dashboard') renderAdminDashboard();
  else if (state.view === 'employees') renderAdminEmployees();
  else if (state.view === 'records') renderAdminRecords();
  else if (state.view === 'reports') renderAdminReports();
  else if (state.view === 'on_call') renderAdminOnCall();
  else if (state.view === 'closing') renderAdminClosing();
  else if (state.view === 'geofences') renderAdminGeofences();
  else if (state.view === 'clock_logs') renderAdminClockLogs();
  else if (state.view === 'admin_corrections') renderAdminCorrections();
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
            <div class="form-row">
              <div class="form-group"><label>CH Semanal</label><input type="number" id="empHours" value="${emp ? emp.weekly_hours : 44}" min="1" max="60" required></div>
              <div class="form-group"><label>Hora entrada esperada</label><input type="time" id="empEntryTime" value="${emp ? emp.expected_entry_time || '08:00' : '08:00'}" required></div>
            </div>
            <div class="form-row">
              <div class="form-group"><label>Situação</label><select id="empActive"><option value="1" ${!emp || emp.active ? 'selected' : ''}>Ativo</option><option value="0" ${emp && !emp.active ? 'selected' : ''}>Inativo</option></select></div>
              <div class="form-group"><label>Geolocalização</label><select id="empGeoReq"><option value="0" ${!emp || !emp.geo_required ? 'selected' : ''}>Opcional</option><option value="1" ${emp && emp.geo_required ? 'selected' : ''}>Obrigatória</option></select></div>
            </div>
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
      expected_entry_time: document.getElementById('empEntryTime').value,
      active: +document.getElementById('empActive').value,
      geo_required: +document.getElementById('empGeoReq').value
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

// ─── Admin: Dashboard ───
async function renderAdminDashboard() {
  const content = document.getElementById('content');
  content.innerHTML = '<div class="loading">Carregando dashboard...</div>';
  try {
    const data = await api('GET', '/api/dashboard');
    const t = data.totals;
    const statusMap = { working: ['Trabalhando', 'badge-success'], break: ['Intervalo', 'badge-warning'], done: ['Encerrado', 'badge-info'], absent: ['Ausente', 'badge-danger'] };

    let empRows = data.employees.map(e => {
      const [sLabel, sCls] = statusMap[e.today_status] || ['?', 'badge-info'];
      return `<tr>
        <td><strong>${esc(e.name)}</strong></td>
        <td><span class="badge ${sCls}">${sLabel}</span></td>
        <td class="mono">${e.entry || '-'}</td>
        <td class="mono">${minutesToStr(e.month_worked)}</td>
        <td class="mono" style="color:${e.month_overtime > 0 ? 'var(--success)' : 'inherit'}">${minutesToStr(e.month_overtime)}</td>
        <td class="mono" style="color:${e.hour_bank >= 0 ? 'var(--success)' : 'var(--danger)'}">${e.hour_bank >= 0 ? '+' : ''}${minutesToStr(e.hour_bank)}</td>
        <td style="color:${e.late_days > 0 ? 'var(--danger)' : 'inherit'}">${e.late_days}</td>
        <td style="color:${e.absences > 0 ? 'var(--danger)' : 'inherit'}">${e.absences}</td>
      </tr>`;
    }).join('');

    content.innerHTML = `
      <h2 class="section-title">Dashboard — ${formatDateBR(data.date)}</h2>
      <div class="cards-grid" style="margin-bottom:24px">
        <div class="stat-card"><div class="stat-card-label">Trabalhando</div><div class="stat-card-value" style="color:var(--success)">${t.present}</div></div>
        <div class="stat-card"><div class="stat-card-label">Em intervalo</div><div class="stat-card-value" style="color:var(--warning)">${t.on_break}</div></div>
        <div class="stat-card"><div class="stat-card-label">Encerrados</div><div class="stat-card-value" style="color:var(--accent)">${t.done}</div></div>
        <div class="stat-card"><div class="stat-card-label">Ausentes</div><div class="stat-card-value" style="color:var(--danger)">${t.absent}</div></div>
      </div>
      <h3 style="font-size:15px;font-weight:600;margin-bottom:12px">Resumo do Mês (${getMonthName(data.month - 1)} ${data.year})</h3>
      ${data.employees.length ? `<div class="table-container"><table>
        <thead><tr><th>Funcionário</th><th>Hoje</th><th>Entrada</th><th>Trabalhado</th><th>H. Extras</th><th>Banco</th><th>Atrasos</th><th>Faltas</th></tr></thead>
        <tbody>${empRows}</tbody>
      </table></div>` : '<div class="empty-state"><p>Nenhum funcionário ativo.</p></div>'}`;
  } catch (err) { content.innerHTML = `<div class="alert alert-danger">${esc(err.message)}</div>`; }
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
    const data = await api('GET', `/api/reports?employee_id=${empId}&month=${m + 1}&year=${y}`);
    lastData = data;
    const { employee: emp, summary: s, records, closing } = data;
    let rows = records.map(r => `<tr ${r.is_late ? 'style="background:rgba(239,68,68,0.06)"' : ''}>
      <td>${formatDateBR(r.date)}</td><td>${getDayOfWeek(r.date)}</td>
      <td class="mono">${r.entry || '-'}</td><td class="mono">${r.break_start || '-'}</td>
      <td class="mono">${r.break_end || '-'}</td><td class="mono">${r.exit_time || '-'}</td>
      <td class="mono">${minutesToStr(r.total_minutes)}</td>
      <td>${r.balance != null ? `<span class="badge ${r.balance >= 0 ? 'badge-success' : 'badge-danger'}">${r.balance >= 0 ? '+' : ''}${minutesToStr(r.balance)}</span>` : '-'}</td>
      <td>${r.is_late ? `<span class="badge badge-danger">${minutesToStr(r.late_minutes)}</span>` : '-'}</td>
    </tr>`).join('');
    const closingBadge = closing ? (closing.status === 'closed' ? '<span class="badge badge-success">Fechado</span>' : '<span class="badge badge-warning">Aberto</span>') : '<span class="badge badge-info">Sem fechamento</span>';
    document.getElementById('rptContent').innerHTML = `
      <div style="background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);padding:24px;margin-bottom:16px">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:4px">
          <h3 style="margin:0">Relatório de ${getMonthName(m)} ${y}</h3>
          ${closingBadge}
        </div>
        <p style="color:var(--text-secondary);font-size:14px;margin-bottom:20px">${esc(emp.name)} &middot; ${emp.weekly_hours}h semanais &middot; Entrada esperada: ${emp.expected_entry_time || '08:00'}</p>
        <div class="cards-grid">
          <div class="stat-card"><div class="stat-card-label">Dias trabalhados</div><div class="stat-card-value">${s.days_worked}<span class="stat-card-sub">/ ${s.business_days} úteis</span></div></div>
          <div class="stat-card"><div class="stat-card-label">Total trabalhado</div><div class="stat-card-value">${minutesToStr(s.total_minutes)}</div></div>
          <div class="stat-card"><div class="stat-card-label">Horas extras</div><div class="stat-card-value" style="color:var(--success)">${minutesToStr(s.overtime)}</div></div>
          <div class="stat-card"><div class="stat-card-label">Banco de horas</div><div class="stat-card-value" style="color:${s.hour_bank_balance >= 0 ? 'var(--success)' : 'var(--danger)'}">${s.hour_bank_balance >= 0 ? '+' : ''}${minutesToStr(s.hour_bank_balance)}</div><div class="stat-card-sub">anterior: ${s.prev_balance >= 0 ? '+' : ''}${minutesToStr(s.prev_balance)}</div></div>
          <div class="stat-card"><div class="stat-card-label">Atrasos</div><div class="stat-card-value" style="color:${s.late_days > 0 ? 'var(--danger)' : 'var(--success)'}">${s.late_days}</div><div class="stat-card-sub">${minutesToStr(s.late_minutes)} total</div></div>
          <div class="stat-card"><div class="stat-card-label">Faltas</div><div class="stat-card-value" style="color:${s.absences > 0 ? 'var(--danger)' : 'var(--success)'}">${s.absences}</div><div class="stat-card-sub">${s.justified_absences} justificada${s.justified_absences !== 1 ? 's' : ''}</div></div>
          <div class="stat-card"><div class="stat-card-label">Sobreaviso</div><div class="stat-card-value">${s.on_call_hours}h</div><div class="stat-card-sub">${s.on_call_entries} registro${s.on_call_entries !== 1 ? 's' : ''}</div></div>
          <div class="stat-card"><div class="stat-card-label">Saldo do mês</div><div class="stat-card-value" style="color:${s.balance >= 0 ? 'var(--success)' : 'var(--danger)'}">${s.balance >= 0 ? '+' : ''}${minutesToStr(s.balance)}</div></div>
        </div>
      </div>
      ${records.length ? `<div class="table-container"><table>
        <thead><tr><th>Data</th><th>Dia</th><th>Entrada</th><th>Int. Início</th><th>Int. Fim</th><th>Saída</th><th>Total</th><th>Saldo</th><th>Atraso</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>` : '<div class="empty-state"><p>Nenhum registro neste período.</p></div>'}`;
    document.getElementById('exportCsv').style.display = '';
  });

  document.getElementById('exportCsv').addEventListener('click', () => {
    if (!lastData) return;
    const { employee: emp, summary: s, records } = lastData;
    let csv = '\uFEFFData,Dia,Entrada,Int. Inicio,Int. Fim,Saida,Total (min),Saldo (min),Atraso (min)\n';
    records.forEach(r => {
      csv += `${r.date},${getDayOfWeek(r.date)},${r.entry || ''},${r.break_start || ''},${r.break_end || ''},${r.exit_time || ''},${r.total_minutes != null ? r.total_minutes : ''},${r.balance != null ? r.balance : ''},${r.is_late ? r.late_minutes : ''}\n`;
    });
    csv += `\nResumo\nDias trabalhados,${s.days_worked}\nHoras extras (min),${s.overtime}\nBanco de horas (min),${s.hour_bank_balance}\nAtrasos,${s.late_days}\nFaltas,${s.absences}\nFaltas justificadas,${s.justified_absences}\nSobreaviso (h),${s.on_call_hours}\n`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `ponto_${emp.name.replace(/\s+/g, '_')}_${lastData.summary.month || ''}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
    showToast('CSV exportado');
  });
}

// ─── Admin: On-Call (Sobreaviso) ───
async function renderAdminOnCall() {
  const content = document.getElementById('content');
  content.innerHTML = '<div class="loading">Carregando...</div>';
  const now = new Date();
  const { employees } = await api('GET', '/api/employees');
  const active = employees.filter(e => e.active && e.role !== 'admin');

  content.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:20px;flex-wrap:wrap;gap:12px">
      <h2 class="section-title" style="margin:0">Sobreaviso</h2>
      <button class="btn btn-primary btn-sm" id="addOnCallBtn">+ Novo Sobreaviso</button>
    </div>
    <div class="filter-bar">
      <select id="ocEmp"><option value="">Todos os funcionários</option>${active.map(e => `<option value="${e.id}">${esc(e.name)}</option>`).join('')}</select>
      <input type="date" id="ocFrom" value="${formatDate(new Date(now.getFullYear(), now.getMonth(), 1))}">
      <input type="date" id="ocTo" value="${formatDate(now)}">
    </div>
    <div id="ocTable"><div class="loading">Carregando...</div></div>`;

  async function refresh() {
    const empId = document.getElementById('ocEmp').value;
    const from = document.getElementById('ocFrom').value;
    const to = document.getElementById('ocTo').value;
    let url = `/api/on-call?date_from=${from}&date_to=${to}`;
    if (empId) url += `&employee_id=${empId}`;
    const { entries } = await api('GET', url);
    const container = document.getElementById('ocTable');
    if (!entries.length) { container.innerHTML = '<div class="empty-state"><p>Nenhum registro de sobreaviso.</p></div>'; return; }
    let rows = entries.map(e => `<tr>
      <td>${esc(e.employee_name)}</td>
      <td>${formatDateBR(e.date)}</td>
      <td class="mono">${e.start_time} - ${e.end_time}</td>
      <td>${e.called_in ? '<span class="badge badge-warning">Sim</span>' : '<span class="badge badge-success">Não</span>'}</td>
      <td class="mono">${e.called_in && e.called_start ? `${e.called_start} - ${e.called_end || '?'}` : '-'}</td>
      <td>${e.notes ? esc(e.notes) : '-'}</td>
      <td>
        <button class="btn btn-ghost btn-sm" data-editoc="${e.id}">Editar</button>
        <button class="btn btn-ghost btn-sm" style="color:var(--danger)" data-deloc="${e.id}">Excluir</button>
      </td>
    </tr>`).join('');
    container.innerHTML = `<div class="table-container"><table>
      <thead><tr><th>Funcionário</th><th>Data</th><th>Período</th><th>Acionado</th><th>Horário Acion.</th><th>Obs</th><th>Ações</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>`;
    container.querySelectorAll('[data-editoc]').forEach(btn => btn.addEventListener('click', () => showOnCallModal(+btn.dataset.editoc, active, refresh)));
    container.querySelectorAll('[data-deloc]').forEach(btn => btn.addEventListener('click', async () => {
      if (!confirm('Excluir este registro de sobreaviso?')) return;
      await api('DELETE', `/api/on-call/${btn.dataset.deloc}`);
      showToast('Registro excluído');
      refresh();
    }));
  }
  document.getElementById('ocEmp').addEventListener('change', refresh);
  document.getElementById('ocFrom').addEventListener('change', refresh);
  document.getElementById('ocTo').addEventListener('change', refresh);
  document.getElementById('addOnCallBtn').addEventListener('click', () => showOnCallModal(null, active, refresh));
  refresh();
}

async function showOnCallModal(id, employees, onSave) {
  let entry = null;
  if (id) {
    const { entries } = await api('GET', '/api/on-call?date_from=2000-01-01&date_to=2099-12-31');
    entry = entries.find(e => e.id === id);
  }
  const modal = document.getElementById('modal');
  modal.innerHTML = `
    <div class="modal-overlay" id="ocOverlay">
      <div class="modal">
        <div class="modal-header"><h3>${entry ? 'Editar Sobreaviso' : 'Novo Sobreaviso'}</h3><button class="btn btn-ghost btn-sm" id="closeOcModal">&times;</button></div>
        <form id="ocForm">
          <div class="modal-body">
            <div class="form-group"><label>Funcionário</label><select id="ocFormEmp" ${entry ? 'disabled' : ''} required>${employees.map(e => `<option value="${e.id}" ${entry && entry.employee_id === e.id ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}</select></div>
            <div class="form-group"><label>Data</label><input type="date" id="ocFormDate" value="${entry ? entry.date : formatDate(new Date())}" required></div>
            <div class="form-row">
              <div class="form-group"><label>Início</label><input type="time" id="ocFormStart" value="${entry ? entry.start_time : '18:00'}" required></div>
              <div class="form-group"><label>Fim</label><input type="time" id="ocFormEnd" value="${entry ? entry.end_time : '08:00'}" required></div>
            </div>
            <div class="form-group"><label><input type="checkbox" id="ocFormCalled" ${entry && entry.called_in ? 'checked' : ''}> Foi acionado</label></div>
            <div id="calledFields" style="display:${entry && entry.called_in ? 'block' : 'none'}">
              <div class="form-row">
                <div class="form-group"><label>Acion. Início</label><input type="time" id="ocFormCalledStart" value="${entry ? entry.called_start || '' : ''}"></div>
                <div class="form-group"><label>Acion. Fim</label><input type="time" id="ocFormCalledEnd" value="${entry ? entry.called_end || '' : ''}"></div>
              </div>
            </div>
            <div class="form-group"><label>Observações</label><input type="text" id="ocFormNotes" value="${entry ? esc(entry.notes || '') : ''}" placeholder="Opcional"></div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary btn-sm" id="cancelOcModal">Cancelar</button>
            <button type="submit" class="btn btn-primary btn-sm">${entry ? 'Salvar' : 'Adicionar'}</button>
          </div>
        </form>
      </div>
    </div>`;
  const close = () => { modal.innerHTML = ''; };
  document.getElementById('closeOcModal').addEventListener('click', close);
  document.getElementById('cancelOcModal').addEventListener('click', close);
  document.getElementById('ocOverlay').addEventListener('click', e => { if (e.target.id === 'ocOverlay') close(); });
  document.getElementById('ocFormCalled').addEventListener('change', e => {
    document.getElementById('calledFields').style.display = e.target.checked ? 'block' : 'none';
  });
  document.getElementById('ocForm').addEventListener('submit', async e => {
    e.preventDefault();
    const data = {
      employee_id: entry ? entry.employee_id : +document.getElementById('ocFormEmp').value,
      date: document.getElementById('ocFormDate').value,
      start_time: document.getElementById('ocFormStart').value,
      end_time: document.getElementById('ocFormEnd').value,
      called_in: document.getElementById('ocFormCalled').checked,
      called_start: document.getElementById('ocFormCalledStart').value || null,
      called_end: document.getElementById('ocFormCalledEnd').value || null,
      notes: document.getElementById('ocFormNotes').value.trim() || null
    };
    try {
      if (entry) { await api('PUT', `/api/on-call/${entry.id}`, data); showToast('Sobreaviso atualizado'); }
      else { await api('POST', '/api/on-call', data); showToast('Sobreaviso adicionado'); }
      close(); if (onSave) onSave();
    } catch (err) { showToast(err.message); }
  });
}

// ─── Admin: Monthly Closing (Fechamento) ───
async function renderAdminClosing() {
  const content = document.getElementById('content');
  const now = new Date();
  const prevMonth = now.getMonth() === 0 ? 11 : now.getMonth() - 1;
  const prevYear = now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear();

  content.innerHTML = `
    <h2 class="section-title">Fechamento Mensal</h2>
    <div class="filter-bar">
      <select id="clMonth">${Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}" ${(i) === prevMonth ? 'selected' : ''}>${getMonthName(i)}</option>`).join('')}</select>
      <select id="clYear">${[now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1].map(y => `<option value="${y}" ${y === prevYear ? 'selected' : ''}>${y}</option>`).join('')}</select>
      <button class="btn btn-primary btn-sm" id="loadClosing">Consultar</button>
      <button class="btn btn-success btn-sm" id="closeAllBtn">Fechar Todos</button>
    </div>
    <div id="clContent"><div class="loading">Carregando...</div></div>`;

  async function refresh() {
    const m = +document.getElementById('clMonth').value;
    const y = +document.getElementById('clYear').value;
    const container = document.getElementById('clContent');
    container.innerHTML = '<div class="loading">Carregando...</div>';

    const [empData, closingData] = await Promise.all([
      api('GET', '/api/employees'),
      api('GET', `/api/closings?month=${m}&year=${y}`)
    ]);
    const employees = empData.employees.filter(e => e.active && e.role !== 'admin');
    const closingMap = {};
    for (const c of closingData.closings) closingMap[c.employee_id] = c;

    const summaries = [];
    for (const emp of employees) {
      try {
        const rpt = await api('GET', `/api/reports?employee_id=${emp.id}&month=${m}&year=${y}`);
        summaries.push({ emp, summary: rpt.summary, closing: closingMap[emp.id] || null });
      } catch { summaries.push({ emp, summary: null, closing: closingMap[emp.id] || null }); }
    }

    if (!summaries.length) { container.innerHTML = '<div class="empty-state"><p>Nenhum funcionário ativo.</p></div>'; return; }

    let rows = summaries.map(({ emp, summary: s, closing: cl }) => {
      const isClosed = cl && cl.status === 'closed';
      return `<tr>
        <td><strong>${esc(emp.name)}</strong></td>
        <td class="mono">${s ? minutesToStr(s.total_minutes) : '-'}</td>
        <td class="mono">${s ? minutesToStr(s.total_expected) : '-'}</td>
        <td class="mono" style="color:${s && s.overtime > 0 ? 'var(--success)' : 'inherit'}">${s ? minutesToStr(s.overtime) : '-'}</td>
        <td class="mono" style="color:${s && s.hour_bank_balance >= 0 ? 'var(--success)' : 'var(--danger)'}">${s ? (s.hour_bank_balance >= 0 ? '+' : '') + minutesToStr(s.hour_bank_balance) : '-'}</td>
        <td>${s ? s.late_days : '-'}</td>
        <td>${s ? s.absences : '-'}</td>
        <td>${isClosed ? '<span class="badge badge-success">Fechado</span>' : '<span class="badge badge-warning">Aberto</span>'}</td>
        <td>
          ${!isClosed ? `<button class="btn btn-success btn-sm" data-close-emp="${emp.id}">Fechar</button>` : `<button class="btn btn-ghost btn-sm" data-reopen-emp="${emp.id}">Reabrir</button>`}
        </td>
      </tr>`;
    }).join('');

    const totalClosed = summaries.filter(s => s.closing && s.closing.status === 'closed').length;
    container.innerHTML = `
      <p style="font-size:14px;margin-bottom:16px"><strong>${totalClosed}</strong> de <strong>${summaries.length}</strong> funcionários com mês fechado.</p>
      <div class="table-container"><table>
        <thead><tr><th>Funcionário</th><th>Trabalhado</th><th>Esperado</th><th>H. Extras</th><th>Banco</th><th>Atrasos</th><th>Faltas</th><th>Status</th><th>Ação</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>`;

    container.querySelectorAll('[data-close-emp]').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!confirm(`Fechar o mês para este funcionário?`)) return;
        await api('POST', '/api/closings', { employee_id: +btn.dataset.closeEmp, month: m, year: y });
        showToast('Mês fechado');
        refresh();
      });
    });
    container.querySelectorAll('[data-reopen-emp]').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!confirm('Reabrir o mês para este funcionário?')) return;
        await api('POST', '/api/closings/reopen', { employee_id: +btn.dataset.reopenEmp, month: m, year: y });
        showToast('Mês reaberto');
        refresh();
      });
    });
  }

  document.getElementById('loadClosing').addEventListener('click', refresh);
  document.getElementById('closeAllBtn').addEventListener('click', async () => {
    const m = +document.getElementById('clMonth').value;
    const y = +document.getElementById('clYear').value;
    if (!confirm(`Fechar o mês de ${getMonthName(m - 1)} ${y} para TODOS os funcionários?`)) return;
    await api('POST', '/api/closings/close-all', { month: m, year: y });
    showToast('Mês fechado para todos');
    refresh();
  });
  refresh();
}

// ─── Admin: Corrections & Certificates ───
async function renderAdminCorrections() {
  const content = document.getElementById('content');
  content.innerHTML = `
    <h2 class="section-title">Solicitações</h2>
    <div class="tab-bar">
      <button class="tab-btn active" data-tab="corrections">Correções de Batida</button>
      <button class="tab-btn" data-tab="certificates">Atestados Médicos</button>
      <button class="tab-btn" data-tab="signatures">Assinaturas de Folha</button>
    </div>
    <div id="tabContent"><div class="loading">Carregando...</div></div>`;

  let currentTab = 'corrections';
  content.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      content.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentTab = btn.dataset.tab;
      loadTab();
    });
  });

  async function loadTab() {
    const container = document.getElementById('tabContent');
    container.innerHTML = '<div class="loading">Carregando...</div>';
    if (currentTab === 'corrections') await loadCorrectionsTab(container);
    else if (currentTab === 'certificates') await loadCertificatesTab(container);
    else await loadSignaturesTab(container);
  }

  async function loadCorrectionsTab(container) {
    const { corrections } = await api('GET', '/api/corrections');
    if (!corrections.length) { container.innerHTML = '<div class="empty-state"><p>Nenhuma solicitação de correção.</p></div>'; return; }
    const pending = corrections.filter(c => c.status === 'pending');
    const resolved = corrections.filter(c => c.status !== 'pending');
    let html = '';
    if (pending.length) {
      html += '<h3 style="font-size:15px;font-weight:600;margin-bottom:12px;color:var(--warning)">Pendentes</h3>';
      html += renderCorrectionCards(pending, true);
    }
    if (resolved.length) {
      html += `<h3 style="font-size:15px;font-weight:600;margin:20px 0 12px;color:var(--text-secondary)">Resolvidas</h3>`;
      html += renderCorrectionCards(resolved, false);
    }
    container.innerHTML = html;
    container.querySelectorAll('[data-approve-corr]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const notes = container.querySelector(`#corrNotes${btn.dataset.approveCorr}`).value.trim();
        await api('PUT', `/api/corrections/${btn.dataset.approveCorr}`, { status: 'approved', admin_notes: notes });
        showToast('Correção aprovada');
        loadTab();
      });
    });
    container.querySelectorAll('[data-reject-corr]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const notes = container.querySelector(`#corrNotes${btn.dataset.rejectCorr}`).value.trim();
        if (!notes) { showToast('Informe o motivo da rejeição'); return; }
        await api('PUT', `/api/corrections/${btn.dataset.rejectCorr}`, { status: 'rejected', admin_notes: notes });
        showToast('Correção rejeitada');
        loadTab();
      });
    });
  }

  function renderCorrectionCards(list, showActions) {
    return list.map(c => `
      <div class="request-card">
        <div class="request-card-header">
          <div><strong>${esc(c.employee_name)}</strong> &middot; ${formatDateBR(c.date)}</div>
          ${statusBadge(c.status)}
        </div>
        <div class="request-card-body">
          <p><strong>${fieldLabels[c.field] || c.field}:</strong> <span class="mono">${c.old_value || '-'}</span> → <span class="mono">${c.new_value}</span></p>
          <p style="color:var(--text-secondary);font-size:13px"><strong>Motivo:</strong> ${esc(c.reason)}</p>
          ${c.admin_notes ? `<p style="font-size:13px"><strong>Obs. admin:</strong> ${esc(c.admin_notes)}</p>` : ''}
          <p style="font-size:12px;color:var(--text-secondary)">Enviado em ${formatDateTimeBR(c.created_at)}</p>
        </div>
        ${showActions ? `<div class="request-card-actions">
          <input type="text" id="corrNotes${c.id}" placeholder="Observação (opcional para aprovar)" style="flex:1;padding:8px 12px;border:1px solid var(--border);border-radius:var(--radius-sm);font-family:var(--font);font-size:13px;background:var(--bg);color:var(--text)">
          <button class="btn btn-success btn-sm" data-approve-corr="${c.id}">Aprovar</button>
          <button class="btn btn-danger btn-sm" data-reject-corr="${c.id}">Rejeitar</button>
        </div>` : ''}
      </div>
    `).join('');
  }

  async function loadCertificatesTab(container) {
    const { certificates } = await api('GET', '/api/certificates');
    if (!certificates.length) { container.innerHTML = '<div class="empty-state"><p>Nenhum atestado médico enviado.</p></div>'; return; }
    const pending = certificates.filter(c => c.status === 'pending');
    const resolved = certificates.filter(c => c.status !== 'pending');
    let html = '';
    if (pending.length) {
      html += '<h3 style="font-size:15px;font-weight:600;margin-bottom:12px;color:var(--warning)">Pendentes</h3>';
      html += renderCertificateCards(pending, true);
    }
    if (resolved.length) {
      html += `<h3 style="font-size:15px;font-weight:600;margin:20px 0 12px;color:var(--text-secondary)">Resolvidos</h3>`;
      html += renderCertificateCards(resolved, false);
    }
    container.innerHTML = html;
    container.querySelectorAll('[data-approve-cert]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const notes = container.querySelector(`#certNotes${btn.dataset.approveCert}`).value.trim();
        await api('PUT', `/api/certificates/${btn.dataset.approveCert}`, { status: 'approved', admin_notes: notes });
        showToast('Atestado aprovado');
        loadTab();
      });
    });
    container.querySelectorAll('[data-reject-cert]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const notes = container.querySelector(`#certNotes${btn.dataset.rejectCert}`).value.trim();
        if (!notes) { showToast('Informe o motivo da rejeição'); return; }
        await api('PUT', `/api/certificates/${btn.dataset.rejectCert}`, { status: 'rejected', admin_notes: notes });
        showToast('Atestado rejeitado');
        loadTab();
      });
    });
  }

  function renderCertificateCards(list, showActions) {
    return list.map(c => `
      <div class="request-card">
        <div class="request-card-header">
          <div><strong>${esc(c.employee_name)}</strong> &middot; ${c.days} dia${c.days > 1 ? 's' : ''}</div>
          ${statusBadge(c.status)}
        </div>
        <div class="request-card-body">
          <p><strong>Período:</strong> ${formatDateBR(c.date_from)} a ${formatDateBR(c.date_to)}</p>
          ${c.doctor_name ? `<p><strong>Médico:</strong> ${esc(c.doctor_name)} ${c.crm ? `(${esc(c.crm)})` : ''}</p>` : ''}
          ${c.description ? `<p style="font-size:13px">${esc(c.description)}</p>` : ''}
          ${c.file_name ? `<p><a href="/uploads/${esc(c.file_path)}" target="_blank" class="link">📎 ${esc(c.file_name)}</a></p>` : ''}
          ${c.admin_notes ? `<p style="font-size:13px"><strong>Obs. admin:</strong> ${esc(c.admin_notes)}</p>` : ''}
          <p style="font-size:12px;color:var(--text-secondary)">Enviado em ${formatDateTimeBR(c.created_at)}</p>
        </div>
        ${showActions ? `<div class="request-card-actions">
          <input type="text" id="certNotes${c.id}" placeholder="Observação (opcional para aprovar)" style="flex:1;padding:8px 12px;border:1px solid var(--border);border-radius:var(--radius-sm);font-family:var(--font);font-size:13px;background:var(--bg);color:var(--text)">
          <button class="btn btn-success btn-sm" data-approve-cert="${c.id}">Aprovar</button>
          <button class="btn btn-danger btn-sm" data-reject-cert="${c.id}">Rejeitar</button>
        </div>` : ''}
      </div>
    `).join('');
  }

  async function loadSignaturesTab(container) {
    const now = new Date();
    container.innerHTML = `
      <div class="filter-bar" style="margin-bottom:16px">
        <select id="sigMonth">${Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}" ${(i + 1) === (now.getMonth() + 1) ? 'selected' : ''}>${getMonthName(i)}</option>`).join('')}</select>
        <select id="sigYear">${[now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1].map(y => `<option value="${y}" ${y === now.getFullYear() ? 'selected' : ''}>${y}</option>`).join('')}</select>
        <button class="btn btn-primary btn-sm" id="loadSigs">Consultar</button>
      </div>
      <div id="sigResults"></div>`;

    document.getElementById('loadSigs').addEventListener('click', loadSigs);
    async function loadSigs() {
      const m = document.getElementById('sigMonth').value;
      const y = document.getElementById('sigYear').value;
      const [sigData, empData] = await Promise.all([
        api('GET', `/api/timesheet/signatures?month=${m}&year=${y}`),
        api('GET', '/api/employees')
      ]);
      const signed = new Set(sigData.signatures.map(s => s.employee_id));
      const activeEmps = empData.employees.filter(e => e.active && e.role !== 'admin');
      const sigResults = document.getElementById('sigResults');
      if (!activeEmps.length) { sigResults.innerHTML = '<div class="empty-state"><p>Nenhum funcionário ativo.</p></div>'; return; }
      let rows = activeEmps.map(e => {
        const sig = sigData.signatures.find(s => s.employee_id === e.id);
        return `<tr>
          <td>${esc(e.name)}</td>
          <td>${sig ? `<span class="badge badge-success">Assinada</span>` : `<span class="badge badge-warning">Pendente</span>`}</td>
          <td>${sig ? formatDateTimeBR(sig.signed_at) : '-'}</td>
        </tr>`;
      }).join('');
      const signedCount = activeEmps.filter(e => signed.has(e.id)).length;
      sigResults.innerHTML = `
        <p style="font-size:14px;margin-bottom:12px"><strong>${signedCount}</strong> de <strong>${activeEmps.length}</strong> funcionários assinaram a folha.</p>
        <div class="table-container"><table>
          <thead><tr><th>Funcionário</th><th>Status</th><th>Assinado em</th></tr></thead>
          <tbody>${rows}</tbody>
        </table></div>`;
    }
    loadSigs();
  }

  loadTab();
}

// ─── Admin: Geofences ───
async function renderAdminGeofences() {
  const content = document.getElementById('content');
  content.innerHTML = '<div class="loading">Carregando...</div>';
  const { geofences } = await api('GET', '/api/geofences');

  let rows = geofences.map(f => `<tr>
    <td><strong>${esc(f.name)}</strong></td>
    <td class="mono">${f.latitude.toFixed(6)}</td>
    <td class="mono">${f.longitude.toFixed(6)}</td>
    <td>${f.radius}m</td>
    <td>${f.active ? '<span class="badge badge-success">Ativa</span>' : '<span class="badge badge-danger">Inativa</span>'}</td>
    <td>
      <button class="btn btn-ghost btn-sm" data-toggle-fence="${f.id}" data-active="${f.active}">${f.active ? 'Desativar' : 'Ativar'}</button>
      <button class="btn btn-ghost btn-sm" style="color:var(--danger)" data-del-fence="${f.id}">Excluir</button>
    </td>
  </tr>`).join('');

  content.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:20px;flex-wrap:wrap;gap:12px">
      <h2 class="section-title" style="margin:0">Geofencing</h2>
      <button class="btn btn-primary btn-sm" id="addFenceBtn">+ Nova Cerca</button>
    </div>
    <p style="font-size:13px;color:var(--text-secondary);margin-bottom:16px">
      Defina áreas permitidas para registro de ponto. Se houver cercas ativas, funcionários só poderão bater ponto dentro do raio definido.
    </p>
    ${geofences.length ? `<div class="table-container"><table>
      <thead><tr><th>Nome</th><th>Latitude</th><th>Longitude</th><th>Raio</th><th>Status</th><th>Ações</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>` : '<div class="empty-state"><p>Nenhuma cerca cadastrada. Sem cercas, o ponto pode ser registrado de qualquer lugar.</p></div>'}
    <div style="margin-top:20px;padding:16px;background:var(--surface);border-radius:var(--radius);border:1px solid var(--border)">
      <h3 style="font-size:14px;font-weight:600;margin-bottom:8px">Como obter coordenadas</h3>
      <p style="font-size:13px;color:var(--text-secondary)">Abra o Google Maps, clique com botão direito no local desejado e copie as coordenadas (latitude, longitude). O raio define a distância máxima em metros permitida a partir do centro.</p>
    </div>`;

  document.getElementById('addFenceBtn').addEventListener('click', () => {
    const modal = document.getElementById('modal');
    modal.innerHTML = `
      <div class="modal-overlay" id="fenceOverlay">
        <div class="modal">
          <div class="modal-header"><h3>Nova Cerca Virtual</h3><button class="btn btn-ghost btn-sm" id="closeFenceModal">&times;</button></div>
          <form id="fenceForm">
            <div class="modal-body">
              <div class="form-group"><label>Nome do local</label><input type="text" id="fenceName" placeholder="Ex: Escritório Central" required></div>
              <div class="form-row">
                <div class="form-group"><label>Latitude</label><input type="number" id="fenceLat" step="any" placeholder="-23.550520" required></div>
                <div class="form-group"><label>Longitude</label><input type="number" id="fenceLng" step="any" placeholder="-46.633308" required></div>
              </div>
              <div class="form-group"><label>Raio (metros)</label><input type="number" id="fenceRadius" value="200" min="50" max="5000" required></div>
              <button type="button" class="btn btn-secondary btn-sm" id="useMyLocation" style="margin-bottom:12px">Usar minha localização atual</button>
            </div>
            <div class="modal-footer">
              <button type="button" class="btn btn-secondary btn-sm" id="cancelFence">Cancelar</button>
              <button type="submit" class="btn btn-primary btn-sm">Cadastrar</button>
            </div>
          </form>
        </div>
      </div>`;
    const close = () => { modal.innerHTML = ''; };
    document.getElementById('closeFenceModal').addEventListener('click', close);
    document.getElementById('cancelFence').addEventListener('click', close);
    document.getElementById('fenceOverlay').addEventListener('click', e => { if (e.target.id === 'fenceOverlay') close(); });
    document.getElementById('useMyLocation').addEventListener('click', async () => {
      const geo = await getGeolocation();
      if (geo.latitude) {
        document.getElementById('fenceLat').value = geo.latitude.toFixed(6);
        document.getElementById('fenceLng').value = geo.longitude.toFixed(6);
        showToast('Localização capturada');
      } else { showToast('Não foi possível obter localização'); }
    });
    document.getElementById('fenceForm').addEventListener('submit', async e => {
      e.preventDefault();
      try {
        await api('POST', '/api/geofences', {
          name: document.getElementById('fenceName').value.trim(),
          latitude: +document.getElementById('fenceLat').value,
          longitude: +document.getElementById('fenceLng').value,
          radius: +document.getElementById('fenceRadius').value
        });
        showToast('Cerca cadastrada');
        close(); renderAdminGeofences();
      } catch (err) { showToast(err.message); }
    });
  });

  content.querySelectorAll('[data-toggle-fence]').forEach(btn => {
    btn.addEventListener('click', async () => {
      await api('PUT', `/api/geofences/${btn.dataset.toggleFence}`, { active: btn.dataset.active === '1' ? 0 : 1 });
      showToast('Cerca atualizada');
      renderAdminGeofences();
    });
  });
  content.querySelectorAll('[data-del-fence]').forEach(btn => {
    btn.addEventListener('click', async () => {
      if (!confirm('Excluir esta cerca?')) return;
      await api('DELETE', `/api/geofences/${btn.dataset.delFence}`);
      showToast('Cerca excluída');
      renderAdminGeofences();
    });
  });
}

// ─── Admin: Clock Logs (Locations) ───
async function renderAdminClockLogs() {
  const content = document.getElementById('content');
  const now = new Date();
  const { employees } = await api('GET', '/api/employees');
  content.innerHTML = `
    <h2 class="section-title">Registro de Localizações</h2>
    <div class="filter-bar">
      <select id="logEmp"><option value="">Todos</option>${employees.filter(e => e.role !== 'admin').map(e => `<option value="${e.id}">${esc(e.name)}</option>`).join('')}</select>
      <input type="date" id="logFrom" value="${formatDate(new Date(now.getFullYear(), now.getMonth(), 1))}">
      <input type="date" id="logTo" value="${formatDate(now)}">
      <button class="btn btn-primary btn-sm" id="loadLogs">Consultar</button>
    </div>
    <div id="logsTable"><div class="loading">Carregando...</div></div>`;

  const actionLabels = { entry: 'Entrada', break_start: 'Início Intervalo', break_end: 'Fim Intervalo', exit: 'Saída' };

  async function refresh() {
    const empId = document.getElementById('logEmp').value;
    const from = document.getElementById('logFrom').value;
    const to = document.getElementById('logTo').value;
    let url = `/api/clock-logs?date_from=${from}&date_to=${to}`;
    if (empId) url += `&employee_id=${empId}`;
    const { logs } = await api('GET', url);
    const container = document.getElementById('logsTable');
    if (!logs.length) { container.innerHTML = '<div class="empty-state"><p>Nenhum registro de localização encontrado.</p></div>'; return; }
    let rows = logs.map(l => {
      const hasGeo = l.latitude != null;
      const mapLink = hasGeo ? `<a href="https://maps.google.com/?q=${l.latitude},${l.longitude}" target="_blank" rel="noopener" class="link" title="Abrir no mapa">${l.latitude.toFixed(5)}, ${l.longitude.toFixed(5)}</a>` : '<span style="color:var(--text-secondary)">Sem localização</span>';
      return `<tr>
        <td>${esc(l.employee_name)}</td>
        <td>${formatDateBR(l.date)}</td>
        <td class="mono">${l.time}</td>
        <td>${actionLabels[l.action] || l.action}</td>
        <td>${mapLink}</td>
        <td>${hasGeo ? `${l.accuracy}m` : '-'}</td>
      </tr>`;
    }).join('');
    container.innerHTML = `
      <p style="font-size:13px;color:var(--text-secondary);margin-bottom:12px">${logs.length} registro(s) encontrado(s). ${logs.filter(l => l.latitude).length} com localização.</p>
      <div class="table-container"><table>
        <thead><tr><th>Funcionário</th><th>Data</th><th>Hora</th><th>Ação</th><th>Localização</th><th>Precisão</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>`;
  }

  document.getElementById('loadLogs').addEventListener('click', refresh);
  document.querySelectorAll('#logEmp, #logFrom, #logTo').forEach(el => el.addEventListener('change', refresh));
  refresh();
}

// ─── PWA Install Prompt ───
let deferredInstallPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  showInstallBanner();
});

function showInstallBanner() {
  if (!deferredInstallPrompt || document.querySelector('.install-banner')) return;
  const banner = document.createElement('div');
  banner.className = 'install-banner';
  banner.innerHTML = `
    <span>Instale o Ponto Eletrônico no seu celular</span>
    <button class="btn btn-primary btn-sm" id="installBtn">Instalar</button>
    <button class="btn btn-ghost btn-sm" id="dismissInstall">&times;</button>`;
  document.body.prepend(banner);
  document.getElementById('installBtn').addEventListener('click', async () => {
    deferredInstallPrompt.prompt();
    const result = await deferredInstallPrompt.userChoice;
    if (result.outcome === 'accepted') showToast('App instalado com sucesso!');
    deferredInstallPrompt = null;
    banner.remove();
  });
  document.getElementById('dismissInstall').addEventListener('click', () => banner.remove());
}

window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  const banner = document.querySelector('.install-banner');
  if (banner) banner.remove();
  showToast('Ponto Eletrônico instalado!');
});

// ─── Boot ───
init();
