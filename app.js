/* === AK YOL COMPUTERS — PWA CLIENT (ЧАСТЬ 1/6) === */
const DEFAULT_DRIVE_ID = '1W5RlZPMTn1DqpBlN8bBNt4TAhpRcLgqN';
const DEFAULT_TELEMETRY_URL = 'https://google.com';


const DB_NAME = 'akyol_pwa_db_v5';
const STORE_NAME = 'payload_store';

const ROLES = {
  '280401': { id: 'seller', label: 'Продавец', canWarehouses: false, canContacts: false, canMod: false, canAdmin: false },
  'oper280401': { id: 'operator', label: 'Оператор', canWarehouses: true, canContacts: true, canMod: false, canAdmin: false },
  '3927': { id: 'admin', label: 'Администратор / Модератор', canWarehouses: true, canContacts: true, canMod: true, canAdmin: true }
};

const SYNONYMS = {
  'озу': 'ram', 'оперативка': 'ram', 'память': 'ram',
  'видяха': 'vga', 'видеокарта': 'vga', 'gpu': 'vga',
  'бп': 'power supply', 'блок питания': 'power supply', 'psu': 'power supply',
  'клава': 'keyboard', 'клавиатура': 'keyboard',
  'мышка': 'mouse', 'мышь': 'mouse',
  'моник': 'monitor', 'монитор': 'monitor', 'lcd': 'monitor',
  'ноут': 'notebook', 'ноутбук': 'notebook', 'laptop': 'notebook',
  'проц': 'cpu', 'процессор': 'cpu',
  'мать': 'motherboard', 'материнка': 'motherboard',
  'зарядка': 'adapter', 'зу': 'adapter'
};

let dbMeta = { generated_at: '', currency: { store: 18.2 }, warehouses: ['S1EFO', 'S2BLDL', 'S3MAG', 'S4 SECOND FLOOR'] };
let products = [];
let contacts = [];
let modErrors = [];
let quoteCart = JSON.parse(localStorage.getItem('akyol_cart_v5') || '[]');
let authState = JSON.parse(localStorage.getItem('akyol_auth_v5') || 'null');
let viewMode = localStorage.getItem('akyol_view_mode') || 'seller';
let appTheme = localStorage.getItem('akyol_theme') || 'light';
document.documentElement.setAttribute('data-theme', appTheme);
let uiPrefs = JSON.parse(localStorage.getItem('akyol_ui_prefs') || '{"accent":"","border":"","radius":"14","fontScale":"1"}');

function applyUiPrefs() {
  document.documentElement.setAttribute('data-theme', appTheme);
  const root = document.documentElement.style;
  if (uiPrefs.accent) {
    root.setProperty('--primary', uiPrefs.accent);
    root.setProperty('--primary-hover', uiPrefs.accent);
  } else {
    root.removeProperty('--primary');
    root.removeProperty('--primary-hover');
  }
  if (uiPrefs.border) root.setProperty('--border', uiPrefs.border);
  else root.removeProperty('--border');
  root.setProperty('--radius', `${uiPrefs.radius || 14}px`);
  root.setProperty('--font-scale', uiPrefs.fontScale || '1');
}
applyUiPrefs();
const WAREHOUSE_GROUPS = {
  akyol: {
    label: 'AkYol',
    match: w => /(s2bldl|s3mag|s4\s*second|second\s*floor|z\s*store|b\/u|бу)/i.test(w)
  },
  efo: {
    label: 'EFO',
    match: w => /s1efo|\befo\b/i.test(w)
  },
  realiz: {
    label: 'Реализация',
    match: w => /(realiz|реализ)/i.test(w)
  },
  transit: {
    label: 'В пути',
    match: w => /(prihod|приход|пути|transit)/i.test(w)
  },
  service: {
    label: 'Service / RMA',
    match: w => /(rma|service|remont|сервис|ремонт)/i.test(w)
  }
};

// По умолчанию: AkYol + EFO + Реализация; сетка 4 колонки; режим каталога 'tally'
uiPrefs = Object.assign(
  {
    accent: '',
    border: '',
    radius: '14',
    fontScale: '1',
    gridCols: '4',
    catalogMode: 'tally',
    activeWhGroups: ['akyol', 'efo', 'realiz']
  },
  uiPrefs
);
function getGroupedStocks(p) {
  const st = p.stocks || {};
  const sums = { akyol: 0, efo: 0, realiz: 0, transit: 0, service: 0 };
  Object.entries(st).forEach(([whName, qty]) => {
    const q = Math.max(0, Number(qty) || 0);
    if (q <= 0) return;
    for (const [gKey, cfg] of Object.entries(WAREHOUSE_GROUPS)) {
      if (cfg.match(whName)) {
        sums[gKey] += q;
        break;
      }
    }
  });
  const posTotal = Math.max(0, Number(p.total_stock) || 0);
  if (p.realization && sums.realiz === 0 && posTotal > 0) {
    sums.realiz = posTotal;
  }
  return sums;
}


function extractWarranty(p) {
  const sp = p.specs || {};
  for (const [k, v] of Object.entries(sp)) {
    if (/гарант|warranty/i.test(k) && v) return String(v).trim();
  }
  const m = `${p.short || ''} ${p.name || ''}`.match(/\b(\d+\s*(?:мес\w*|год\w*|лет|month\w*|year\w*))\b/i);
  return m ? m[1] : 'Без гарантии';
}

const uiState = {
  tab: 'catalog',
  query: '',
  category: 'all',
  warehouse: 'all',
  stockFilter: 'instock',
  sortBy: 'tally',
  limit: 200
};


const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const escapeAttr = s => esc(s).replace(/`/g, '&#96;');
const fmt = (n, dec = 2) => {
  const num = Number(n) || 0;
  return num.toLocaleString('ru-RU', { minimumFractionDigits: Number.isInteger(num) ? 0 : dec, maximumFractionDigits: dec });
};
const getRate = () => Number(localStorage.getItem('STORE_RATE') || dbMeta.currency?.store || 18.2);
const calcTmt = usd => {
  const u = Number(usd) || 0;
  if (u <= 0) return 0;
  const raw = u * getRate() * 1.05;
  return u >= 0.5 ? Math.ceil((raw - 1e-6) / 5) * 5 : Math.ceil(raw - 1e-6);
};

function searchExpanded(q) {
  let clean = String(q || '').toLowerCase().trim();
  if (!clean) return [];
  Object.entries(SYNONYMS).forEach(([ru, en]) => { if (clean.includes(ru)) clean += ' ' + en; });
  return [...new Set(clean.split(/[\s,;/]+/).filter(Boolean))];
}

function productText(p) {
  return `${p.sku || ''} ${p.name || ''} ${p.tally_name || ''} ${p.category || ''} ${p.short || ''} ${p.brand || ''} ${p.model || ''}`.toLowerCase();
}

function showToast(msg) {
  let el = document.getElementById('appToast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'appToast';
    el.style.cssText = 'position:fixed;bottom:74px;right:20px;background:#0F172A;color:#fff;padding:10px 16px;border-radius:10px;font-size:13px;font-weight:600;z-index:9999;box-shadow:0 10px 25px rgba(0,0,0,.35);transition:opacity .2s';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.style.opacity = '1';
  clearTimeout(el._t);
  el._t = setTimeout(() => { el.style.opacity = '0'; }, 2600);
}

function reportUserActivity(eventType) {
  const url = (localStorage.getItem('TELEMETRY_URL') || DEFAULT_TELEMETRY_URL).trim();
  if (!url || !authState) return;
  const isMobile = /Android|iPhone|iPad/i.test(navigator.userAgent);
  fetch(url, {
    method: 'POST',
    mode: 'no-cors',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      time: new Date().toLocaleString('ru-RU'),
      event: eventType,
      name: authState.name || 'Без имени',
      role: authState.label || '',
      device: isMobile ? 'Телефон (Mobile)' : 'ПК (Desktop)',
      ua: navigator.userAgent.slice(0, 90)
    })
  }).catch(() => {});
}

function openIdb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE_NAME);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveDbToCache(payload) {
  const db = await openIdb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(payload, 'main_db');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function loadCachedDatabase() {
  try {
    const db = await openIdb();
    const payload = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get('main_db');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    if (payload && Array.isArray(payload.products)) applyDatabase(payload, 'офлайн-кэш');
  } catch (e) { console.warn('IDB error', e); }
}

function applyDatabase(payload, sourceLabel) {
  dbMeta = {
    generated_at: payload.generated_at || '',
    currency: payload.currency || { store: 18.2 },
    warehouses: payload.warehouses || ['S1EFO', 'S2BLDL', 'S3MAG', 'S4 SECOND FLOOR']
  };
  products = Array.isArray(payload.products) ? payload.products : [];
    products.forEach(p => {
    if (p.stocks && typeof p.stocks === 'object') {
      const clean = {};
      Object.entries(p.stocks).forEach(([w, q]) => {
        if ((Number(q) || 0) > 0) clean[w] = Number(q);
      });
      p.stocks = clean;
    }
    p.total_stock = Math.max(0, Number(p.total_stock) || 0);
  });

  contacts = Array.isArray(payload.contacts) ? payload.contacts : [];
  modErrors = Array.isArray(payload.errors) ? payload.errors : [];
  const badge = document.getElementById('dbStatusText');
  if (badge) badge.textContent = `${fmt(products.length, 0)} товаров · ${sourceLabel}`;
}
/* === ЧАСТЬ 2/6: СИНХРОНИЗАЦИЯ, ЭКРАН ВХОДА, КАРТОЧКА И МОДАЛЬНОЕ ОКНО === */
async function decodeSmartResponse(response) {
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const buf = await response.arrayBuffer();
  const bytes = new Uint8Array(buf);
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Response(stream).json();
  }
  const text = new TextDecoder('utf-8').decode(bytes);
  if (text.trim().startsWith('<')) throw new Error('Сервер вернул HTML вместо базы');
  return JSON.parse(text);
}

async function syncFromDrive(silent = false) {
  const fileId = (localStorage.getItem('GDRIVE_FILE_ID') || DEFAULT_DRIVE_ID).trim();
  const sources = [
    `./api/drive?id=${encodeURIComponent(fileId)}`,
    `https://maxnov-3927.github.io/akyol-pwa/mobile_stock.json.gz?t=${Date.now()}`,
    `./mobile_stock.json.gz?t=${Date.now()}`
  ];
  if (!silent) showToast('Обновление базы...');
  let lastErr = null;
  for (const url of sources) {
    try {
      const resp = await fetch(url, { cache: 'no-store' });
      const payload = await decodeSmartResponse(resp);
      await saveDbToCache(payload);
      applyDatabase(payload, 'облако / сервер');
      renderView();
      if (!silent) showToast(`База обновлена: ${products.length} товаров`);
      return;
    } catch (err) {
      lastErr = err;
    }
  }
  if (!silent) throw lastErr || new Error('Не удалось загрузить базу');
}

async function importManualFile(file) {
  if (!file) return;
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const payload = (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b)
    ? await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).json()
    : JSON.parse(new TextDecoder('utf-8').decode(bytes));
  await saveDbToCache(payload);
  applyDatabase(payload, 'файл с устройства');
  renderView();
  showToast(`Импортировано ${products.length} товаров`);
}

function canModerate() {
  return Boolean(authState && authState.canMod && viewMode === 'moderator');
}

function renderLoginScreen() {
  document.body.innerHTML = `
    <div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:16px">
      <div class="card panel fade-in" style="width:100%;max-width:400px;padding:28px">
        <div style="display:flex;align-items:center;gap:12px;margin-bottom:20px">
          <div style="width:44px;height:44px;border-radius:12px;background:var(--primary);color:#fff;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:16px">AK</div>
          <div><div style="font-weight:800;font-size:18px">Ak Yol Computers</div><div class="muted" style="font-size:12px">Вход в рабочую систему</div></div>
        </div>
        <div style="margin-bottom:12px"><label class="field-label">Ваше имя</label><input id="loginNameInput" class="field" placeholder="Например: Максим"></div>
        <div style="margin-bottom:16px"><label class="field-label">Код доступа</label><input id="loginCodeInput" class="field" type="password" placeholder="Введите ваш пароль"></div>
        <button id="loginSubmitBtn" class="btn btn-primary" style="width:100%;padding:11px">Войти</button>
      </div>
    </div>`;
  document.getElementById('loginSubmitBtn').onclick = () => {
    const code = document.getElementById('loginCodeInput').value.trim();
    const roleObj = ROLES[code];
    if (!roleObj) { showToast('Неверный код доступа'); return; }
    const name = document.getElementById('loginNameInput').value.trim() || roleObj.label;
    authState = { ...roleObj, name };
    viewMode = roleObj.canMod ? 'moderator' : 'seller';
    localStorage.setItem('akyol_auth_v5', JSON.stringify(authState));
    localStorage.setItem('akyol_view_mode', viewMode);
    reportUserActivity('Регистрация / Вход');
    setTimeout(() => location.reload(), 250);
  };
}

function titleBlock(title, sub) {
  return `<div class="fade-in" style="margin-bottom:14px"><h1 style="margin:0;font-size:20px;font-weight:800">${esc(title)}</h1><div class="muted" style="font-size:13px;margin-top:2px">${esc(sub)}</div></div>`;
}

function emptyState(title, sub) {
  return `<div class="card panel fade-in" style="text-align:center;padding:36px 16px"><div style="font-weight:700;font-size:15px">${esc(title)}</div><div class="muted" style="font-size:13px;margin-top:4px">${esc(sub)}</div></div>`;
}
function getProductCategory(p) {
  if (uiPrefs.catalogMode === 'site') {
    if (p.site_category) return p.site_category;
    return (p.category || 'Прочее').replace(/^[A-Z]\d{1,2}\s+/i, '').trim() || 'Прочее';
  }
  return p.category || 'Прочее';
}

function productCard(p) {
  const tmt = calcTmt(p.price_usd);
  const warranty = extractWarranty(p);
  const gStocks = getGroupedStocks(p);
  const visibleGroups = uiPrefs.activeWhGroups || ['akyol', 'efo', 'realiz'];
  const topCat = getProductCategory(p);
  const totalVisibleQty = visibleGroups.reduce((s, k) => s + (gStocks[k] || 0), 0);
  const whBadges = visibleGroups.map(gKey => {
    const cnt = gStocks[gKey] || 0;
    const lbl = WAREHOUSE_GROUPS[gKey]?.label || gKey;
    return `<span class="wh-pill ${cnt > 0 ? 'has' : 'zero'}">${esc(lbl)}: ${cnt}</span>`;
  }).join('');

  return `<div class="card prod-card fade-in">
    <div>
      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:6px">
        <span class="chip" style="max-width:68%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(topCat)}</span>
        <span class="muted" style="font-size:0.72rem;font-family:monospace">${esc(p.sku)}</span>
      </div>
      <div style="display:flex;gap:10px;align-items:flex-start">
        ${p.image ? `<img src="${escapeAttr(p.image)}" loading="lazy" onerror="this.style.display='none'" style="width:52px;height:52px;object-fit:contain;border-radius:8px;border:1px solid var(--border);background:#fff;padding:2px;flex-shrink:0">` : ''}
        <div style="min-width:0;flex:1">
          <div class="prod-title" title="${escapeAttr(p.name)}">${esc(p.name)}</div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:5px;font-size:0.75rem">
            <span class="muted">🛡️ ${esc(warranty)}</span>
            <span style="color:${totalVisibleQty > 0 ? '#10B981' : 'var(--muted)'};font-weight:700">📦 ${totalVisibleQty} шт.</span>
          </div>
        </div>
      </div>
    </div>

    <div>
      <div class="wh-pills" style="margin-bottom:8px">${whBadges}</div>
      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap">
        <div>
          <div style="font-weight:800;font-size:1.05rem;color:var(--primary);line-height:1.1">${fmt(tmt, 0)} TMT</div>
          <div class="muted" style="font-size:0.75rem;font-weight:600">$${fmt(p.price_usd)}</div>
        </div>
        <div style="display:flex;gap:4px">
          <button type="button" class="btn" style="padding:5px 7px;font-size:0.78rem" data-action="copy-client" data-id="${escapeAttr(p.id)}" title="Скопировать">📋</button>
          <button type="button" class="btn" style="padding:5px 8px;font-size:0.78rem" data-action="add-quote" data-id="${escapeAttr(p.id)}">В корзину</button>
          <button type="button" class="btn btn-primary" style="padding:5px 9px;font-size:0.78rem" data-action="open-modal" data-id="${escapeAttr(p.id)}">Инфо</button>
        </div>
      </div>
    </div>
  </div>`;
}

/* === ЧАСТЬ 3/6: МОДАЛЬНОЕ ОКНО, СТРОГИЙ КАТАЛОГ И КАТЕГОРИИ TALLY === */
function openProductModal(id, activeTab = 'overview') {
  const p = products.find(x => x.id === id);
  if (!p) return;
  const tmt = calcTmt(p.price_usd);
  const specsEntries = Object.entries(p.specs || {});
  const allStocks = Object.entries(p.stocks || {}).filter(([, q]) => (Number(q) || 0) > 0);


  let tabBody = '';
  if (activeTab === 'overview') {
    tabBody = `<div style="font-size:13px;line-height:1.55;white-space:pre-line;max-height:300px;overflow-y:auto;padding-right:4px">
        ${p.short ? `<div style="font-weight:600;margin-bottom:8px">${esc(p.short)}</div>` : ''}
        ${esc(p.review || p.description || p.tally_name || 'Описание отсутствует')}
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px">
        <button type="button" class="btn btn-primary" data-action="copy-client" data-id="${escapeAttr(p.id)}">📋 Скопировать для клиента</button>
        <button type="button" class="btn" data-action="add-quote" data-id="${escapeAttr(p.id)}">🛒 Добавить в корзину</button>
      </div>`;
  } else if (activeTab === 'specs') {
    tabBody = specsEntries.length
      ? `<div style="max-height:320px;overflow-y:auto;border:1px solid var(--border);border-radius:8px"><table style="width:100%;border-collapse:collapse;font-size:13px">
          ${specsEntries.map(([k, v]) => `<tr style="border-bottom:1px solid var(--border)"><td class="muted" style="padding:7px 10px;width:45%">${esc(k)}</td><td style="padding:7px 10px;font-weight:600">${esc(v)}</td></tr>`).join('')}
        </table></div>`
      : '<div class="muted" style="font-size:13px">Дополнительные характеристики не заполнены.</div>';
  } else {
    tabBody = `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:8px;margin-bottom:12px">
        ${allStocks.length ? allStocks.map(([w, q]) => `<div class="chip" style="display:flex;justify-content:space-between;padding:7px 10px;font-size:13px"><span>${esc(w)}</span><strong>${q} шт.</strong></div>`).join('') : '<div class="muted" style="font-size:13px">Нет остатков на складах</div>'}
      </div>
      ${canModerate() && p.purchase_usd > 0 ? `<div style="padding:8px 10px;background:#FEF2F2;border-radius:7px;color:#B91C1C;font-size:13px;margin-bottom:12px">Закупочная цена (Tally): <strong>$${fmt(p.purchase_usd)}</strong></div>` : ''}
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        ${p.url ? `<a href="${escapeAttr(p.url)}" target="_blank" class="btn btn-primary" style="text-decoration:none">🌐 Открыть на сайте</a> <button type="button" class="btn" data-action="copy-url" data-url="${escapeAttr(p.url)}">🔗 Скопировать ссылку</button>` : '<span class="muted" style="font-size:12px">Товар не опубликован на сайте</span>'}
      </div>`;
  }

  let modal = document.getElementById('prodModalOverlay');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'prodModalOverlay';
    modal.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,.6);display:flex;align-items:center;justify-content:center;padding:16px;z-index:9000';
    document.body.appendChild(modal);
  }
  modal.style.display = 'flex';
  modal.innerHTML = `<div class="card panel fade-in" style="width:100%;max-width:680px;max-height:90vh;overflow-y:auto;padding:20px;position:relative">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:12px">
      <div>
        <div class="muted" style="font-size:11px">${esc(p.category)} · Артикул: <strong>${esc(p.sku)}</strong></div>
        <h2 style="margin:4px 0 0;font-size:17px;font-weight:800">${esc(p.name)}</h2>
      </div>
      <button type="button" id="closeProdModalBtn" class="btn" style="padding:6px 10px">✕</button>
    </div>
    <div class="chip" style="display:flex;gap:14px;align-items:center;padding:10px;border-radius:10px;margin-bottom:14px">
      ${p.image ? `<img src="${escapeAttr(p.image)}" onerror="this.style.display='none'" style="width:68px;height:68px;object-fit:contain;border-radius:8px;background:#fff;padding:4px">` : ''}
      <div>
        <div style="font-size:20px;font-weight:800;color:var(--primary)">${fmt(tmt, 0)} TMT</div>
        <div class="muted" style="font-size:13px;font-weight:700">$${fmt(p.price_usd)} (курс ${getRate()})</div>
      </div>
    </div>
    <div class="btn-group" style="margin-bottom:14px">
      <button type="button" data-action="modal-tab" data-id="${escapeAttr(p.id)}" data-tab="overview" class="${activeTab === 'overview' ? 'selected' : ''}">Обзор</button>
      <button type="button" data-action="modal-tab" data-id="${escapeAttr(p.id)}" data-tab="specs" class="${activeTab === 'specs' ? 'selected' : ''}">Характеристики (${specsEntries.length})</button>
      <button type="button" data-action="modal-tab" data-id="${escapeAttr(p.id)}" data-tab="stocks" class="${activeTab === 'stocks' ? 'selected' : ''}">Склады и Сайт</button>
    </div>
    ${tabBody}
  </div>`;
  document.getElementById('closeProdModalBtn').onclick = () => { modal.style.display = 'none'; };
  modal.onclick = e => { if (e.target === modal) modal.style.display = 'none'; };
}
function getFilteredCatalog() {
  const tokens = searchExpanded(uiState.query);
  const visibleGroups = uiPrefs.activeWhGroups || ['akyol', 'efo', 'realiz'];
  const getQty = p => {
    const g = getGroupedStocks(p);
    return visibleGroups.reduce((s, k) => s + (g[k] || 0), 0);
  };
  const getCat = p => (uiPrefs.catalogMode === 'site' ? (p.site_category || p.category || 'ZZZ') : (p.category || 'ZZZ')).toLowerCase();

  const list = products.filter(p => {
    if (uiState.warehouse !== 'all') {
      const g = getGroupedStocks(p);
      if ((g[uiState.warehouse] || 0) <= 0) return false;
    }
    if (uiState.stockFilter === 'instock' && getQty(p) <= 0) return false;
    if (uiState.stockFilter === 'used' && !p.used) return false;
    if (uiState.stockFilter === 'incoming' && !p.incoming) return false;
    if (uiState.stockFilter === 'realization' && !p.realization) return false;
    if (uiPrefs.catalogMode === 'site' && !p.url) return false; // в режиме «Как на сайте» показываем только товары с витрины сайта
    const catVal = getProductCategory(p);
    if (uiState.category !== 'all' && catVal !== uiState.category) return false;

    if (tokens.length && !tokens.every(t => productText(p).includes(t))) return false;
    return true;
  });

  if (uiState.sortBy === 'price_asc') {
    list.sort((a, b) => ((a.price_usd || 0) <= 0) - ((b.price_usd || 0) <= 0) || (a.price_usd || 0) - (b.price_usd || 0));
  } else if (uiState.sortBy === 'price_desc') {
    list.sort((a, b) => (b.price_usd || 0) - (a.price_usd || 0));
  } else if (uiState.sortBy === 'qty_desc') {
    list.sort((a, b) => getQty(b) - getQty(a));
  } else if (uiState.sortBy === 'qty_asc') {
    list.sort((a, b) => (getQty(a) <= 0) - (getQty(b) <= 0) || getQty(a) - getQty(b));
  } else {
    // По умолчанию: Категория (Tally или Сайт) + цена по возрастанию
    list.sort((a, b) => {
      const cA = getCat(a);
      const cB = getCat(b);
      if (cA !== cB) return cA.localeCompare(cB);
      const hasA = getQty(a) > 0;
      const hasB = getQty(b) > 0;
      if (hasA !== hasB) return hasA ? -1 : 1;
      const zA = (a.price_usd || 0) <= 0;
      const zB = (b.price_usd || 0) <= 0;
      if (zA !== zB) return zA ? 1 : -1;
      return (a.price_usd || 0) - (b.price_usd || 0);
    });

  }
  return list;
}

function renderCatalog() {
  const list = getFilteredCatalog();
  const visibleGroups = uiPrefs.activeWhGroups || ['akyol', 'efo', 'realiz'];
  const mainCnt = products.filter(p => visibleGroups.reduce((s, k) => s + (getGroupedStocks(p)[k] || 0), 0) > 0 && !p.used).length;
  const usedCnt = products.filter(p => p.used).length;
  const incCnt = products.filter(p => p.incoming).length;
  const realCnt = products.filter(p => p.realization).length;
  const sourceList = uiPrefs.catalogMode === 'site' ? products.filter(p => Boolean(p.url)) : products;
  const cats = [...new Set(sourceList.map(getProductCategory).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const cols = uiPrefs.gridCols || '4';

  return `${titleBlock('Каталог и поиск', `Режим: ${uiPrefs.catalogMode === 'site' ? 'Как на сайте' : 'Как в Tally'} · Склады: ${visibleGroups.map(k => WAREHOUSE_GROUPS[k]?.label).join(' + ')}`)}
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin-bottom:14px">
      <div class="card" data-action="quick-filter" data-value="instock" style="padding:11px;cursor:pointer;border-color:${uiState.stockFilter === 'instock' ? 'var(--primary)' : 'var(--border)'}"><div class="muted" style="font-size:0.78rem">В наличии (активные)</div><div style="font-size:1.3rem;font-weight:800">${fmt(mainCnt, 0)}</div></div>
      <div class="card" data-action="quick-filter" data-value="used" style="padding:11px;cursor:pointer;border-color:${uiState.stockFilter === 'used' ? 'var(--primary)' : 'var(--border)'}"><div class="muted" style="font-size:0.78rem">Б/У товары</div><div style="font-size:1.3rem;font-weight:800;color:#D97706">${fmt(usedCnt, 0)}</div></div>
      <div class="card" data-action="quick-filter" data-value="incoming" style="padding:11px;cursor:pointer;border-color:${uiState.stockFilter === 'incoming' ? 'var(--primary)' : 'var(--border)'}"><div class="muted" style="font-size:0.78rem">В пути (приход)</div><div style="font-size:1.3rem;font-weight:800;color:var(--primary)">${fmt(incCnt, 0)}</div></div>
      <div class="card" data-action="quick-filter" data-value="realization" style="padding:11px;cursor:pointer;border-color:${uiState.stockFilter === 'realization' ? 'var(--primary)' : 'var(--border)'}"><div class="muted" style="font-size:0.78rem">На реализации</div><div style="font-size:1.3rem;font-weight:800;color:#9333EA">${fmt(realCnt, 0)}</div></div>
    </div>

    <div class="card panel" style="margin-bottom:14px">
      <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center">
        <input class="field" data-field="cat-query" value="${escapeAttr(uiState.query)}" placeholder="Поиск по названию, артикулу, синонимам..." style="flex:1;min-width:200px">
        <select class="field" data-field="cat-select" style="width:auto;min-width:190px;max-width:100%">
          <option value="all">Все категории (${cats.length})</option>
          ${cats.map(c => `<option value="${escapeAttr(c)}" ${uiState.category === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
        </select>
        <select class="field" data-field="wh-select" style="width:auto;min-width:140px">
          <option value="all">Активные склады</option>
          ${Object.entries(WAREHOUSE_GROUPS).map(([k, cfg]) => `<option value="${k}" ${uiState.warehouse === k ? 'selected' : ''}>${esc(cfg.label)}</option>`).join('')}
        </select>
        <select class="field" data-field="sort-select" style="width:auto">
          <option value="tally" ${uiState.sortBy === 'tally' ? 'selected' : ''}>По категории + цена ↑</option>
          <option value="price_asc" ${uiState.sortBy === 'price_asc' ? 'selected' : ''}>Цена: от меньшего ↑</option>
          <option value="price_desc" ${uiState.sortBy === 'price_desc' ? 'selected' : ''}>Цена: от большего ↓</option>
          <option value="qty_desc" ${uiState.sortBy === 'qty_desc' ? 'selected' : ''}>Количество: больше ↓</option>
          <option value="qty_asc" ${uiState.sortBy === 'qty_asc' ? 'selected' : ''}>Количество: меньше ↑</option>
        </select>
        <button type="button" class="btn" data-action="reset-filters">Сбросить</button>
      </div>
    </div>

    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px">
      <span class="muted" style="font-size:0.85rem">Найдено: <strong>${fmt(list.length, 0)}</strong> позиций</span>
      <div style="display:flex;align-items:center;gap:6px">
        <span class="muted" style="font-size:0.78rem">Сетка:</span>
        <div class="btn-group">
          <button type="button" data-action="ui-cols" data-value="3" class="${cols === '3' ? 'selected' : ''}" style="padding:3px 9px;font-size:0.78rem">3</button>
          <button type="button" data-action="ui-cols" data-value="4" class="${cols === '4' ? 'selected' : ''}" style="padding:3px 9px;font-size:0.78rem">4</button>
          <button type="button" data-action="ui-cols" data-value="5" class="${cols === '5' ? 'selected' : ''}" style="padding:3px 9px;font-size:0.78rem">5</button>
        </div>
      </div>
    </div>

    ${list.length ? `<div class="product-grid" data-cols="${cols}" style="--grid-cols:${cols}">${list.slice(0, uiState.limit).map(productCard).join('')}</div>
      ${list.length > uiState.limit ? `<div style="text-align:center;margin-top:16px"><button type="button" class="btn" data-action="load-more">Показать ещё (${list.length - uiState.limit})</button></div>` : ''}`
      : emptyState('Товары не найдены', 'Попробуйте изменить фильтр или нажать «Сбросить».')}`;
}

function renderCategories() {
  const map = new Map();
  const sourceList = uiPrefs.catalogMode === 'site' ? products.filter(p => Boolean(p.url)) : products;
  sourceList.forEach(p => {
    const c = getProductCategory(p);
    const cur = map.get(c) || { total: 0, inStock: 0 };
    cur.total += 1;
    if ((p.total_stock || 0) > 0) cur.inStock += 1;
    map.set(c, cur);
  });
  const sorted = [...map.entries()].filter(([, st]) => st.inStock > 0).sort((a, b) => a[0].localeCompare(b[0]));
  return `${titleBlock(uiPrefs.catalogMode === 'site' ? 'Категории сайта' : 'Категории Tally', uiPrefs.catalogMode === 'site' ? 'Разделы витрины интернет-магазина' : 'Группы строго как в учётной базе Tally (A1–L72)')}
    <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:10px">
      ${sorted.map(([cat, st]) => `<div class="card" data-action="open-cat" data-cat="${escapeAttr(cat)}" style="padding:14px;cursor:pointer;display:flex;justify-content:space-between;align-items:center">
        <div style="min-width:0;padding-right:8px">
          <div style="font-weight:700;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(cat)}</div>
          <div class="muted" style="font-size:12px;margin-top:3px">В наличии: <strong style="color:#10B981">${st.inStock}</strong> из ${st.total}</div>
        </div>
        <span style="color:var(--primary);font-weight:700">→</span>
      </div>`).join('')}
    </div>`;
}

/* === ЧАСТЬ 4/6: ОБЪЕДИНЁННЫЙ РАЗДЕЛ «ЗУ И ЗАПЧАСТИ ДЛЯ НОУТБУКОВ» === */
const pickerState = {
  laptop: {
    mode: 'charger', brand: 'all', voltage: 'all', amp: 'all', watt: 'all', connector: 'all',
    allowHigherPower: true, allowCrossBrand: true, inStockOnly: true,
    diag: 'all', res: 'all', hz: 'all', pin: 'all', query: ''
  },
  toner: { query: '', tech: 'all', kind: 'all' }
};

const CONNECTOR_CARDS = [
  { id: '5.5x2.5mm', title: '5.5 × 2.5 мм', sub: 'Asus, Lenovo, Toshiba, Acer', svg: '<circle cx="22" cy="22" r="14" fill="none" stroke="currentColor" stroke-width="3.5"/><circle cx="22" cy="22" r="6" fill="var(--bg)" stroke="currentColor" stroke-width="1.5"/>' },
  { id: '4.5x3.0mm', title: '4.5 × 3.0 мм', sub: 'HP Blue Tip / Dell (с иглой)', svg: '<circle cx="22" cy="22" r="12" fill="none" stroke="#3B82F6" stroke-width="3.5"/><circle cx="22" cy="22" r="7" fill="var(--bg)"/><circle cx="22" cy="22" r="2" fill="#3B82F6"/>' },
  { id: '7.4x5.0mm', title: '7.4 × 5.0 мм', sub: 'HP / Dell крупный (с иглой)', svg: '<circle cx="22" cy="22" r="16" fill="none" stroke="currentColor" stroke-width="3"/><circle cx="22" cy="22" r="10.5" fill="var(--bg)"/><circle cx="22" cy="22" r="2.2" fill="currentColor"/>' },
  { id: '4.0x1.35mm', title: '4.0 × 1.35 мм', sub: 'Asus ZenBook / VivoBook', svg: '<circle cx="22" cy="22" r="10.5" fill="none" stroke="currentColor" stroke-width="3"/><circle cx="22" cy="22" r="3.8" fill="var(--bg)"/>' },
  { id: '5.5x1.7mm', title: '5.5 × 1.7 мм', sub: 'Acer (жёлтый / фиолетовый)', svg: '<circle cx="22" cy="22" r="14" fill="none" stroke="#EAB308" stroke-width="3.5"/><circle cx="22" cy="22" r="4.5" fill="var(--bg)"/>' },
  { id: '3.0x1.1mm', title: '3.0 × 1.1 мм', sub: 'Acer / Asus / Samsung тонкий', svg: '<circle cx="22" cy="22" r="8.5" fill="none" stroke="currentColor" stroke-width="2.8"/><circle cx="22" cy="22" r="3" fill="var(--bg)"/>' },
  { id: '4.0x1.7mm', title: '4.0 × 1.7 мм', sub: 'Lenovo IdeaPad / HP тонкий', svg: '<circle cx="22" cy="22" r="10.5" fill="none" stroke="#F59E0B" stroke-width="3"/><circle cx="22" cy="22" r="4.5" fill="var(--bg)"/>' },
  { id: 'Lenovo Square', title: 'Lenovo Square', sub: '11 × 4.5 мм прямоугольный', svg: '<rect x="7" y="13" width="30" height="18" rx="3" fill="none" stroke="#F59E0B" stroke-width="3"/><rect x="13" y="18" width="18" height="8" rx="1" fill="var(--bg)" stroke="currentColor" stroke-width="1.2"/><line x1="17" y1="22" x2="27" y2="22" stroke="#F59E0B" stroke-width="2"/>' },
  { id: 'Type-C', title: 'USB Type-C', sub: 'Универсальный PD (5V–20V)', svg: '<rect x="8" y="15" width="28" height="14" rx="7" fill="none" stroke="currentColor" stroke-width="3"/><line x1="14" y1="22" x2="30" y2="22" stroke="currentColor" stroke-width="2.5"/>' }
];

function parseChargerMeta(p) {
  const text = `${p.name || ''} ${p.tally_name || ''} ${p.short || ''} ${JSON.stringify(p.specs || {})}`.toLowerCase();
  const vM = text.match(/\b(18\.5|19\.5|19|20)\s*v\b/i);
  const aM = text.match(/\b(\d+(?:[.,]\d+)?)\s*a\b/i);
  const wM = text.match(/\b(33|40|45|65|90|100|120|130|135|150|170|180|200|230|240)\s*(?:w|вт)\b/i);

  const voltageNum = vM ? parseFloat(vM[1]) : 0;
  const ampNum = aM ? parseFloat(aM[1].replace(',', '.')) : 0;
  let wattNum = wM ? parseInt(wM[1], 10) : 0;
  if (!wattNum && voltageNum > 0 && ampNum > 0) {
    wattNum = Math.round(voltageNum * ampNum);
  }

  let conn = '';
  if (/type-?c|usb-?c/i.test(text)) conn = 'Type-C';
  else if (/4\.5\s*[x*х×]\s*3\.0|blue\s*tip|синий/i.test(text)) conn = '4.5x3.0mm';
  else if (/7\.4\s*[x*х×]\s*5\.0/i.test(text)) conn = '7.4x5.0mm';
  else if (/5\.5\s*[x*х×]\s*2\.5/i.test(text)) conn = '5.5x2.5mm';
  else if (/4\.0\s*[x*х×]\s*1\.35/i.test(text)) conn = '4.0x1.35mm';
  else if (/4\.0\s*[x*х×]\s*1\.7/i.test(text)) conn = '4.0x1.7mm';
  else if (/5\.5\s*[x*х×]\s*1\.7/i.test(text)) conn = '5.5x1.7mm';
  else if (/3\.0\s*[x*х×]\s*1\.1/i.test(text)) conn = '3.0x1.1mm';
  else if (/11\s*[x*х×]\s*4\.5|square|прямоугольн|slim\s*tip/i.test(text)) conn = 'Lenovo Square';

  return {
    voltage: voltageNum ? `${voltageNum}V` : '',
    voltageNum,
    amp: ampNum ? `${ampNum}A` : '',
    ampNum,
    watt: wattNum ? `${wattNum}W` : '',
    wattNum,
    connector: conn
  };
}

function isNotebookCharger(p) {
  const cat = (p.category || '').toUpperCase();
  const title = `${p.name || ''} ${p.tally_name || ''}`.toLowerCase();
  if (/wi-?fi|bluetooth|microsd|flash|power\s*bank|повербанк|камер|автомобил|телефон|iphone|samsung/i.test(title)) return false;
  return cat.includes('A8 ADAPTER FOR NOTEBOOK') || cat.includes('ADAPTER FOR NOTEBOOK') ||
    /adapter for notebook|зарядное устройство для ноутбук|блок питания для ноутбук/i.test(title);
}

function isLaptopBattery(p) {
  const cat = (p.category || '').toUpperCase();
  const title = `${p.name || ''} ${p.tally_name || ''}`.toLowerCase();
  if (/gp alkaline|gp lithium|aaa|aa\/aaa|ибп|ups|терминал|нивелир|bluetooth|power\s*bank|camera|фотоаппарат|canon\s*lp|nikon\s*en|sony\s*np/i.test(title)) return false;
  return cat.includes('A9 BATTERY FOR NOTEBOOK') || cat.includes('BATTERY FOR NOTEBOOK') ||
    /(battery for notebook|батарея для ноутбука|аккумулятор для ноутбука)/i.test(title);
}


function isLaptopMatrix(p) {
  const cat = (p.category || '').toUpperCase();
  return cat.includes('B2 DISPLAY FOR NOTEBOOK') || cat.includes('DISPLAY FOR NOTEBOOK');
}

function renderLaptopParts() {
  const s = pickerState.laptop;
const chargers = products.filter(p => isNotebookCharger(p) && (!s.inStockOnly || (p.total_stock || 0) > 0));
const batteries = products.filter(p => isLaptopBattery(p) && (!s.inStockOnly || (p.total_stock || 0) > 0));
const matrices = products.filter(p => isLaptopMatrix(p) && (!s.inStockOnly || (p.total_stock || 0) > 0));


  const base = s.mode === 'charger' ? chargers : (s.mode === 'battery' ? batteries : matrices);
  const tokens = searchExpanded(s.query);
  const cols = uiPrefs.gridCols || '4';

  const targetAmp = s.amp !== 'all' ? parseFloat(s.amp) : 0;
  const targetWatt = s.watt !== 'all' ? parseInt(s.watt, 10) : 0;

  const filtered = base.filter(p => {
    const txt = `${productText(p)} ${JSON.stringify(p.specs || {}).toLowerCase()}`;
    if (s.mode === 'charger') {
      const meta = parseChargerMeta(p);
      // Если выбран коннектор и включена кросс-совместимость, не отсекаем подходящие блоки других брендов
      if (s.brand !== 'all') {
        const brandMatch = txt.includes(s.brand.toLowerCase());
        const crossMatch = s.allowCrossBrand && s.connector !== 'all' && meta.connector === s.connector;
        if (!brandMatch && !crossMatch) return false;
      }
      if (s.voltage !== 'all') {
        // 19V и 19.5V взаимозаменяемы в пределах допуска, либо точное совпадение
        if (meta.voltage !== s.voltage && !(Math.abs(meta.voltageNum - parseFloat(s.voltage)) <= 0.5 && meta.voltageNum > 0)) return false;
      }
      if (s.amp !== 'all') {
        if (s.allowHigherPower) {
          if (meta.ampNum > 0 && meta.ampNum + 0.05 < targetAmp) return false;
        } else if (meta.amp !== s.amp) {
          return false;
        }
      }
      if (s.watt !== 'all') {
        if (s.allowHigherPower) {
          if (meta.wattNum > 0 && meta.wattNum < targetWatt) return false;
        } else if (meta.watt !== s.watt) {
          return false;
        }
      }
      if (s.connector !== 'all' && meta.connector !== s.connector) return false;
    } else if (s.mode === 'matrix') {
      if (s.diag !== 'all' && !txt.includes(s.diag.toLowerCase())) return false;
      if (s.res !== 'all' && !txt.includes(s.res.toLowerCase())) return false;
      if (s.hz !== 'all' && !txt.includes(s.hz.toLowerCase())) return false;
      if (s.pin !== 'all' && !txt.includes(s.pin.toLowerCase())) return false;
    }
    return !tokens.length || tokens.every(t => txt.includes(t));
  }).sort((a, b) => {
    // Сначала точное совпадение по мощности/бренду, затем более мощные совместимые, и по цене ↑
    if (s.mode === 'charger' && (targetWatt > 0 || targetAmp > 0)) {
      const mA = parseChargerMeta(a);
      const mB = parseChargerMeta(b);
      const exactA = (targetWatt && mA.wattNum === targetWatt) || (targetAmp && Math.abs(mA.ampNum - targetAmp) < 0.1) ? 0 : 1;
      const exactB = (targetWatt && mB.wattNum === targetWatt) || (targetAmp && Math.abs(mB.ampNum - targetAmp) < 0.1) ? 0 : 1;
      if (exactA !== exactB) return exactA - exactB;
    }
    return (a.price_usd || 0) - (b.price_usd || 0);
  });

  const brands = ['HP', 'Dell', 'Lenovo', 'Asus', 'Acer', 'Toshiba', 'Samsung', 'Apple'];
  const voltages = ['18.5V', '19V', '19.5V', '20V'];
  const amps = ['1.75A', '2.1A', '2.37A', '3.25A', '3.33A', '3.34A', '3.42A', '4.5A', '4.62A', '4.74A', '6.15A', '6.32A', '7.7A', '9.23A'];
  const watts = ['33W', '40W', '45W', '65W', '90W', '120W', '130W', '135W', '150W', '180W', '200W', '230W'];

  let extraControls = '';
  if (s.mode === 'charger') {
    extraControls = `
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px;margin-bottom:10px">
        <div><label class="field-label">Бренд</label><select class="field" data-field="lp-brand"><option value="all">Все бренды</option>${brands.map(b => `<option value="${b}" ${s.brand === b ? 'selected' : ''}>${b}</option>`).join('')}</select></div>
        <div><label class="field-label">Вольтаж (V)</label><select class="field" data-field="lp-volt"><option value="all">Любой</option>${voltages.map(v => `<option value="${v}" ${s.voltage === v ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
        <div><label class="field-label">Ампераж (A)</label><select class="field" data-field="lp-amp"><option value="all">Любой</option>${amps.map(a => `<option value="${a}" ${s.amp === a ? 'selected' : ''}>${a}</option>`).join('')}</select></div>
        <div><label class="field-label">Мощность (W)</label><select class="field" data-field="lp-watt"><option value="all">Любая</option>${watts.map(w => `<option value="${w}" ${s.watt === w ? 'selected' : ''}>${w}</option>`).join('')}</select></div>
        <div><label class="field-label">Коннектор</label><select class="field" data-field="lp-conn"><option value="all">Любой</option>${CONNECTOR_CARDS.map(c => `<option value="${c.id}" ${s.connector === c.id ? 'selected' : ''}>${c.title}</option>`).join('')}</select></div>
      </div>

      <div style="display:flex;flex-wrap:wrap;gap:14px;margin-bottom:12px;font-size:0.84rem">
        <label style="display:flex;align-items:center;gap:6px;cursor:pointer">
          <input type="checkbox" data-field="lp-higher-power" ${s.allowHigherPower ? 'checked' : ''}>
          <span>Показывать мощнее совместимые (запас по A / W)</span>
        </label>
        <label style="display:flex;align-items:center;gap:6px;cursor:pointer">
          <input type="checkbox" data-field="lp-cross-brand" ${s.allowCrossBrand ? 'checked' : ''}>
          <span>Совместимые с других брендов (по коннектору)</span>
        </label>
      </div>

      <div style="margin-bottom:12px">
        <label class="field-label">Визуальный выбор коннектора (нажмите на разъём)</label>
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(175px,1fr));gap:8px">
          ${CONNECTOR_CARDS.map(c => {
            const active = s.connector === c.id;
            return `<button type="button" data-action="lp-pick-conn" data-value="${c.id}" class="card" style="padding:8px;text-align:left;cursor:pointer;display:flex;align-items:center;gap:8px;border-color:${active ? 'var(--primary)' : 'var(--border)'};background:${active ? 'var(--accent-soft)' : 'var(--card)'}">
              <svg width="36" height="36" viewBox="0 0 44 44" style="flex-shrink:0;color:var(--text)">${c.svg}</svg>
              <div style="min-width:0">
                <div style="font-weight:700;font-size:0.78rem;color:${active ? 'var(--primary)' : 'var(--text)'};white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${c.title}</div>
                <div class="muted" style="font-size:0.68rem;line-height:1.2;display:-webkit-box;-webkit-line-clamp:2;line-clamp:2;-webkit-box-orient:vertical;overflow:hidden">${c.sub}</div>
              </div>
            </button>`;
          }).join('')}
        </div>
      </div>`;
  } else if (s.mode === 'matrix') {
    extraControls = `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;margin-bottom:10px">
      <div><label class="field-label">Диагональ</label><select class="field" data-field="lp-diag"><option value="all">Все</option><option value="11.6" ${s.diag === '11.6' ? 'selected' : ''}>11.6"</option><option value="13.3" ${s.diag === '13.3' ? 'selected' : ''}>13.3"</option><option value="14.0" ${s.diag === '14.0' ? 'selected' : ''}>14.0"</option><option value="15.6" ${s.diag === '15.6' ? 'selected' : ''}>15.6"</option><option value="17.3" ${s.diag === '17.3' ? 'selected' : ''}>17.3"</option></select></div>
      <div><label class="field-label">Разрешение</label><select class="field" data-field="lp-res"><option value="all">Все</option><option value="hd" ${s.res === 'hd' ? 'selected' : ''}>HD (1366x768)</option><option value="fhd" ${s.res === 'fhd' ? 'selected' : ''}>FullHD (1920x1080)</option></select></div>
      <div><label class="field-label">Частота</label><select class="field" data-field="lp-hz"><option value="all">Любая</option><option value="60hz" ${s.hz === '60hz' ? 'selected' : ''}>60 Hz</option><option value="120hz" ${s.hz === '120hz' ? 'selected' : ''}>120 Hz</option><option value="144hz" ${s.hz === '144hz' ? 'selected' : ''}>144 Hz</option></select></div>
      <div><label class="field-label">Шлейф</label><select class="field" data-field="lp-pin"><option value="all">Любой</option><option value="30pin" ${s.pin === '30pin' ? 'selected' : ''}>30 pin</option><option value="40pin" ${s.pin === '40pin' ? 'selected' : ''}>40 pin</option></select></div>
    </div>`;
  }

  return `${titleBlock('ЗУ и запчасти для ноутбуков', 'Умный подбор с учётом запаса мощности (W/A), кросс-совместимости и визуальных коннекторов')}
    <div class="card panel" style="margin-bottom:14px">
      <div class="btn-group" style="margin-bottom:12px">
        <button type="button" data-action="lp-mode" data-value="charger" class="${s.mode === 'charger' ? 'selected' : ''}">⚡ Зарядные устройства (${chargers.length})</button>
        <button type="button" data-action="lp-mode" data-value="battery" class="${s.mode === 'battery' ? 'selected' : ''}">🔋 Батареи (${batteries.length})</button>
        <button type="button" data-action="lp-mode" data-value="matrix" class="${s.mode === 'matrix' ? 'selected' : ''}">🖥️ Матрицы (${matrices.length})</button>
      </div>
      ${extraControls}
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <input class="field" data-field="lp-query" value="${escapeAttr(s.query)}" placeholder="Модель ноутбука или парт-номер (PA-1900, HT03XL, B156HAN02.1)..." style="flex:1;min-width:200px">
        <button type="button" class="btn" data-action="lp-reset">Сбросить</button>
        <label style="display:inline-flex;align-items:center;gap:6px;font-size:0.84rem;cursor:pointer;padding:0 6px">
          <input type="checkbox" data-field="lp-instock" ${s.inStockOnly ? 'checked' : ''}> Только в наличии
        </label>
      </div>
    </div>
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px">
      <span class="muted" style="font-size:0.85rem">Подходящих вариантов: <strong>${filtered.length}</strong> из ${base.length}</span>
      <div style="display:flex;align-items:center;gap:6px">
        <span class="muted" style="font-size:0.78rem">Сетка:</span>
        <div class="btn-group">
          <button type="button" data-action="ui-cols" data-value="3" class="${cols === '3' ? 'selected' : ''}" style="padding:3px 9px;font-size:0.78rem">3</button>
          <button type="button" data-action="ui-cols" data-value="4" class="${cols === '4' ? 'selected' : ''}" style="padding:3px 9px;font-size:0.78rem">4</button>
          <button type="button" data-action="ui-cols" data-value="5" class="${cols === '5' ? 'selected' : ''}" style="padding:3px 9px;font-size:0.78rem">5</button>
        </div>
      </div>
    </div>
    ${filtered.length ? `<div class="product-grid" data-cols="${cols}" style="--grid-cols:${cols}">${filtered.slice(0, 120).map(productCard).join('')}</div>`
      : emptyState('Ничего не найдено', 'Попробуйте включить «Показывать мощнее совместимые» или нажмите «Сбросить».')}`;
}

/* === ЧАСТЬ 5/6: ПРИНТЕРЫ, РАСХОДНИКИ И ЗАПЧАСТИ (СТРУЙНЫЙ / ЛАЗЕРНЫЙ) === */
function classifyPrinterGroup(p) {
  const cat = (p.category || '').toUpperCase();
  const title = `${p.name || ''} ${p.tally_name || ''}`.toLowerCase();

  // Сами принтеры и МФУ (E2, E3 COPIER)
  if (/^E2\s+PRINTER/i.test(cat) || cat.includes('E3 COPIER')) {
    const isInk = cat.includes('INKJET') || cat.includes('DOTMATRIX');
    return { kind: 'printer', tech: isInk ? 'inkjet' : 'laser' };
  }
  // Картриджи (E4, E42, E44)
  if (/^E4\b|^E42\b|^E44\b/i.test(cat) || cat.includes('CARTRIDGE FOR')) {
    const isInk = cat.includes('INKJET') || /\b(струйн\w*|inkjet|pixma|deskjet)\b/i.test(title);
    return { kind: 'cartridge', tech: isInk ? 'inkjet' : 'laser' };
  }
  // Краски, чернила, тонеры (F2)
  if (cat.includes('F2 INK') || cat.includes('INK FOR CARTRIDGE')) {
    return { kind: 'ink_toner', tech: 'inkjet' };
  }
  if (cat.includes('F2 TONER') || cat.includes('TONER FOR CARTRIDGE')) {
    return { kind: 'ink_toner', tech: 'laser' };
  }
  // Запчасти струйных принтеров
  if (cat.includes('PARTS FOR INK') || cat.includes('PRINTHEAD FOR INKJET')) {
    return { kind: 'parts', tech: 'inkjet' };
  }
  // Запчасти лазерных принтеров (E54, E5, E6, E7, E8, E9, F1)
  if (/^(E54|E5|E6|E7|E8|E9|F1)\b/i.test(cat) && !cat.includes('PARTS FOR INK') && !cat.includes('PRINTHEAD')) {
    return { kind: 'parts', tech: 'laser' };
  }
  return null;
}

function getConsumableSearchText(p) {
  const specsValues = Object.entries(p.specs || {}).map(([k, v]) => `${k}: ${v}`).join(' | ');
  const raw = `${p.sku || ''} | ${p.name || ''} | ${p.tally_name || ''} | ${specsValues} | ${p.short || ''}`.toLowerCase();
  // Убираем заводские коды запчастей (RM1-4008, C13T00S24A, 3010C002), чтобы цифры в них не путались с номером принтера
  return raw.replace(/\b(?:[a-z]{1,4}\d{1,3}[a-z0-9-]{4,}|\d{4}[a-z]\d{3})\b/g, ' ');
}

function renderToner() {
  const s = pickerState.toner;
  if (!s.tech) s.tech = 'all';

  const printerItems = products
    .map(p => ({ p, meta: classifyPrinterGroup(p) }))
    .filter(x => x.meta !== null);

  const filtered = printerItems.filter(({ p, meta }) => {
    if (s.kind === 'printer' && (p.total_stock || 0) <= 0) return false;
    if (s.kind !== 'all' && meta.kind !== s.kind) return false;
    if (s.tech !== 'all' && meta.tech !== s.tech) return false;

    if (s.query.trim()) {
      const fullTxt = getConsumableSearchText(p);
      const words = s.query.trim().toLowerCase().split(/[\s\-_/,;]+/).filter(Boolean);
      const ok = words.every(w => {
        const wEsc = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (/^[a-zа-я]+\d+/.test(w)) {
          return new RegExp(`(?:^|[^a-zа-я0-9])${wEsc}(?:$|[^0-9])`, 'i').test(fullTxt);
        }
        return new RegExp(`(?:^|[^a-zа-я0-9])(?:[a-z]{1,3})?${wEsc}(?:$|[^a-zа-я0-9])`, 'i').test(fullTxt);
      });
      if (!ok) return false;
    }
    return true;
  }).sort((a, b) => {
    const order = { printer: 1, cartridge: 2, ink_toner: 3, parts: 4 };
    const d = order[a.meta.kind] - order[b.meta.kind];
    if (d !== 0) return d;
    return (a.p.price_usd || 0) - (b.p.price_usd || 0);
  });

  const byTech = x => s.tech === 'all' || x.meta.tech === s.tech;
  const prnCnt = printerItems.filter(x => byTech(x) && x.meta.kind === 'printer' && (x.p.total_stock || 0) > 0).length;
  const crtCnt = printerItems.filter(x => byTech(x) && x.meta.kind === 'cartridge').length;
  const inkCnt = printerItems.filter(x => byTech(x) && x.meta.kind === 'ink_toner').length;
  const prtCnt = printerItems.filter(x => byTech(x) && x.meta.kind === 'parts').length;

  return `${titleBlock('Принтеры, расходники и запчасти', 'Разделение по технологии печати (Струйный / Лазерный) и строгим группам Tally')}
    <div class="card panel" style="margin-bottom:14px">
      <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-bottom:12px">
        <div class="btn-group">
          <button type="button" data-action="toner-tech" data-value="all" class="${s.tech === 'all' ? 'selected' : ''}">Все типы печати</button>
          <button type="button" data-action="toner-tech" data-value="inkjet" class="${s.tech === 'inkjet' ? 'selected' : ''}">💧 Струйный (Inkjet)</button>
          <button type="button" data-action="toner-tech" data-value="laser" class="${s.tech === 'laser' ? 'selected' : ''}">🔦 Лазерный (Laser)</button>
        </div>
      </div>

      <div class="btn-group" style="margin-bottom:12px">
        <button type="button" data-action="toner-kind" data-value="all" class="${s.kind === 'all' ? 'selected' : ''}">Все разделы</button>
        <button type="button" data-action="toner-kind" data-value="printer" class="${s.kind === 'printer' ? 'selected' : ''}">🖨️ Принтеры в наличии (${prnCnt})</button>
        <button type="button" data-action="toner-kind" data-value="cartridge" class="${s.kind === 'cartridge' ? 'selected' : ''}">📦 Картриджи (${crtCnt})</button>
        <button type="button" data-action="toner-kind" data-value="ink_toner" class="${s.kind === 'ink_toner' ? 'selected' : ''}">🧪 Краски / Чернила / Тонеры (${inkCnt})</button>
        <button type="button" data-action="toner-kind" data-value="parts" class="${s.kind === 'parts' ? 'selected' : ''}">⚙️ Запчасти и ЗИП (${prtCnt})</button>
      </div>

      <div style="display:flex;gap:8px">
        <input class="field" data-field="toner-query" value="${escapeAttr(s.query)}" placeholder="Модель принтера, МФУ или картриджа (L3250, G3411, MF3010, P1102, 85A)...">
        <button type="button" class="btn" data-action="toner-reset">Сбросить</button>
      </div>
    </div>
    <div class="muted" style="font-size:13px;margin-bottom:10px">Найдено позиций: <strong>${filtered.length}</strong></div>
    ${filtered.length ? `<div class="product-grid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(270px,1fr));gap:12px">${filtered.slice(0, 80).map(x => productCard(x.p)).join('')}</div>`
      : emptyState('Ничего не найдено', 'Попробуйте сменить тип печати (Струйный / Лазерный) или сбросить фильтр.')}`;
}
/* === ЧАСТЬ 6A/6: ИНЖЕНЕРНАЯ СБОРКА ПК, ПЕРИФЕРИЯ, РАСЧЁТ БП И ИБП === */
/* === ЧАСТЬ 6A/6: ИНЖЕНЕРНАЯ СБОРКА ПК (СЖО, ФАНЫ, СЛУЧАЙНЫЙ ВАРИАНТ, ПОДБОР ПОД CPU) === */
const pcState = {
  budgetTmt: 20000, profile: 'gaming', cpuVendor: 'all', kbMode: 'combo',
  coolerType: 'air', ramPref: 'auto', monDiag: 'all', fanQty: 3,
  needCase: true, needFans: false, needHdd: false, needMonitor: false, needKbMouse: false, needHeadset: false, needUps: false,
  ramQty: 1, slotSearch: {},
  slots: {
    cpu: null, cooler: null, mb: null, ram: null, gpu: null, ssd: null, hdd: null, psu: null, pc_case: null,
    fans: null, monitor: null, kb_combo: null, kb: null, mouse: null, headset: null, ups: null
  }
};

function hasIntegratedGpu(p) {
  if (!p) return true;
  const raw = `${p.name || ''} ${p.tally_name || ''}`.toLowerCase();
  if (/\b(amd|ryzen|athlon)\b/i.test(raw)) {
    if (/\b\d{4}f\b/i.test(raw)) return false;
    return /\b(ryzen\s*[357]\s*\d{4}g[et]?|ryzen\s*[579]\s*[789]\d{3}|athlon)\b/i.test(raw);
  }
  return !/\b(i[3579]-?\d{4,5}k?f|245k?f|265k?f|285k?f)\b/i.test(raw);
}

function detectSocket(raw) {
  const m = raw.match(/\b(lga\s*1851|lga\s*1700|lga\s*1200|lga\s*1151|lga\s*1150|lga\s*1155|am5|am4|am3)\b/i);
  if (m) return m[1].replace(/\s+/g, '').toUpperCase();
  if (/\b(h81|b85|h87|z87|h97|z97)\b/i.test(raw)) return 'LGA1150';
  if (/\b(h110|b150|h170|z170|b250|h270|z270|h310|b360|b365|h370|z370|z390)\b/i.test(raw)) return 'LGA1151';
  if (/\b(h410|b460|h470|z490|h510|b560|h570|z590)\b/i.test(raw)) return 'LGA1200';
  if (/\b(h610|b660|h670|z690|b760|h770|z790)\b/i.test(raw)) return 'LGA1700';
  if (/\b(h810|b860|z890)\b/i.test(raw)) return 'LGA1851';
  if (/\b(a320|b350|x370|b450|x470|a520|b550|x570)\b/i.test(raw)) return 'AM4';
  if (/\b(a620|b650|x670|b840|b850|x870)\b/i.test(raw)) return 'AM5';
  if (/\bi[3579]-4\d{3}\b/i.test(raw)) return 'LGA1150';
  if (/\bi[3579]-[6789]\d{3}\b/i.test(raw)) return 'LGA1151';
  if (/\bi[3579]-1[01]\d{3}\b/i.test(raw)) return 'LGA1200';
  if (/\bi[3579]-1[234]\d{3}\b/i.test(raw)) return 'LGA1700';
  if (/\b(245k|265k|285k|ultra\s*[579])\b/i.test(raw)) return 'LGA1851';
  if (/\bryzen\s*[3579]\s*[12345]\d{3}\b/i.test(raw)) return 'AM4';
  if (/\bryzen\s*[579]\s*[789]\d{3}\b/i.test(raw)) return 'AM5';
  return '';
}

function parseCpuTdp(raw, priceUsd = 0) {
  const m = raw.match(/\b(\d{2,3})\s*(?:w|вт)\b/i);
  if (m && parseInt(m[1], 10) >= 35 && parseInt(m[1], 10) <= 320) return parseInt(m[1], 10);
  if (/\b(14900k|13900k|12900k|285k)\b/i.test(raw)) return 250;
  if (/\b(14700k|13700k|12700k|265k|9950x|7950x|7900x|9900x)\b/i.test(raw)) return 200;
  if (/\b(11700|11900|10700|9900x3d|9800x3d|7800x3d|14600k|13600k|12600k|245k|i9|ryzen\s*9)\b/i.test(raw)) return 165;
  if (/\b(i7|ryzen\s*7|7700x|5800x)\b/i.test(raw)) return 125;
  if (/\b(i5|ryzen\s*5)\b/i.test(raw)) return 85;
  if (/\b(i3|ryzen\s*3|pentium|celeron|athlon)\b/i.test(raw)) return 65;
  return priceUsd > 300 ? 150 : 75;
}

function parseGpuWatt(raw, priceUsd = 0) {
  if (/\b(5090|4090)\b/i.test(raw)) return 520;
  if (/\b(3090|7900\s*xtx)\b/i.test(raw)) return 380;
  if (/\b(5080|4080|7900\s*xt)\b/i.test(raw)) return 320;
  if (/\b(5070\s*ti|4070\s*ti|3080|7800\s*xt|9070\s*xt)\b/i.test(raw)) return 285;
  if (/\b(5070|4070|3070|7700\s*xt|6700\s*xt|9070)\b/i.test(raw)) return 240;
  if (/\b(5060\s*ti|4060\s*ti|3060\s*ti)\b/i.test(raw)) return 185;
  if (/\b(5060|4060|3060|7600|6600)\b/i.test(raw)) return 160;
  if (/\b(5050|3050|1660|1650|1050|rx\s*6500|rx\s*6400)\b/i.test(raw)) return 130;
  if (/\b(gt\s*1030|gt\s*730|gt\s*710|r5\s*230|rx\s*550)\b/i.test(raw)) return 40;
  if (priceUsd >= 900) return 260;
  if (priceUsd >= 450) return 185;
  if (priceUsd >= 200) return 135;
  return 50;
}

function parseMonitorWatt(raw) {
  if (/\b(32|34|43|49)\b/.test(raw)) return 60;
  if (/\b(27|28)\b/.test(raw)) return 42;
  return 30;
}

function parseUpsVa(raw, priceUsd = 0) {
  const vaM = raw.match(/\b(\d{3,4})\s*(?:va|ва)\b/i);
  if (vaM) return parseInt(vaM[1], 10);
  const wM = raw.match(/\b(\d{3,4})\s*(?:w|вт)\b/i);
  if (wM) return Math.round(parseInt(wM[1], 10) / 0.6);
  if (priceUsd >= 250) return 2000;
  if (priceUsd >= 140) return 1500;
  if (priceUsd >= 85) return 1000;
  if (priceUsd >= 60) return 800;
  return 650;
}

function extractPcSpecs(p) {
  const raw = `${p.name || ''} ${p.tally_name || ''} ${JSON.stringify(p.specs || {})}`.toLowerCase();
  const ramM = raw.match(/\b(ddr5|ddr4|ddr3)\b/i);
  const wattM = raw.match(/\b(\d{3,4})\s*(?:w|вт)\b/i);
  const vendor = /\b(amd|ryzen|athlon)\b/i.test(raw) ? 'AMD' : (/\b(intel|core|pentium|celeron)\b/i.test(raw) ? 'Intel' : '');
  const isGamingGpu = /\b(rtx|gtx|radeon\s*rx|arc\s*a[57])\b/i.test(raw) && !/\b(gt\s*710|gt\s*730|gt\s*1030|gt\s*610|rx\s*550)\b/i.test(raw);
  const isLiquid = /liquid|водян|сжо|aio|240|360/i.test(raw);
  return {
    socket: detectSocket(raw),
    ram: ramM ? ramM[1].toUpperCase() : '',
    watt: wattM ? parseInt(wattM[1], 10) : 0,
    tdp: parseCpuTdp(raw, p.price_usd || 0),
    gpuWatt: parseGpuWatt(raw, p.price_usd || 0),
    monWatt: parseMonitorWatt(raw),
    upsVa: parseUpsVa(raw, p.price_usd || 0),
    noIgpu: !hasIntegratedGpu(p),
    vendor,
    isGamingGpu,
    isLiquid
  };
}

function isKbMouseCombo(p) {
  const cat = (p.category || '').toUpperCase();
  const title = `${p.name || ''} ${p.tally_name || ''}`.toLowerCase();
  return cat.includes('KEYBOARD + MOUSE') || cat.includes('COMBO') ||
    /(keyboard\s*\+\s*mouse|клавиатура\s*\+\s*мышь|комплект.*клавиатур|набор.*клавиатур|combo)/i.test(title);
}

function getMainStoreStock(p) {
  const st = p.stocks || {};
  return Object.entries(st).reduce((sum, [wh, q]) => {
    const qty = Number(q) || 0;
    if (qty <= 0) return sum;
    if (/^(s1efo|s2bldl|s3mag|s4\s*second|second\s*floor)/i.test(wh.trim())) {
      return sum + qty;
    }
    return sum;
  }, 0);
}

function classifyPcComponent(p) {
  if (!p || p.used || p.realization || (p.price_usd || 0) <= 0) return '';
  if (getMainStoreStock(p) <= 0) return '';
  const cat = (p.category || '').toUpperCase();

  const title = `${p.name || ''} ${p.tally_name || ''}`.toUpperCase();

  if (cat.includes('B7 CPU FOR PC') && !title.includes('THERMAL') && !title.includes('ТЕРМО')) return 'cpu';
  if (cat.includes('B85 COOLER FOR CPU') || cat.includes('B85 LIQUID COOLING')) {
    if (cat.includes('SSD') || title.includes('THERMAL') || title.includes('ТЕРМО')) return '';
    if (title.includes('COOLER FOR CASE') || title.includes('FAN FOR CASE') || title.includes('CASE FAN')) return 'fans';
    return 'cooler';
  }
  if (cat.includes('B9 MOTHERBOARD FOR PC')) return 'mb';
  if (cat.includes('C1 RAM FOR PC') && !cat.includes('HEATSINK') && !title.includes('РАДИАТОР')) return 'ram';
  if (cat.includes('C4 VGA CARD FOR PC') && !/(RISER|EXTENDER|HOLDER|BRACKET|CABLE|УДЛИНИТЕЛЬ|ДЕРЖАТЕЛЬ)/i.test(title)) return 'gpu';

  if ((cat.includes('C3 SSD SATA') || cat.includes('C45 SSD NVME')) && !cat.includes('HEATSINK') && !title.includes('APPLE') && !title.includes('MACBOOK')) return 'ssd';
  if (cat.includes('C2 HDD INTERNAL FOR PC')) return 'hdd';
  if (cat.includes('C8 POWER SUPPLY FOR PC')) return 'psu';
  if (cat.includes('C6 CASE FOR PC') || cat.includes('C7 CASE FOR PC')) return 'pc_case';
  if (cat.includes('MONITOR') && !cat.includes('BRACKET') && !cat.includes('BLOOD')) return 'monitor';

  if (cat.includes('KEYBOARD') && !cat.includes('NOTEBOOK') && !/(STICKER|НАКЛЕЙК|COVER|НАКЛАДК|WRIST|ПОДСТАВК)/i.test(`${cat} ${title}`)) {
    return isKbMouseCombo(p) ? 'kb_combo' : 'kb';
  }
  if (cat.includes('MOUSE') && !/(PAD|КОВРИК|GLIDE|НОЖК|BATTERY)/i.test(`${cat} ${title}`) && !isKbMouseCombo(p)) {
    return 'mouse';
  }
  if ((cat.includes('HEADPHONE') || cat.includes('HEADSET')) && !/(EARPHONE|BUDS|AIRPODS|TWS|ВКЛАДЫШ|КАПЕЛЬК)/i.test(`${cat} ${title}`)) {
    return 'headset';
  }

  if (/\bUPS\b/.test(cat) || /\bИБП\b|\bUPS\b/.test(title)) {
    if (/(BATTERY|АККУМУЛЯТОР|12V\/|MINI\s*UPS|POE|CUP|MUG|BOTTLE|СТАКАН|КРУЖК|БУТЫЛ)/i.test(`${cat} ${title}`)) return '';
    return 'ups';
  }
  return '';
}

function calcPcPowerMetrics(slots) {
  let pcWatts = 0;
  if (slots.cpu) pcWatts += extractPcSpecs(slots.cpu).tdp;
  if (slots.mb) pcWatts += /z\d{3}|x\d{3}/i.test(slots.mb.name) ? 60 : (/b\d{3}/i.test(slots.mb.name) ? 50 : 40);
  if (slots.ram) pcWatts += 10 * pcState.ramQty;
  if (slots.gpu) pcWatts += extractPcSpecs(slots.gpu).gpuWatt;
  if (slots.ssd) pcWatts += 8;
  if (slots.hdd) pcWatts += 16;
  if (slots.cooler) pcWatts += extractPcSpecs(slots.cooler).isLiquid ? 22 : 8;
  if (slots.pc_case) pcWatts += 15;
  if (slots.fans) pcWatts += 4 * pcState.fanQty;

  const monWatts = slots.monitor ? extractPcSpecs(slots.monitor).monWatt : 0;
  const totalLoadWatts = pcWatts + monWatts;
  const minFloor = slots.gpu ? 450 : 350;
  const recPsu = pcWatts > 0 ? Math.max(minFloor, Math.ceil((pcWatts * 1.45) / 50) * 50) : 0;
  const recUpsVa = totalLoadWatts > 0 ? Math.max(650, Math.ceil((totalLoadWatts / 0.6) * 1.25 / 100) * 100) : 0;
  return { pcWatts, monWatts, totalLoadWatts, recPsu, recUpsVa };
}

function getInstalledPsuWatts(slots) {
  const src = slots.psu || (slots.pc_case && (slots.pc_case.category || '').toUpperCase().includes('WITH PSU') ? slots.pc_case : null);
  if (!src) return { watts: 0, label: 'Не выбран' };
  const raw = `${src.name || ''} ${src.tally_name || ''} ${JSON.stringify(src.specs || {})}`;
  const m = raw.match(/\b(\d{3,4})\s*(?:w|вт)\b/i);
  const w = m ? parseInt(m[1], 10) : 450;
  return { watts: w, label: slots.psu ? `${w} Вт` : `${w} Вт (встроен в корпус)` };
}

function getAllAvailableGpus() {
  return products.filter(p => classifyPcComponent(p) === 'gpu').sort((a, b) => (a.price_usd || 0) - (b.price_usd || 0));
}

function getPcSlotOptions(slotKey) {
  const cpuS = pcState.slots.cpu ? extractPcSpecs(pcState.slots.cpu) : null;
  const mbS = pcState.slots.mb ? extractPcSpecs(pcState.slots.mb) : null;
  const pwr = calcPcPowerMetrics(pcState.slots);
  const cpuRaw = pcState.slots.cpu ? `${pcState.slots.cpu.name} ${pcState.slots.cpu.tally_name}`.toLowerCase() : '';

  return products.filter(p => {
    if (classifyPcComponent(p) !== slotKey) return false;
    const sp = extractPcSpecs(p);
    const catU = (p.category || '').toUpperCase();
    const pRaw = `${p.name || ''} ${p.tally_name || ''}`.toLowerCase();

    if (slotKey === 'cpu' && pcState.cpuVendor !== 'all' && sp.vendor !== pcState.cpuVendor) return false;
    if (slotKey === 'cooler') {
      if (pcState.coolerType === 'liquid' && !sp.isLiquid && !catU.includes('LIQUID')) return false;
      if (pcState.coolerType === 'air' && (sp.isLiquid || catU.includes('LIQUID'))) return false;
      if (cpuS && cpuS.tdp >= 125 && sp.watt > 0 && sp.watt < cpuS.tdp) return false;
    }
    if (slotKey === 'mb') {
      if (cpuS?.socket && (!sp.socket || cpuS.socket !== sp.socket)) return false;
      if (/\bi-11\d{3}\b/.test(cpuRaw) && /\b(h410|b460)\b/.test(pRaw)) return false;
    }
    if (slotKey === 'cpu' && mbS?.socket && (!sp.socket || mbS.socket !== sp.socket)) return false;
    if (slotKey === 'ram' && mbS?.ram && (!sp.ram || mbS.ram !== sp.ram)) return false;
    if (slotKey === 'gpu') {
      if (pcState.profile === 'gaming' && !sp.isGamingGpu) return false;
      if (pcState.profile === 'office' && sp.isGamingGpu && (p.price_usd || 0) > 150) return false;
    }
    if (slotKey === 'ssd' && pcState.profile === 'gaming' && !catU.includes('NVME') && !/nvme|m\.2/i.test(p.name)) return false;
    if (slotKey === 'psu' && sp.watt > 0 && sp.watt < pwr.recPsu) return false;
    if (slotKey === 'pc_case' && pcState.profile === 'gaming' && catU.includes('WITH PSU')) return false;
    if (slotKey === 'ups' && pwr.recUpsVa > 0 && sp.upsVa < pwr.recUpsVa) return false;
    if (slotKey === 'monitor' && pcState.monDiag !== 'all') {
      if (pcState.monDiag === '32' && !/\b(32|34|43|49)\b/.test(pRaw)) return false;
      else if (pcState.monDiag !== '32' && !new RegExp(`\\b${pcState.monDiag}(?:\\.\\d)?\\b`).test(pRaw)) return false;
    }
    if (slotKey === 'fans' && getMainStoreStock(p) < pcState.fanQty) return false;
    return true;
  }).sort((a, b) => (a.price_usd || 0) - (b.price_usd || 0));
}

function calcCurrentBuildTmt() {
  return Object.entries(pcState.slots).reduce((s, [k, p]) => {
    if (!p) return s;
    const mult = k === 'ram' ? pcState.ramQty : (k === 'fans' ? pcState.fanQty : 1);
    return s + calcTmt(p.price_usd || 0) * mult;
  }, 0);
}

function autoBuildPc(options = {}) {
  const { randomize = false, keepCpu = false } = options;
  const budgetLimit = Math.max(2000, Number(pcState.budgetTmt) || 10000);
  const totalMaxUsd = budgetLimit / (getRate() * 1.05);
  const isGaming = pcState.profile === 'gaming';

  let periphShare = 0;
  if (pcState.needMonitor) periphShare += 0.16;
  if (pcState.needKbMouse) periphShare += 0.04;
  if (pcState.needHeadset) periphShare += 0.03;
  if (pcState.needUps) periphShare += 0.08;
  if (pcState.needFans) periphShare += 0.02;
  const pcUsd = totalMaxUsd * (1 - periphShare);

  const w = isGaming
    ? { cpu: 0.20, cooler: 0.04, mb: 0.12, ram: 0.08, gpu: 0.36, ssd: 0.07, psu: 0.08, pc_case: 0.05 }
    : { cpu: 0.30, cooler: 0.03, mb: 0.20, ram: 0.14, gpu: 0.00, ssd: 0.16, psu: 0.10, pc_case: 0.07 };

  const pick = (list, targetUsd) => {
    if (!list.length) return null;
    const ok = list.filter(x => (x.price_usd || 0) <= targetUsd);
    const pool = ok.length ? ok : [list[0]];
    if (randomize && pool.length > 1) {
      const topSlice = pool.slice(Math.max(0, pool.length - 4));
      return topSlice[Math.floor(Math.random() * topSlice.length)];
    }
    return pool[pool.length - 1];
  };

  const savedCpu = keepCpu ? pcState.slots.cpu : null;
  pcState.slots = {
    cpu: savedCpu, cooler: null, mb: null, ram: null, gpu: null, ssd: null, hdd: null, psu: null, pc_case: null,
    fans: null, monitor: null, kb_combo: null, kb: null, mouse: null, headset: null, ups: null
  };

  const allCpus = getPcSlotOptions('cpu');
  const igpuCpus = allCpus.filter(hasIntegratedGpu);
  if (!savedCpu) {
    const cpuPool = isGaming ? allCpus : (igpuCpus.length ? igpuCpus : allCpus);
    pcState.slots.cpu = pick(cpuPool, pcUsd * w.cpu);
  }
  const cpu = pcState.slots.cpu;

  pcState.slots.cooler = pick(getPcSlotOptions('cooler'), pcUsd * w.cooler);
  pcState.slots.mb = pick(getPcSlotOptions('mb'), pcUsd * w.mb);

  const ramOpts = getPcSlotOptions('ram');
  const wantDual = pcState.ramPref === 'dual' || (pcState.ramPref === 'auto' && isGaming);
  if (pcState.ramPref === 'single') {
    pcState.slots.ram = pick(ramOpts, pcUsd * w.ram);
    pcState.ramQty = 1;
  } else {
    const dualRams = ramOpts.filter(r => getMainStoreStock(r) >= 2 && (r.price_usd || 0) * 2 <= pcUsd * w.ram * 1.25);
    if (dualRams.length && (wantDual || pcState.ramPref === 'auto')) {
      pcState.slots.ram = pick(dualRams, (pcUsd * w.ram * 1.25) / 2);
      pcState.ramQty = 2;
    } else {
      pcState.slots.ram = pick(ramOpts, pcUsd * w.ram);
      pcState.ramQty = 1;
    }
  }
  const allGpus = getAllAvailableGpus();
  const gamingGpus = getPcSlotOptions('gpu');
  if (isGaming) {
    pcState.slots.gpu = pick(gamingGpus.length ? gamingGpus : allGpus, pcUsd * w.gpu);
  } else if (cpu && !hasIntegratedGpu(cpu)) {
    pcState.slots.gpu = allGpus.length ? allGpus[0] : null;
  }

  pcState.slots.ssd = pick(getPcSlotOptions('ssd'), pcUsd * w.ssd);
  if (pcState.needHdd) pcState.slots.hdd = pick(getPcSlotOptions('hdd'), pcUsd * 0.06);

  let usedCaseWithPsu = false;
  if (pcState.needCase) {
    const cases = getPcSlotOptions('pc_case');
    if (!isGaming && !pcState.slots.gpu) {
      const caseWithPsu = cases.filter(c => (c.category || '').toUpperCase().includes('WITH PSU'));
      if (caseWithPsu.length) {
        pcState.slots.pc_case = pick(caseWithPsu, pcUsd * (w.pc_case + w.psu));
        usedCaseWithPsu = true;
      }
    }
    if (!usedCaseWithPsu) pcState.slots.pc_case = pick(cases, pcUsd * w.pc_case);
  }
  if (!usedCaseWithPsu) pcState.slots.psu = pick(getPcSlotOptions('psu'), pcUsd * w.psu);

  if (pcState.needFans) {
    const fanOpts = getPcSlotOptions('fans');
    pcState.slots.fans = pick(fanOpts, (totalMaxUsd * 0.025) / pcState.fanQty);
  }
  if (pcState.needMonitor) {
    const mons = getPcSlotOptions('monitor');
    const prefMons = isGaming ? mons.filter(m => /120|144|165|180|240/i.test(m.name)) : mons;
    pcState.slots.monitor = pick(prefMons.length ? prefMons : mons, totalMaxUsd * 0.16);
  }
  if (pcState.needKbMouse) {
    const combos = getPcSlotOptions('kb_combo');
    if (pcState.kbMode === 'combo' && combos.length) {
      pcState.slots.kb_combo = pick(combos, totalMaxUsd * 0.04);
    } else {
      pcState.slots.kb = pick(getPcSlotOptions('kb'), totalMaxUsd * 0.025);
      pcState.slots.mouse = pick(getPcSlotOptions('mouse'), totalMaxUsd * 0.015);
    }
  }
  if (pcState.needHeadset) pcState.slots.headset = pick(getPcSlotOptions('headset'), totalMaxUsd * 0.03);
  if (pcState.needUps) pcState.slots.ups = pick(getPcSlotOptions('ups'), totalMaxUsd * 0.09);

  const trimOrder = isGaming
    ? ['gpu', 'monitor', ...(keepCpu ? [] : ['cpu']), 'mb', 'ram', 'ssd', 'ups', 'pc_case', 'kb_combo', 'kb', 'mouse', 'headset', 'fans', 'cooler', 'psu']
    : ['monitor', ...(keepCpu ? [] : ['cpu']), 'mb', 'ram', 'ssd', 'ups', 'pc_case', 'kb_combo', 'kb', 'mouse', 'headset', 'fans', 'cooler', 'psu'];

  for (let pass = 0; pass < 25; pass++) {
    if (calcCurrentBuildTmt() <= budgetLimit) break;
    let reduced = false;
    for (const key of trimOrder) {
      const curItem = pcState.slots[key];
      if (!curItem) continue;
      if (key === 'ram' && pcState.ramQty === 2 && pcState.ramPref !== 'dual') {
        pcState.ramQty = 1;
        reduced = true;
        break;
      }
      let opts = key === 'gpu' ? allGpus : getPcSlotOptions(key);
      if (key === 'cpu' && !isGaming && igpuCpus.length) opts = opts.filter(hasIntegratedGpu);
      const cheaper = opts.filter(x => (x.price_usd || 0) < (curItem.price_usd || 0));
      if (cheaper.length) {
        pcState.slots[key] = cheaper[cheaper.length - 1];
        if (key === 'cpu' && !hasIntegratedGpu(pcState.slots.cpu) && !pcState.slots.gpu && allGpus.length) {
          pcState.slots.gpu = allGpus[0];
        }
        reduced = true;
        break;
      }
    }
    if (!reduced) break;
  }

  if (pcState.slots.cpu && !hasIntegratedGpu(pcState.slots.cpu) && !pcState.slots.gpu && allGpus.length) {
    pcState.slots.gpu = allGpus[0];
  }
}

const PC_SLOT_LABELS = {
  cpu: '1. Процессор (CPU)', cooler: '2. Охлаждение CPU', mb: '3. Материнская плата',
  ram: '4. Оперативная память', gpu: '5. Видеокарта', ssd: '6. Накопитель SSD',
  hdd: '6б. Жёсткий диск HDD', psu: '7. Блок питания', pc_case: '8. Корпус ПК',
  fans: '8б. Вентиляторы корпуса', monitor: '9. Монитор', kb_combo: '10. Комплект (Клава + Мышь)',
  kb: '10. Клавиатура', mouse: '11. Мышь', headset: '12. Наушники / Гарнитура', ups: '13. ИБП (UPS)'
};

function copyPcProposalText() {
  const pwr = calcPcPowerMetrics(pcState.slots);
  const psuInfo = getInstalledPsuWatts(pcState.slots);
  const lines = [`🖥️ *Конфигурация ПК — Ak Yol Computers* (${pcState.profile === 'gaming' ? 'Игровой' : 'Офисный'})`, ''];
  let n = 1;
  Object.entries(pcState.slots).forEach(([k, p]) => {
    if (!p) return;
    const qty = k === 'ram' ? pcState.ramQty : (k === 'fans' ? pcState.fanQty : 1);
    const sumTmt = calcTmt(p.price_usd || 0) * qty;
    lines.push(`${n++}. ${p.tally_name || p.name}${qty > 1 ? ` × ${qty} шт.` : ''} — *${fmt(sumTmt, 0)} TMT*`);
  });
  lines.push('');
  lines.push(`⚡ Нагрузка системы: ~${pwr.totalLoadWatts} Вт (БП: ${psuInfo.label}, рек. ИБП от ${pwr.recUpsVa} VA)`);
  lines.push(`💰 *ИТОГО: ${fmt(calcCurrentBuildTmt(), 0)} TMT*`);
  navigator.clipboard.writeText(lines.join('\n'));
  showToast('Коммерческое предложение скопировано!');
}

function exportPcToExcel() {
  const rows = [['№', 'Компонент', 'Артикул Tally', 'Наименование в Tally', 'Наименование на сайте', 'Кол-во', 'Цена TMT', 'Сумма TMT', 'Сумма USD']];
  let idx = 1;
  let sumTmt = 0;
  let sumUsd = 0;

  Object.entries(pcState.slots).forEach(([key, p]) => {
    if (!p) return;
    const qty = key === 'ram' ? pcState.ramQty : (key === 'fans' ? pcState.fanQty : 1);
    const tmtUnit = calcTmt(p.price_usd || 0);
    const usdUnit = Number(p.price_usd || 0);
    const lineTmt = tmtUnit * qty;
    const lineUsd = usdUnit * qty;
    sumTmt += lineTmt;
    sumUsd += lineUsd;
    rows.push([
      idx++,
      (PC_SLOT_LABELS[key] || key).replace(/^\d+б?\.\s*/, ''),
      p.sku || '',
      p.tally_name || p.name || '',
      p.name || '',
      qty,
      tmtUnit,
      lineTmt,
      lineUsd.toFixed(2).replace('.', ',')
    ]);
  });

  rows.push(['', '', '', 'ИТОГО ПО СБОРКЕ:', '', '', '', sumTmt, sumUsd.toFixed(2).replace('.', ',')]);
  const csvContent = '\uFEFF' + rows.map(r => r.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(';')).join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `Sborka_PC_${sumTmt}_TMT.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
  showToast('Файл сметы для Excel скачан');
}
function renderPcBuilder() {
  if (pcState.slots.cpu && !hasIntegratedGpu(pcState.slots.cpu) && !pcState.slots.gpu) {
    const gpus = getAllAvailableGpus();
    if (gpus.length) pcState.slots.gpu = gpus[0];
  }
  const chosen = Object.values(pcState.slots).filter(Boolean);
  const totalQty = Object.entries(pcState.slots).reduce((s, [k, p]) => s + (p ? (k === 'ram' ? pcState.ramQty : (k === 'fans' ? pcState.fanQty : 1)) : 0), 0);
  const totalUsd = Object.entries(pcState.slots).reduce((s, [k, p]) => s + (p ? (p.price_usd || 0) * (k === 'ram' ? pcState.ramQty : (k === 'fans' ? pcState.fanQty : 1)) : 0), 0);
  const totalTmt = calcCurrentBuildTmt();
  const diffTmt = (Number(pcState.budgetTmt) || 0) - totalTmt;
  const pwr = calcPcPowerMetrics(pcState.slots);
  const psuInfo = getInstalledPsuWatts(pcState.slots);
  const upsSpecs = pcState.slots.ups ? extractPcSpecs(pcState.slots.ups) : null;
  const caseHasPsu = pcState.slots.pc_case && (pcState.slots.pc_case.category || '').toUpperCase().includes('WITH PSU');

  const slotDefs = [
    { key: 'cpu', label: PC_SLOT_LABELS.cpu },
    { key: 'cooler', label: pcState.coolerType === 'liquid' ? '2. Водяное охлаждение (СЖО)' : '2. Охлаждение CPU (Воздух)' },
    { key: 'mb', label: PC_SLOT_LABELS.mb },
    { key: 'ram', label: PC_SLOT_LABELS.ram },
    { key: 'gpu', label: PC_SLOT_LABELS.gpu },
    { key: 'ssd', label: pcState.profile === 'gaming' ? '6. Накопитель SSD NVMe' : '6. Накопитель SSD' },
    ...(pcState.needHdd ? [{ key: 'hdd', label: PC_SLOT_LABELS.hdd }] : []),
    ...(!caseHasPsu ? [{ key: 'psu', label: `7. Блок питания (рек. от ${pwr.recPsu}W)` }] : []),
    ...(pcState.needCase ? [{ key: 'pc_case', label: PC_SLOT_LABELS.pc_case }] : []),
    ...(pcState.needFans ? [{ key: 'fans', label: `8б. Вентиляторы корпуса (${pcState.fanQty} шт.)` }] : []),
    ...(pcState.needMonitor ? [{ key: 'monitor', label: PC_SLOT_LABELS.monitor }] : []),
    ...(pcState.needKbMouse ? (
      pcState.kbMode === 'combo'
        ? [{ key: 'kb_combo', label: PC_SLOT_LABELS.kb_combo }]
        : [{ key: 'kb', label: PC_SLOT_LABELS.kb }, { key: 'mouse', label: PC_SLOT_LABELS.mouse }]
    ) : []),
    ...(pcState.needHeadset ? [{ key: 'headset', label: PC_SLOT_LABELS.headset }] : []),
    ...(pcState.needUps ? [{ key: 'ups', label: `13. ИБП / UPS (рек. от ${pwr.recUpsVa} VA)` }] : [])
  ];

  const issues = [];
  const cpuS = pcState.slots.cpu ? extractPcSpecs(pcState.slots.cpu) : null;
  const mbS = pcState.slots.mb ? extractPcSpecs(pcState.slots.mb) : null;
  const ramS = pcState.slots.ram ? extractPcSpecs(pcState.slots.ram) : null;
  if (cpuS?.socket && mbS?.socket && cpuS.socket !== mbS.socket) issues.push(`Несовместимый сокет: CPU (${cpuS.socket}) ≠ Плата (${mbS.socket})`);
  if (mbS?.ram && ramS?.ram && mbS.ram !== ramS.ram) issues.push(`Несовместимая ОЗУ: Плата (${mbS.ram}) ≠ Память (${ramS.ram})`);
  if (psuInfo.watts > 0 && psuInfo.watts < pwr.recPsu) issues.push(`Слабый БП (${psuInfo.label}) — для ПК (${pwr.pcWatts} Вт) нужен БП от ${pwr.recPsu}W`);
  if (upsSpecs && upsSpecs.upsVa < pwr.recUpsVa) issues.push(`Слабый ИБП (${upsSpecs.upsVa} VA) — для нагрузки ${pwr.totalLoadWatts} Вт нужен ИБП от ${pwr.recUpsVa} VA`);

  return `${titleBlock('Инженерная сборка ПК и рабочего места', 'Подбор под бюджет, под выбранный процессор, случайные варианты, СЖО и вентиляторы')}
    <div class="card panel fade-in" style="margin-bottom:14px">
      <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end;margin-bottom:10px">
        <div><label class="field-label">Бюджет (TMT)</label><input class="field" type="number" step="500" data-field="pc-budget" value="${pcState.budgetTmt}" style="width:130px"></div>
        <div><label class="field-label">Профиль</label><div class="btn-group">
          <button type="button" data-action="pc-profile" data-value="office" class="${pcState.profile === 'office' ? 'selected' : ''}">Офисный</button>
          <button type="button" data-action="pc-profile" data-value="gaming" class="${pcState.profile === 'gaming' ? 'selected' : ''}">Игровой</button>
        </div></div>
        <div><label class="field-label">Платформа</label><div class="btn-group">
          <button type="button" data-action="pc-vendor" data-value="all" class="${pcState.cpuVendor === 'all' ? 'selected' : ''}">Все</button>
          <button type="button" data-action="pc-vendor" data-value="Intel" class="${pcState.cpuVendor === 'Intel' ? 'selected' : ''}">Intel</button>
          <button type="button" data-action="pc-vendor" data-value="AMD" class="${pcState.cpuVendor === 'AMD' ? 'selected' : ''}">AMD</button>
        </div></div>
        <div><label class="field-label">Охлаждение</label><div class="btn-group">
          <button type="button" data-action="pc-cooler-type" data-value="air" class="${pcState.coolerType === 'air' ? 'selected' : ''}">🌀 Воздух</button>
          <button type="button" data-action="pc-cooler-type" data-value="liquid" class="${pcState.coolerType === 'liquid' ? 'selected' : ''}">❄️ Водянка</button>
        </div></div>
        <div><label class="field-label">ОЗУ (RAM)</label><div class="btn-group">
          <button type="button" data-action="pc-ram-pref" data-value="auto" class="${pcState.ramPref === 'auto' ? 'selected' : ''}">Авто</button>
          <button type="button" data-action="pc-ram-pref" data-value="single" class="${pcState.ramPref === 'single' ? 'selected' : ''}">1 шт.</button>
          <button type="button" data-action="pc-ram-pref" data-value="dual" class="${pcState.ramPref === 'dual' ? 'selected' : ''}">2 шт.</button>
        </div></div>
      </div>

      <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px">
        <button type="button" class="btn btn-primary" data-action="pc-autobuild">⚡ Автоподбор</button>
        <button type="button" class="btn" data-action="pc-random">🎲 Случайный вариант</button>
        <button type="button" class="btn" data-action="pc-by-cpu" ${pcState.slots.cpu ? '' : 'disabled'} title="Сначала выберите процессор в слоте №1">🔒 Собрать под выбранный CPU</button>
        <button type="button" class="btn" data-action="pc-reset">Очистить</button>
      </div>

      <div style="display:flex;gap:14px;flex-wrap:wrap;align-items:center;font-size:13px">
        <label style="cursor:pointer;display:flex;align-items:center;gap:5px"><input type="checkbox" data-field="pc-need-case" ${pcState.needCase ? 'checked' : ''}> Корпус</label>
        <label style="cursor:pointer;display:flex;align-items:center;gap:5px"><input type="checkbox" data-field="pc-need-fans" ${pcState.needFans ? 'checked' : ''}> 🌀 Фаны</label>
        ${pcState.needFans ? `<div class="btn-group">${[1, 2, 3, 4].map(n => `<button type="button" data-action="pc-fan-qty" data-value="${n}" class="${pcState.fanQty === n ? 'selected' : ''}" style="padding:2px 8px;font-size:11px">${n}</button>`).join('')}</div>` : ''}
        <label style="cursor:pointer;display:flex;align-items:center;gap:5px"><input type="checkbox" data-field="pc-need-hdd" ${pcState.needHdd ? 'checked' : ''}> + HDD</label>
        <label style="cursor:pointer;display:flex;align-items:center;gap:5px"><input type="checkbox" data-field="pc-need-monitor" ${pcState.needMonitor ? 'checked' : ''}> 🖥️ Монитор</label>
        ${pcState.needMonitor ? `<select class="field" data-field="pc-mon-diag" style="width:auto;padding:3px 8px;font-size:12px"><option value="all" ${pcState.monDiag === 'all' ? 'selected' : ''}>Любая диаг.</option><option value="22" ${pcState.monDiag === '22' ? 'selected' : ''}>22"</option><option value="24" ${pcState.monDiag === '24' ? 'selected' : ''}>24"</option><option value="27" ${pcState.monDiag === '27' ? 'selected' : ''}>27"</option><option value="32" ${pcState.monDiag === '32' ? 'selected' : ''}>32"+</option></select>` : ''}
        <label style="cursor:pointer;display:flex;align-items:center;gap:5px"><input type="checkbox" data-field="pc-need-kbmouse" ${pcState.needKbMouse ? 'checked' : ''}> ⌨️ Клава+Мышь</label>
        <label style="cursor:pointer;display:flex;align-items:center;gap:5px"><input type="checkbox" data-field="pc-need-headset" ${pcState.needHeadset ? 'checked' : ''}> 🎧 Наушники</label>
        <label style="cursor:pointer;display:flex;align-items:center;gap:5px"><input type="checkbox" data-field="pc-need-ups" ${pcState.needUps ? 'checked' : ''}> 🔋 ИБП</label>
      </div>

      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
        <span class="chip">⚡ Нагрузка ПК: <strong>~${pwr.pcWatts} Вт</strong>${pwr.monWatts ? ` (+ монитор ${pwr.monWatts} Вт = <strong>${pwr.totalLoadWatts} Вт</strong>)` : ''}</span>
        <span class="chip">🔌 Установленный БП: <strong>${esc(psuInfo.label)}</strong> (рек. от <strong>${pwr.recPsu} Вт</strong>)</span>
        <span class="chip">🔋 Рекомендуемый ИБП: <strong>от ${pwr.recUpsVa} VA</strong></span>
      </div>

      ${issues.length ? `<div style="margin-top:10px;padding:10px;background:#FEF2F2;border:1px solid #FECACA;border-radius:8px;color:#B91C1C;font-size:13px">${issues.map(i => `⚠️ ${esc(i)}`).join('<br>')}</div>`
        : (chosen.length ? `<div style="margin-top:10px;padding:8px 10px;background:#ECFDF5;border:1px solid #A7F3D0;border-radius:8px;color:#047857;font-size:13px">✅ Все комплектующие совместимы и сбалансированы</div>` : '')}
    </div>

    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:14px;align-items:start">
      <div class="card panel" style="display:flex;flex-direction:column;gap:10px">
        ${slotDefs.map(s => {
          const cur = pcState.slots[s.key];
          const baseOpts = s.key === 'gpu' ? getAllAvailableGpus() : getPcSlotOptions(s.key);
          const qSlot = (pcState.slotSearch[s.key] || '').trim().toLowerCase();
          const filteredOpts = qSlot
            ? baseOpts.filter(it => `${it.tally_name || ''} ${it.name || ''} ${it.sku || ''}`.toLowerCase().includes(qSlot))
            : baseOpts;
          const merged = cur && !filteredOpts.some(x => x.id === cur.id) ? [cur, ...filteredOpts] : filteredOpts;
          const mult = s.key === 'ram' ? pcState.ramQty : (s.key === 'fans' ? pcState.fanQty : 1);

          return `<div style="padding:10px;border:1px solid var(--border);border-radius:10px;background:var(--chip-bg)">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;gap:6px;flex-wrap:wrap">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                <span style="font-size:12px;font-weight:700;color:var(--muted)">${s.label} (${filteredOpts.length})</span>
                ${s.key === 'ram' && cur ? `<div class="btn-group">
                  <button type="button" data-action="pc-ram-qty" data-value="1" class="${pcState.ramQty === 1 ? 'selected' : ''}" style="padding:2px 8px;font-size:11px">1 шт.</button>
                  <button type="button" data-action="pc-ram-qty" data-value="2" class="${pcState.ramQty === 2 ? 'selected' : ''}" style="padding:2px 8px;font-size:11px">2 шт. (Dual)</button>
                </div>` : ''}
                ${(s.key === 'kb_combo' || s.key === 'kb') ? `<div class="btn-group">
                  <button type="button" data-action="pc-kb-mode" data-value="combo" class="${pcState.kbMode === 'combo' ? 'selected' : ''}" style="padding:2px 8px;font-size:11px">Комплект</button>
                  <button type="button" data-action="pc-kb-mode" data-value="separate" class="${pcState.kbMode === 'separate' ? 'selected' : ''}" style="padding:2px 8px;font-size:11px">Раздельно</button>
                </div>` : ''}
              </div>
              ${cur ? `<strong style="font-size:13px;color:var(--primary)">${fmt(calcTmt(cur.price_usd) * mult, 0)} TMT <span class="muted" style="font-weight:400">($${fmt(cur.price_usd * mult)})</span></strong>` : ''}
            </div>
            <div style="display:flex;gap:6px;align-items:center;margin-bottom:6px">
              <input class="field" data-field="pc-slot-search" data-slot="${s.key}" value="${escapeAttr(pcState.slotSearch[s.key] || '')}" placeholder="🔎 Быстрый поиск внутри слота (модель, артикул Tally)..." style="padding:5px 9px;font-size:0.8rem">
              ${qSlot ? `<button type="button" class="btn" data-action="pc-clear-slot-search" data-slot="${s.key}" style="padding:4px 8px;font-size:0.78rem">✕</button>` : ''}
            </div>
            <div style="display:flex;gap:8px;align-items:center">
              ${cur?.image ? `<img src="${escapeAttr(cur.image)}" onerror="this.style.display='none'" style="width:40px;height:40px;object-fit:contain;background:#fff;border-radius:6px;padding:2px;flex-shrink:0">` : ''}
              <select class="field" data-field="pc-select-slot" data-slot="${s.key}">
                <option value="">— Не выбрано —</option>
                ${merged.map(it => {
                  const tallyTitle = it.tally_name || it.name || '';
                  return `<option value="${escapeAttr(it.id)}" ${cur?.id === it.id ? 'selected' : ''}>${esc(tallyTitle)} — ${fmt(calcTmt(it.price_usd), 0)} TMT ($${fmt(it.price_usd)})</option>`;
                }).join('')}
              </select>
            </div>
          </div>`;
        }).join('')}
      </div>

      <div class="card panel" style="position:sticky;top:70px">
        <div style="font-weight:800;font-size:16px;margin-bottom:12px">Итоговая сводка</div>
        <div style="display:flex;justify-content:space-between;font-size:14px;margin-bottom:6px"><span class="muted">Позиций выбрано:</span><strong>${totalQty} шт.</strong></div>
        <div style="display:flex;justify-content:space-between;font-size:14px;margin-bottom:6px"><span class="muted">Потребление ПК / Всего:</span><strong>~${pwr.pcWatts} Вт / ~${pwr.totalLoadWatts} Вт</strong></div>
        <div style="display:flex;justify-content:space-between;font-size:14px;margin-bottom:6px"><span class="muted">Установленный БП:</span><strong>${esc(psuInfo.label)}</strong></div>
        <div style="display:flex;justify-content:space-between;font-size:14px;margin-bottom:6px"><span class="muted">Рекомендуемый БП / ИБП:</span><strong>от ${pwr.recPsu}W / от ${pwr.recUpsVa}VA</strong></div>
        <div style="border-top:1px solid var(--border);margin:10px 0;padding-top:10px">
          <div style="display:flex;justify-content:space-between;font-size:19px;color:var(--primary);font-weight:800"><span>Итого TMT:</span><span>${fmt(totalTmt, 0)} TMT</span></div>
          <div class="muted" style="display:flex;justify-content:space-between;font-size:13px;margin:4px 0"><span>В долларах (курс ${getRate()}):</span><strong>$${fmt(totalUsd)}</strong></div>
          <div style="display:flex;justify-content:space-between;font-size:13px;color:${diffTmt >= 0 ? '#10B981' : '#EF4444'};margin-bottom:14px"><span id="pcDiffLabel">${diffTmt >= 0 ? 'Остаток бюджета:' : 'Превышение:'}</span><strong id="pcDiffVal">${fmt(Math.abs(diffTmt), 0)} TMT</strong></div>
          <button type="button" class="btn btn-primary" style="width:100%;padding:11px" data-action="pc-to-quote" ${chosen.length ? '' : 'disabled'}>🛒 Добавить всё в корзину</button>
          <button type="button" class="btn" style="width:100%;padding:10px;margin-top:8px" data-action="pc-copy-kp" ${chosen.length ? '' : 'disabled'}>📋 Скопировать КП для клиента</button>
          <button type="button" class="btn" style="width:100%;padding:10px;margin-top:8px" data-action="pc-excel" ${chosen.length ? '' : 'disabled'}>📊 Скачать смету в Excel (Tally)</button>
        </div>
      </div>
    </div>`;
}


let whTab = 'S1EFO';

function renderWarehouses() {
  const tabs = ['S1EFO', 'S2BLDL', 'S3MAG', 'S4 SECOND FLOOR', 'S NEW PRIHOD', 'Z STORE B/U', 'REALIZATION'];
  const list = products.filter(p => whTab === 'REALIZATION' ? p.realization : ((p.stocks || {})[whTab] || 0) > 0);
  return `${titleBlock('Склады, приход и реализация', 'Остатки по точкам хранения и контрагентам')}
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:14px">${tabs.map(t => `<button type="button" class="btn ${whTab === t ? 'btn-primary' : ''}" style="font-size:12px" data-action="wh-tab" data-value="${escapeAttr(t)}">${t === 'REALIZATION' ? 'Реализация' : esc(t)}</button>`).join('')}</div>
    <div class="muted" style="font-size:13px;margin-bottom:10px">Позиций: <strong>${list.length}</strong></div>
    ${list.length ? `<div class="product-grid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(270px,1fr));gap:12px">${list.slice(0, 80).map(productCard).join('')}</div>` : emptyState('На выбранном складе пусто', '')}`;
}

function renderContacts() {
  return `${titleBlock('База контактов', 'Водители, кладовщики и реализаторы')}
    <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px">
      ${contacts.length ? contacts.map(c => `<div class="card panel">
        <div style="font-size:11px;color:var(--primary);font-weight:700">${esc(c.role || 'Сотрудник')} ${c.warehouse ? `· ${esc(c.warehouse)}` : ''}</div>
        <div style="font-size:16px;font-weight:700;margin:4px 0">${esc(c.name)}</div>
        <div class="muted" style="font-size:13px;margin-bottom:10px">${esc(c.phone || 'Телефон не указан')}</div>
        ${c.phone ? `<a href="tel:${escapeAttr(c.phone)}" class="btn btn-primary" style="text-decoration:none;font-size:12px">📞 Позвонить</a>` : ''}
      </div>`).join('') : emptyState('Список контактов пуст', 'Добавьте контакты в 01_INPUT/contacts.csv.')}
    </div>`;
}

function renderQuote() {
  const totalUsd = quoteCart.reduce((s, x) => s + (x.price_usd || 0) * x.qty, 0);
  const totalTmt = quoteCart.reduce((s, x) => s + calcTmt(x.price_usd || 0) * x.qty, 0);
  return `${titleBlock('Корзина', 'Расчёт заказа для клиента (курс ' + getRate() + ')')}
    <div class="card panel">
      ${quoteCart.length ? `${quoteCart.map((x, idx) => `<div style="display:flex;justify-content:space-between;align-items:center;padding:10px 0;border-bottom:1px solid var(--border);gap:10px">
        <div style="min-width:0">
          <div style="font-weight:600;font-size:13px">${esc(x.name)}</div>
          <div class="muted" style="font-size:11px">${esc(x.sku)} · ${fmt(calcTmt(x.price_usd), 0)} TMT ($${fmt(x.price_usd)}) × ${x.qty} шт.</div>
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-shrink:0">
          <button type="button" class="btn" style="padding:3px 8px" data-action="q-dec" data-idx="${idx}">−</button>
          <strong>${x.qty}</strong>
          <button type="button" class="btn" style="padding:3px 8px" data-action="q-inc" data-idx="${idx}">+</button>
          <button type="button" class="btn" style="padding:3px 8px;color:#EF4444" data-action="q-del" data-idx="${idx}">✕</button>
        </div>
      </div>`).join('')}
      <div style="margin-top:14px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px">
        <div>
          <div style="font-size:18px;font-weight:800;color:var(--primary)">Итого: ${fmt(totalTmt, 0)} TMT</div>
          <div class="muted" style="font-size:13px">В долларах: <strong>$${fmt(totalUsd)}</strong></div>
        </div>
        <div style="display:flex;gap:8px">
          <button type="button" class="btn btn-primary" data-action="q-copy">📋 Скопировать заказ</button>
          <button type="button" class="btn" data-action="q-clear">Очистить</button>
        </div>
      </div>` : emptyState('Корзина пуста', 'Добавляйте товары из каталога, подборщиков или сборки ПК.')}
    </div>`;
}

function renderModeration() {
  return `${titleBlock('Модерация сайта', 'Товары в наличии в Tally, скрытые на витрине')}
    <div class="card panel">
      <div class="muted" style="font-size:13px;margin-bottom:10px">Замечаний: <strong>${modErrors.length}</strong></div>
      ${modErrors.length ? modErrors.slice(0, 150).map(e => `<div style="padding:8px 0;border-bottom:1px solid var(--border);font-size:13px"><strong>${esc(e.source)}</strong>: ${esc(e.message)}</div>`).join('') : emptyState('Ошибок модерации нет', '')}
    </div>`;
}

function renderSettings() {
  const themes = [
    { id: 'light', label: '☀️ Светлая' },
    { id: 'dark', label: '🌙 Тёмная' },
    { id: 'tally', label: '📗 Tally' },
    { id: 'excel', label: '📊 Excel' }
  ];
  const accents = ['', '#2563EB', '#107C41', '#2B7A53', '#7C3AED', '#EA580C', '#0891B2'];
  const borders = ['', '#94A3B8', '#3B82F6', '#10B981', '#F59E0B', '#8B5CF6'];

  return `${titleBlock('Оформление и настройки', 'Выбор темы (Светлая, Тёмная, Tally, Excel), цвета обводки и размера текста')}
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:14px">
      <div class="card panel">
        <div style="font-weight:700;margin-bottom:10px">Стиль оформления (4 темы)</div>
        <div class="btn-group">
          ${themes.map(t => `<button type="button" data-action="set-theme" data-value="${t.id}" class="${appTheme === t.id ? 'selected' : ''}">${t.label}</button>`).join('')}
        </div>
        <div style="margin-top:14px;font-weight:700;font-size:13px;margin-bottom:6px">Цвет акцента и кнопок</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
          ${accents.map(c => `<button type="button" data-action="ui-accent" data-value="${c}" style="width:28px;height:28px;border-radius:50%;border:2px solid ${uiPrefs.accent === c ? 'var(--text)' : 'var(--border)'};background:${c || 'var(--chip-bg)'};cursor:pointer" title="${c || 'По умолчанию'}">${c ? '' : '↺'}</button>`).join('')}
        </div>
        <div style="margin-top:14px;font-weight:700;font-size:13px;margin-bottom:6px">Цвет обводки карточек</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
          ${borders.map(c => `<button type="button" data-action="ui-border" data-value="${c}" style="width:28px;height:28px;border-radius:8px;border:3px solid ${c || 'var(--border)'};background:var(--card);cursor:pointer" title="${c || 'По умолчанию'}">${c ? '' : '↺'}</button>`).join('')}
        </div>
      </div>
      <div class="card panel">
        <div style="font-weight:700;margin-bottom:10px">Отображение каталога и складов</div>
        <div style="margin-bottom:12px">
          <label class="field-label">Структура категорий каталога</label>
          <div class="btn-group">
            <button type="button" data-action="ui-cat-mode" data-value="tally" class="${uiPrefs.catalogMode !== 'site' ? 'selected' : ''}">Как в Tally (по умолчанию)</button>
            <button type="button" data-action="ui-cat-mode" data-value="site" class="${uiPrefs.catalogMode === 'site' ? 'selected' : ''}">Как на сайте</button>
          </div>
        </div>
        <label class="field-label">Видимые группы складов на карточках</label>
        <div style="display:flex;flex-direction:column;gap:6px;font-size:0.88rem">
          ${Object.entries(WAREHOUSE_GROUPS).map(([k, cfg]) => {
            const checked = (uiPrefs.activeWhGroups || ['akyol', 'efo', 'realiz']).includes(k);
            return `<label style="display:flex;align-items:center;gap:8px;cursor:pointer">
              <input type="checkbox" data-field="ui-wh-group" data-group="${k}" ${checked ? 'checked' : ''}>
              <span><strong>${esc(cfg.label)}</strong></span>
            </label>`;
          }).join('')}
        </div>
      </div>

      <div class="card panel">
        <div style="font-weight:700;margin-bottom:10px">Комфорт чтения и форма карточек</div>
        <div style="margin-bottom:12px">
          <label class="field-label">Размер шрифта</label>
          <div class="btn-group">
            <button type="button" data-action="ui-font" data-value="0.92" class="${uiPrefs.fontScale === '0.92' ? 'selected' : ''}">Компактный</button>
            <button type="button" data-action="ui-font" data-value="1" class="${uiPrefs.fontScale === '1' ? 'selected' : ''}">Обычный</button>
            <button type="button" data-action="ui-font" data-value="1.12" class="${uiPrefs.fontScale === '1.12' ? 'selected' : ''}">Крупный</button>
          </div>
        </div>
        <div style="margin-bottom:12px">
          <label class="field-label">Скругление углов</label>
          <div class="btn-group">
            <button type="button" data-action="ui-radius" data-value="4" class="${uiPrefs.radius === '4' ? 'selected' : ''}">Строгие (Excel)</button>
            <button type="button" data-action="ui-radius" data-value="14" class="${uiPrefs.radius === '14' ? 'selected' : ''}">Мягкие</button>
            <button type="button" data-action="ui-radius" data-value="20" class="${uiPrefs.radius === '20' ? 'selected' : ''}">Плавные</button>
          </div>
        </div>
        <button type="button" class="btn" data-action="ui-reset">Сбросить стиль по умолчанию</button>
      </div>

      ${authState.canAdmin ? `<div class="card panel">
        <div style="font-weight:700;margin-bottom:10px">Курс валюты и база (Админ)</div>
        <div style="display:flex;gap:8px;margin-bottom:12px">
          <input id="storeRateInput" class="field" type="number" step="0.1" value="${getRate()}">
          <button type="button" class="btn btn-primary" data-action="save-rates">Курс</button>
        </div>
        <div style="display:flex;gap:8px;margin-bottom:10px">
          <input id="driveIdInput" class="field" value="${escapeAttr(localStorage.getItem('GDRIVE_FILE_ID') || DEFAULT_DRIVE_ID)}">
          <button type="button" class="btn btn-primary" data-action="save-drive">ID</button>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="btn btn-primary" data-action="sync-drive">☁️ Google Drive</button>
          <label class="btn" style="cursor:pointer">📁 Импорт файла<input type="file" id="manualFileInput" accept=".gz,.json" style="display:none"></label>
        </div>
      </div>` : ''}
    </div>`;
}

function renderShell() {
  const cartQty = quoteCart.reduce((s, x) => s + x.qty, 0);
  const navItems = [
    { id: 'catalog', label: 'Каталог и поиск', icon: '🔍' },
    { id: 'categories', label: 'Категории Tally', icon: '📁' },
    { id: 'laptop', label: 'ЗУ и запчасти ноутбуков', icon: '⚡' },
    { id: 'toner', label: 'Принтеры и расходники', icon: '🖨️' },
    { id: 'pc', label: 'Сборка ПК', icon: '🖥️' },
    ...(authState.canWarehouses ? [{ id: 'warehouses', label: 'Склады и приход', icon: '🏢' }] : []),
    ...(authState.canContacts ? [{ id: 'contacts', label: 'Контакты', icon: '📞' }] : []),
    { id: 'quote', label: `Корзина (${cartQty})`, icon: '🛒' },
    ...(canModerate() ? [{ id: 'moderation', label: 'Модерация сайта', icon: '🛡️' }] : []),
    { id: 'settings', label: 'Оформление и настройки', icon: '🎨' },
  ];

  document.body.innerHTML = `<div style="display:flex;min-height:100vh">
    <div id="drawerBackdrop" class="drawer-backdrop"></div>
    <aside id="sideNav" class="sidebar" style="width:240px;padding:16px 12px;display:flex;flex-direction:column;justify-content:space-between;flex-shrink:0">
      <div>
        <div style="display:flex;align-items:center;gap:10px;padding:4px 8px 16px;border-bottom:1px solid var(--border);margin-bottom:12px">
          <div style="width:36px;height:36px;border-radius:10px;background:var(--primary);color:#fff;display:flex;align-items:center;justify-content:center;font-weight:800">AK</div>
          <div><div style="font-weight:800;font-size:15px">Ak Yol</div><div class="muted" style="font-size:11px">Computers</div></div>
        </div>
        <nav style="display:flex;flex-direction:column;gap:4px">
          ${navItems.map(n => `<button type="button" data-action="nav" data-tab="${n.id}" class="nav-btn ${uiState.tab === n.id ? 'active' : ''}"><span>${n.icon}</span><span>${n.label}</span></button>`).join('')}
        </nav>
      </div>
      <div id="dbStatusText" class="muted" style="font-size:11px;padding:10px 8px;border-top:1px solid var(--border)">${fmt(products.length, 0)} товаров</div>
    </aside>
    <div style="flex:1;min-width:0;display:flex;flex-direction:column">
      <header class="topbar" style="height:56px;padding:0 16px;display:flex;align-items:center;justify-content:space-between;gap:10px">
        <div style="display:flex;align-items:center;gap:10px">
          <button type="button" id="mobileMenuBtn" class="btn mobile-only" style="display:none;padding:6px 10px">☰</button>
          <span style="font-weight:700;font-size:14px">${esc(authState.name)}</span>
          <span class="chip" style="font-size:11px">${esc(authState.label)}</span>
        </div>
        <div style="display:flex;align-items:center;gap:8px">
          <button type="button" class="btn" style="padding:6px 10px;font-size:12px" data-action="toggle-theme" title="Сменить стиль оформления">${{ light: '☀️ Светлая', dark: '🌙 Тёмная', tally: '📗 Tally', excel: '📊 Excel' }[appTheme] || '☀️ Светлая'}</button>
          <button type="button" class="btn btn-primary" style="font-size:12px" data-action="sync-drive">↻ Обновить</button>
          <button type="button" class="btn" style="font-size:12px;color:#EF4444" data-action="logout">Выйти</button>
        </div>
      </header>
      <main id="screenRoot" style="padding:18px;max-width:1440px;width:100%;margin:0 auto"></main>
    </div>
    <nav class="bottom-nav">
      <button type="button" data-action="nav" data-tab="catalog" class="${uiState.tab === 'catalog' ? 'active' : ''}"><span class="ico">🔍</span><span>Поиск</span></button>
      <button type="button" data-action="nav" data-tab="categories" class="${uiState.tab === 'categories' ? 'active' : ''}"><span class="ico">📁</span><span>Разделы</span></button>
      <button type="button" data-action="nav" data-tab="pc" class="${uiState.tab === 'pc' ? 'active' : ''}"><span class="ico">🖥️</span><span>Сборка ПК</span></button>
      <button type="button" data-action="nav" data-tab="quote" class="${uiState.tab === 'quote' ? 'active' : ''}"><span class="ico">🛒</span><span>Корзина (${cartQty})</span></button>
      <button type="button" id="bottomMoreBtn"><span class="ico">☰</span><span>Меню</span></button>
    </nav>
  </div>`;

  const toggleMenu = () => {
    document.getElementById('sideNav').classList.toggle('open');
    document.getElementById('drawerBackdrop').classList.toggle('open');
  };
  document.getElementById('mobileMenuBtn').onclick = toggleMenu;
  document.getElementById('bottomMoreBtn').onclick = toggleMenu;
  document.getElementById('drawerBackdrop').onclick = toggleMenu;
}
function renderView() {
  const root = document.getElementById('screenRoot');
  if (!root) return;
  const activeEl = document.activeElement;
  const activeField = activeEl?.dataset?.field || '';
  const selStart = activeEl?.selectionStart ?? null;

  const map = {
    catalog: renderCatalog, categories: renderCategories, laptop: renderLaptopParts,
    toner: renderToner, pc: renderPcBuilder, warehouses: renderWarehouses,
    contacts: renderContacts, quote: renderQuote, moderation: renderModeration, settings: renderSettings
  };
  root.innerHTML = (map[uiState.tab] || renderCatalog)();

  if (activeField) {
    const restored = root.querySelector(`[data-field="${activeField}"]`);
    if (restored) {
      restored.focus();
      if (selStart !== null && typeof restored.setSelectionRange === 'function') restored.setSelectionRange(selStart, selStart);
    }
  }
  const fileInp = document.getElementById('manualFileInput');
  if (fileInp) fileInp.onchange = e => importManualFile(e.target.files?.[0]);
}

function addToQuote(p) {
  const found = quoteCart.find(x => x.id === p.id);
  if (found) found.qty += 1;
  else quoteCart.push({ id: p.id, sku: p.sku, name: p.name, price_usd: p.price_usd || 0, qty: 1 });
  localStorage.setItem('akyol_cart_v5', JSON.stringify(quoteCart));
  renderShell();
  renderView();
}

document.addEventListener('click', e => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const a = btn.dataset.action;

  if (a === 'nav') { uiState.tab = btn.dataset.tab; renderShell(); renderView(); return; }
  if (a === 'toggle-theme' || a === 'set-theme') {
    const order = ['light', 'dark', 'tally', 'excel'];
    appTheme = a === 'set-theme' ? btn.dataset.value : order[(order.indexOf(appTheme) + 1) % order.length];
    localStorage.setItem('akyol_theme', appTheme);
    applyUiPrefs();
    renderShell(); renderView(); return;
  }
  if (a === 'ui-accent') { uiPrefs.accent = btn.dataset.value; localStorage.setItem('akyol_ui_prefs', JSON.stringify(uiPrefs)); applyUiPrefs(); renderView(); return; }
  if (a === 'ui-border') { uiPrefs.border = btn.dataset.value; localStorage.setItem('akyol_ui_prefs', JSON.stringify(uiPrefs)); applyUiPrefs(); renderView(); return; }
  if (a === 'ui-font') { uiPrefs.fontScale = btn.dataset.value; localStorage.setItem('akyol_ui_prefs', JSON.stringify(uiPrefs)); applyUiPrefs(); renderView(); return; }
  if (a === 'ui-radius') { uiPrefs.radius = btn.dataset.value; localStorage.setItem('akyol_ui_prefs', JSON.stringify(uiPrefs)); applyUiPrefs(); renderView(); return; }
  if (a === 'ui-reset') { uiPrefs = { accent: '', border: '', radius: '14', fontScale: '1' }; localStorage.setItem('akyol_ui_prefs', JSON.stringify(uiPrefs)); applyUiPrefs(); renderView(); return; }
  if (a === 'ui-cols') { uiPrefs.gridCols = btn.dataset.value; localStorage.setItem('akyol_ui_prefs', JSON.stringify(uiPrefs)); renderView(); return; }
  if (a === 'ui-cat-mode') { uiPrefs.catalogMode = btn.dataset.value; uiState.category = 'all'; localStorage.setItem('akyol_ui_prefs', JSON.stringify(uiPrefs)); renderView(); return; }
   if (a === 'lp-pick-conn') {
     pickerState.laptop.connector = pickerState.laptop.connector === btn.dataset.value ? 'all' : btn.dataset.value;
     renderView(); return;
   }
   if (a === 'lp-reset') {
     Object.assign(pickerState.laptop, { brand: 'all', voltage: 'all', amp: 'all', watt: 'all', connector: 'all', allowHigherPower: true, allowCrossBrand: true, diag: 'all', res: 'all', hz: 'all', pin: 'all', query: '' });
     renderView(); return;
   }
  if (a === 'pc-random') { autoBuildPc({ randomize: true }); renderView(); return; }
  if (a === 'pc-by-cpu') { autoBuildPc({ keepCpu: true }); renderView(); return; }
  if (a === 'pc-cooler-type') { pcState.coolerType = btn.dataset.value; renderView(); return; }
  if (a === 'pc-ram-pref') { pcState.ramPref = btn.dataset.value; renderView(); return; }
  if (a === 'pc-fan-qty') { pcState.fanQty = Number(btn.dataset.value) || 1; renderView(); return; }
  if (a === 'pc-copy-kp') { copyPcProposalText(); return; }
  if (a === 'sync-drive') { syncFromDrive(false).catch(err => showToast(`Ошибка: ${err.message}`)); return; }
  if (a === 'logout') { localStorage.removeItem('akyol_auth_v5'); location.reload(); return; }
  if (a === 'save-drive') { localStorage.setItem('GDRIVE_FILE_ID', document.getElementById('driveIdInput').value.trim()); showToast('ID сохранён'); return; }
  if (a === 'save-rates') { localStorage.setItem('STORE_RATE', document.getElementById('storeRateInput').value); showToast('Курс сохранён'); renderView(); return; }
  if (a === 'quick-filter') { uiState.stockFilter = uiState.stockFilter === btn.dataset.value ? 'all' : btn.dataset.value; uiState.limit = 48; renderView(); return; }
  if (a === 'reset-filters') { Object.assign(uiState, { query: '', category: 'all', warehouse: 'all', stockFilter: 'all', limit: 48 }); renderView(); return; }
  if (a === 'load-more') { uiState.limit += 48; renderView(); return; }
  if (a === 'open-cat') { uiState.category = btn.dataset.cat; uiState.tab = 'catalog'; uiState.limit = 48; renderShell(); renderView(); return; }
  if (a === 'open-modal') { openProductModal(btn.dataset.id, 'overview'); return; }
  if (a === 'modal-tab') { openProductModal(btn.dataset.id, btn.dataset.tab); return; }
  if (a === 'copy-client') { const p = products.find(x => x.id === btn.dataset.id); if (p) { navigator.clipboard.writeText(`${p.name} — ${fmt(calcTmt(p.price_usd), 0)} TMT`); showToast('Скопировано'); } return; }
  if (a === 'copy-url') { navigator.clipboard.writeText(btn.dataset.url || ''); showToast('Ссылка скопирована'); return; }
  if (a === 'add-quote') { const p = products.find(x => x.id === btn.dataset.id); if (p) { addToQuote(p); showToast('Добавлено в корзину'); } return; }
  if (a === 'lp-mode') { pickerState.laptop.mode = btn.dataset.value; renderView(); return; }
  if (a === 'toner-tech') { pickerState.toner.tech = btn.dataset.value; renderView(); return; }
  if (a === 'toner-kind') { pickerState.toner.kind = btn.dataset.value; renderView(); return; }
  if (a === 'toner-reset') { pickerState.toner = { query: '', tech: 'all', kind: 'all' }; renderView(); return; }
  if (a === 'pc-profile') { pcState.profile = btn.dataset.value; renderView(); return; }
  if (a === 'pc-vendor') { pcState.cpuVendor = btn.dataset.value; renderView(); return; }
  if (a === 'pc-autobuild') { autoBuildPc(); renderView(); return; }
  if (a === 'pc-kb-mode') {
    pcState.kbMode = btn.dataset.value;
    if (pcState.kbMode === 'combo') {
      pcState.slots.kb = null;
      pcState.slots.mouse = null;
      const combos = getPcSlotOptions('kb_combo');
      if (combos.length) pcState.slots.kb_combo = combos[0];
    } else {
      pcState.slots.kb_combo = null;
      const kbs = getPcSlotOptions('kb');
      const ms = getPcSlotOptions('mouse');
      if (kbs.length) pcState.slots.kb = kbs[0];
      if (ms.length) pcState.slots.mouse = ms[0];
    }
    renderView(); return;
  }
  if (a === 'pc-reset') { pcState.slots = { cpu: null, cooler: null, mb: null, ram: null, gpu: null, ssd: null, hdd: null, psu: null, pc_case: null }; renderView(); return; }  if (a === 'wh-tab') { whTab = btn.dataset.value; renderView(); return; }
  if (a === 'q-inc') { quoteCart[btn.dataset.idx].qty += 1; localStorage.setItem('akyol_cart_v5', JSON.stringify(quoteCart)); renderShell(); renderView(); return; }
  if (a === 'q-dec') { const i = btn.dataset.idx; if (quoteCart[i].qty > 1) quoteCart[i].qty -= 1; else quoteCart.splice(i, 1); localStorage.setItem('akyol_cart_v5', JSON.stringify(quoteCart)); renderShell(); renderView(); return; }
  if (a === 'q-del') { quoteCart.splice(btn.dataset.idx, 1); localStorage.setItem('akyol_cart_v5', JSON.stringify(quoteCart)); renderShell(); renderView(); return; }
  if (a === 'pc-excel') { exportPcToExcel(); return; }
  if (a === 'pc-copy-kp') { copyPcProposalText(); return; }
  if (a === 'pc-reset') {
     pcState.slots = { cpu: null, cooler: null, mb: null, ram: null, gpu: null, ssd: null, hdd: null, psu: null, pc_case: null, monitor: null, kb: null, mouse: null, headset: null, ups: null };
     pcState.ramQty = 1;
     renderView(); return;
   }
  if (a === 'q-clear') { quoteCart = []; localStorage.setItem('akyol_cart_v5', '[]'); renderShell(); renderView(); return; }
  if (a === 'q-copy') {
    const lines = quoteCart.map((x, i) => `${i + 1}. ${x.name} (${x.qty} шт.) — ${fmt(calcTmt(x.price_usd) * x.qty, 0)} TMT`);
    const sumTmt = quoteCart.reduce((s, x) => s + calcTmt(x.price_usd) * x.qty, 0);
    navigator.clipboard.writeText(`Заказ Ak Yol Computers:\n${lines.join('\n')}\n\nИтого: ${fmt(sumTmt, 0)} TMT`);
    showToast('Заказ скопирован'); return;
  }
  if (a === 'pc-clear-slot-search') {
  delete pcState.slotSearch[btn.dataset.slot];
  renderView(); return;
}

  if (a === 'pc-ram-qty') { pcState.ramQty = Number(btn.dataset.value) || 1; renderView(); return; }
  if (a === 'pc-to-quote') {
    Object.entries(pcState.slots).forEach(([k, p]) => {
      if (!p) return;
      const count = k === 'ram' ? pcState.ramQty : 1;
      for (let i = 0; i < count; i++) addToQuote(p);
    });
    showToast('Сборка добавлена в корзину');
    return;
  }

});

document.addEventListener('input', e => {
  const f = e.target.dataset?.field;
  if (!f) return;
  if (f === 'pc-slot-search') {
  const slotKey = e.target.dataset.slot;
  const pos = e.target.selectionStart ?? e.target.value.length;
  pcState.slotSearch[slotKey] = e.target.value;
  renderView();
  const inp = document.querySelector(`[data-field="pc-slot-search"][data-slot="${slotKey}"]`);
  if (inp) { inp.focus(); inp.setSelectionRange(pos, pos); }
  return;
}

  if (f === 'cat-query') { uiState.query = e.target.value; uiState.limit = 48; renderView(); }
  if (f === 'lp-query') { pickerState.laptop.query = e.target.value; renderView(); }
  if (f === 'toner-query') { pickerState.toner.query = e.target.value; renderView(); }
  if (f === 'pc-budget') {
    pcState.budgetTmt = Number(e.target.value) || 0;
    const totalTmt = calcCurrentBuildTmt();
    const diff = pcState.budgetTmt - totalTmt;
    const lblEl = document.getElementById('pcDiffLabel');
    const valEl = document.getElementById('pcDiffVal');
    if (lblEl && valEl) {
      lblEl.textContent = diff >= 0 ? 'Остаток бюджета:' : 'Превышение:';
      valEl.textContent = `${fmt(Math.abs(diff), 0)} TMT`;
      lblEl.parentElement.style.color = diff >= 0 ? '#10B981' : '#EF4444';
    }
    return;
  }

});

document.addEventListener('change', e => {
  const f = e.target.dataset?.field;
  if (!f) return;
  if (f === 'cat-select') { uiState.category = e.target.value; uiState.limit = 48; renderView(); }
  if (f === 'wh-select') { uiState.warehouse = e.target.value; uiState.limit = 48; renderView(); }
  if (f === 'sort-select') { uiState.sortBy = e.target.value; renderView(); }
  if (f === 'lp-brand') { pickerState.laptop.brand = e.target.value; renderView(); }
  if (f === 'lp-volt') { pickerState.laptop.voltage = e.target.value; renderView(); }
  if (f === 'lp-watt') { pickerState.laptop.watt = e.target.value; renderView(); }
  if (f === 'lp-conn') { pickerState.laptop.connector = e.target.value; renderView(); }
  if (f === 'lp-diag') { pickerState.laptop.diag = e.target.value; renderView(); }
  if (f === 'lp-res') { pickerState.laptop.res = e.target.value; renderView(); }
  if (f === 'lp-hz') { pickerState.laptop.hz = e.target.value; renderView(); }
  if (f === 'lp-pin') { pickerState.laptop.pin = e.target.value; renderView(); }
  if (f === 'lp-instock') { pickerState.laptop.inStockOnly = e.target.checked; renderView(); }
  if (f === 'pc-need-case') { pcState.needCase = e.target.checked; if (!pcState.needCase) pcState.slots.pc_case = null; renderView(); }
  if (f === 'lp-amp') { pickerState.laptop.amp = e.target.value; renderView(); }
  if (f === 'lp-higher-power') { pickerState.laptop.allowHigherPower = e.target.checked; renderView(); }
  if (f === 'lp-cross-brand') { pickerState.laptop.allowCrossBrand = e.target.checked; renderView(); }
  if (f === 'pc-need-fans') { pcState.needFans = e.target.checked; if (!pcState.needFans) pcState.slots.fans = null; renderView(); }
  if (f === 'pc-mon-diag') { pcState.monDiag = e.target.value; renderView(); }
  if (f === 'pc-need-monitor') { pcState.needMonitor = e.target.checked; if (!pcState.needMonitor) pcState.slots.monitor = null; renderView(); }
  if (f === 'pc-need-kbmouse') { pcState.needKbMouse = e.target.checked; if (!pcState.needKbMouse) { pcState.slots.kb = null; pcState.slots.mouse = null; } renderView(); }
  if (f === 'pc-need-headset') { pcState.needHeadset = e.target.checked; if (!pcState.needHeadset) pcState.slots.headset = null; renderView(); }
  if (f === 'pc-need-ups') { pcState.needUps = e.target.checked; if (!pcState.needUps) pcState.slots.ups = null; renderView(); }
  if (f === 'ui-wh-group') {
    const gKey = e.target.dataset.group;
    const set = new Set(uiPrefs.activeWhGroups || ['akyol', 'efo', 'realiz']);
    if (e.target.checked) set.add(gKey); else set.delete(gKey);
    uiPrefs.activeWhGroups = [...set];
    localStorage.setItem('akyol_ui_prefs', JSON.stringify(uiPrefs));
    renderView();
  }
  if (f === 'pc-need-hdd') { pcState.needHdd = e.target.checked; if (!pcState.needHdd) pcState.slots.hdd = null; renderView(); }
  if (f === 'pc-select-slot') {
  const slotKey = e.target.dataset.slot;
  const picked = products.find(x => x.id === e.target.value) || null;
  pcState.slots[slotKey] = picked;
  if (slotKey === 'cpu' && picked && pcState.slots.mb) {
    const cS = extractPcSpecs(picked).socket;
    const mS = extractPcSpecs(pcState.slots.mb).socket;
    if (cS && mS && cS !== mS) pcState.slots.mb = null;
  }
  if (slotKey === 'mb' && picked && pcState.slots.ram) {
    const mR = extractPcSpecs(picked).ram;
    const rR = extractPcSpecs(pcState.slots.ram).ram;
    if (mR && rR && mR !== rR) pcState.slots.ram = null;
  }
  renderView();
}

});

(async function bootstrap() {
  if (!authState) { renderLoginScreen(); return; }
  renderShell();
  await loadCachedDatabase();
  if (!products.length) {
    try {
      const r = await fetch('./mobile_stock.json.gz', { cache: 'no-store' });
      if (r.ok) { const p = await decodeSmartResponse(r); await saveDbToCache(p); applyDatabase(p, 'локальный файл'); }
    } catch {}
  }
  renderShell();
  renderView();
  reportUserActivity('Открыл приложение');
  syncFromDrive(true).catch(() => {});
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
})();
