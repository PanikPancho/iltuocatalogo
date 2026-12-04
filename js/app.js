// ============================================================================
// LOGICA APPLICATIVA PRINCIPALE – EDUCALOGO B2B 2026 (COLLEGATA A SUPABASE)
// Dipendenze: js/supabase-client.js, js/tracking.js, js/auth.js, js/backend.js, js/catalog.js
// ============================================================================

const REMEMBER_KEY = 'educatalogo_b2b_remember_v1';
const DEFAULT_SECTORS = ['Primaria', 'SS1', 'SS2', 'Università'];
const DEFAULT_TYPES = [
  { name: 'Scolastica', orderable: false },
  { name: 'Parascolastica', orderable: true },
  { name: 'Vacanze', orderable: true },
  { name: 'INVALSI', orderable: false }
];
const ORDER_STATUSES = ['Nuovo', 'In preparazione', 'Completato', 'Annullato'];
const DB_TO_UI_STATUS = {
  new: 'Nuovo',
  processing: 'In preparazione',
  completed: 'Completato',
  cancelled: 'Annullato'
};
const UI_TO_DB_STATUS = {
  'Nuovo': 'new',
  'In preparazione': 'processing',
  'Completato': 'completed',
  'Annullato': 'cancelled'
};

let appState = {
  agencies: [],
  session: null,
  pendingAgencyId: null
};

let backendActiveTab = 'catalog';
let isAdminCatalogPreview = false;
let catalogSelectedSector = 'Tutti';
let catalogSelectedType = 'Tutte';
let catalogSelectedBrand = 'Tutti';
let activeDetailProductId = null;
let activeDetailSlideIdx = 0;
let pendingOrderPhotoDataUrl = '';
let activeCsvMode = 'products';

// Stato temporaneo editor carosello prodotto
let editorProductCovers = [];
let editorCarouselIndex = 0;

// Stato drag touch riordino prodotti
let touchDragProductId = null;

function showToast(msg) {
  const box = document.getElementById('toast-box');
  if (!box) return;
  box.textContent = msg;
  box.classList.remove('hidden');
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => box.classList.add('hidden'), 3200);
}

function getCurrentAgency() {
  if (!appState.agencies.length) {
    return {
      id: null,
      name: 'Agenzia',
      piva: '',
      adminName: '',
      adminEmail: '',
      ordersEmail: '',
      warehouseAccount: null,
      activeCatalogId: null,
      sectorCategories: [...DEFAULT_SECTORS],
      productTypes: JSON.parse(JSON.stringify(DEFAULT_TYPES)),
      catalogs: [],
      agents: [],
      orders: [],
      ratings: []
    };
  }
  if (!appState.session) return appState.agencies[0];
  return appState.agencies.find(a => a.id === appState.session.agencyId) || appState.agencies[0];
}

function getActiveCatalog(agency, catalogId) {
  const ag = agency || getCurrentAgency();
  if (!ag.catalogs || !ag.catalogs.length) return null;
  return ag.catalogs.find(c => c.id === (catalogId || ag.activeCatalogId)) || ag.catalogs[0];
}

function isProductTypeOrderable(ag, typeName) {
  const found = (ag.productTypes || []).find(t => t.name.toLowerCase() === String(typeName || '').toLowerCase());
  return found ? Boolean(found.orderable) : true;
}

/* =====================================================================
   SINCRONIZZAZIONE SUPABASE -> APPSTATE UI
===================================================================== */
function mapWorkspaceToUiAgency(ws, prevActiveCatalogId = null) {
  const agRow = ws.agency || {};
  const team = ws.teamProfiles || [];
  const adminProf = team.find(p => p.role === 'agency_admin') || window.currentAuthContext?.profile || {};
  const whProf = team.find(p => p.role === 'warehouse') || null;
  const agentProfs = team.filter(p => p.role === 'agent');

  const catalogs = (ws.catalogs || []).map(c => {
    const prods = (ws.products || [])
      .filter(p => p.catalog_id === c.id)
      .map(p => {
        const specs = p.specs && typeof p.specs === 'object' ? p.specs : {};
        return {
          id: p.id,
          isbn: specs.isbn || p.price_label || '',
          brand: specs.brand || '',
          title: p.title,
          sectorCategory: specs.sectorCategory || c.sector_category || 'Primaria',
          productType: p.product_type || 'Scolastica',
          classes: specs.classes || '',
          authors: specs.authors || p.subtitle || '',
          description: p.description || '',
          covers: Array.isArray(p.images) ? p.images : [],
          sortOrder: p.sort_order ?? 0,
          orderEnabled: Boolean(p.order_enabled)
        };
      });

    return {
      id: c.id,
      name: c.title,
      sectorCategory: c.sector_category || 'Primaria',
      isPublished: Boolean(c.is_published),
      publicSlug: c.public_slug || '',
      products: prods
    };
  });

  const sectorSet = new Set(DEFAULT_SECTORS);
  catalogs.forEach(c => {
    if (c.sectorCategory) sectorSet.add(c.sectorCategory);
    c.products.forEach(p => { if (p.sectorCategory) sectorSet.add(p.sectorCategory); });
  });

  const typeMap = new Map(DEFAULT_TYPES.map(t => [t.name.toLowerCase(), { ...t }]));
  catalogs.forEach(c => {
    c.products.forEach(p => {
      if (p.productType) {
        const key = p.productType.toLowerCase();
        if (!typeMap.has(key)) {
          typeMap.set(key, { name: p.productType, orderable: Boolean(p.orderEnabled) });
        } else if (p.orderEnabled) {
          typeMap.get(key).orderable = true;
        }
      }
    });
  });

  const productById = new Map();
  catalogs.forEach(c => c.products.forEach(p => productById.set(p.id, p)));
  const agentNameById = new Map(agentProfs.map(a => [a.id, a.full_name || a.email]));

  const orders = (ws.orders || []).map(o => {
    const prod = productById.get(o.product_id);
    const dt = o.created_at ? new Date(o.created_at) : new Date();
    const createdAt = dt.toLocaleDateString('it-IT') + ' ' + dt.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
    const isoDate = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    let parsedNotes = {};
    try {
      if (o.notes && o.notes.startsWith('{')) parsedNotes = JSON.parse(o.notes);
    } catch (_) {}

    return {
      id: o.id,
      createdAt,
      isoDate,
      productId: o.product_id,
      isbn: prod?.isbn || '',
      title: prod?.title || `Prodotto #${o.product_id}`,
      cover: (prod?.covers && prod.covers[0]) || 'https://placehold.co/120x160/E5E5EA/636366?text=Libro',
      photo: parsedNotes.photo || '',
      qty: Number(o.quantity || 1),
      teacher: o.customer_name || '',
      school: parsedNotes.school || o.customer_contact || '',
      comune: parsedNotes.comune || '',
      agentName: (o.agent_id && agentNameById.get(o.agent_id)) || 'Agenzia',
      status: DB_TO_UI_STATUS[o.status] || 'Nuovo'
    };
  });

  const activeCatalogId = catalogs.some(c => c.id === prevActiveCatalogId)
    ? prevActiveCatalogId
    : (catalogs[0]?.id || null);

  return {
    id: agRow.id,
    name: agRow.name || 'Agenzia',
    piva: agRow.vat_number || '',
    address: agRow.address || '',
    phone: agRow.phone || '',
    adminName: adminProf.full_name || agRow.name || '',
    adminEmail: adminProf.email || agRow.contact_email || '',
    ordersEmail: agRow.contact_email || adminProf.email || '',
    emailVerified: true,
    warehouseAccount: whProf
      ? { id: whProf.id, name: whProf.full_name || 'Magazzino', email: whProf.email, password: '••••••••', isActive: whProf.is_active }
      : null,
    activeCatalogId,
    sectorCategories: Array.from(sectorSet),
    productTypes: Array.from(typeMap.values()),
    catalogs,
    agents: agentProfs.map(a => ({
      id: a.id,
      name: a.full_name || a.email,
      email: a.email,
      password: '••••••••',
      phone: '',
      whatsapp: '',
      brands: [],
      categories: [],
      zones: [],
      isActive: Boolean(a.is_active)
    })),
    orders,
    ratings: []
  };
}

async function syncWorkspaceIntoAppState() {
  const prevId = getCurrentAgency()?.activeCatalogId || null;
  const ws = await loadAgencyWorkspaceData();
  const mapped = mapWorkspaceToUiAgency(ws, prevId);
  appState.agencies = [mapped];
  return mapped;
}

/* =====================================================================
1. AUTH UNIFICATO, RICORDAMI & REGISTRAZIONE AGENZIA SU SUPABASE
===================================================================== */
function switchAuthTab(tab) {
  const isLogin = tab === 'login';
  document.getElementById('auth-login-form').classList.toggle('hidden', !isLogin);
  document.getElementById('auth-register-form').classList.toggle('hidden', isLogin);
  document.getElementById('auth-verify-box').classList.add('hidden');

  document.getElementById('auth-tab-login').className = isLogin
    ? 'py-2.5 rounded-xl text-xs font-extrabold transition bg-white text-ios-ink shadow-2xs'
    : 'py-2.5 rounded-xl text-xs font-extrabold transition text-ios-muted hover:text-ios-ink';
  document.getElementById('auth-tab-register').className = !isLogin
    ? 'py-2.5 rounded-xl text-xs font-extrabold transition bg-white text-ios-ink shadow-2xs'
    : 'py-2.5 rounded-xl text-xs font-extrabold transition text-ios-muted hover:text-ios-ink';
}

function loadRememberedCredentials() {
  try {
    const raw = localStorage.getItem(REMEMBER_KEY);
    if (!raw) return;
    const data = JSON.parse(raw);
    if (data && data.email) {
      document.getElementById('login-email').value = data.email;
      document.getElementById('login-remember').checked = true;
    }
  } catch (e) {}
}

function saveRememberedCredentials(email, remember) {
  try {
    if (remember) {
      localStorage.setItem(REMEMBER_KEY, JSON.stringify({ email }));
    } else {
      localStorage.removeItem(REMEMBER_KEY);
    }
  } catch (e) {}
}
window.restorePortalSession = restorePortalSession;
async function applySupabaseSessionContext(sessionCtx) {
  if (!sessionCtx || !sessionCtx.profile) return null;
  const uiRole = sessionCtx.profile.role === 'agency_admin' ? 'admin' : sessionCtx.profile.role;
  appState.session = {
    role: uiRole,
    agencyId: sessionCtx.profile.agency_id,
    agentId: uiRole === 'agent' ? sessionCtx.profile.id : null
  };
  await syncWorkspaceIntoAppState();
  isAdminCatalogPreview = false;
  if (uiRole === 'agent') {
    openCatalogScreen();
  } else {
    openBackendScreen();
  }
  return sessionCtx;
}

async function restorePortalSession() {
  try {
    if (window.authModule && typeof window.authModule.getCurrentSessionContext === 'function') {
      return await window.authModule.getCurrentSessionContext();
    }
    if (!window.sbClient || !window.sbClient.auth) {
      return null;
    }
    const { data, error } = await window.sbClient.auth.getSession();
    if (error || !data || !data.session || !data.session.user) {
      return null;
    }
    const user = data.session.user;
    const { data: profile } = await window.sbClient
      .from('profiles')
      .select('id, agency_id, full_name, email, role, is_active')
      .eq('id', user.id)
      .maybeSingle();

    if (!profile || !profile.agency_id || profile.is_active === false) {
      return null;
    }
    return { user, profile, role: profile.role };
  } catch (err) {
    console.warn('Ripristino sessione non riuscito:', err);
    return null;
  }
}

async function handleLoginSubmit(e) {
  e.preventDefault();
  const btn = document.getElementById('btn-auth-login-submit');
  const email = document.getElementById('login-email').value.trim();
  const password = document.getElementById('login-password').value;
  const remember = document.getElementById('login-remember').checked;

  await runGuardedAction(btn, async () => {
    try {
      const ctx = await loginPortalUser(email, password);
      saveRememberedCredentials(email, remember);

      const uiRole = ctx.profile.role === 'agency_admin' ? 'admin' : ctx.profile.role;
      appState.session = {
        role: uiRole,
        agencyId: ctx.profile.agency_id,
        agentId: uiRole === 'agent' ? ctx.profile.id : null
      };

      await syncWorkspaceIntoAppState();
      isAdminCatalogPreview = false;

      if (uiRole === 'agent') {
        openCatalogScreen();
      } else {
        openBackendScreen();
      }
    } catch (err) {
      showToast(err.message || 'Errore durante l’accesso');
    }
  }, 'Accesso in corso...');
}

function openPasswordRecoveryModal() {
  document.getElementById('rec-email').value = document.getElementById('login-email').value || '';
  document.getElementById('rec-new-password').value = '';
  document.getElementById('modal-password-recovery').classList.remove('hidden');
}

async function handlePasswordRecoverySubmit(e) {
  e.preventDefault();
  const targetEmail = document.getElementById('rec-email').value.trim();
  if (!targetEmail || !window.sbClient) return;

  const { error } = await window.sbClient.auth.resetPasswordForEmail(targetEmail, {
    redirectTo: window.location.origin + window.location.pathname
  });
  if (error) {
    showToast(mapSupabaseErrorToItalian(error));
    return;
  }
  closeModal('modal-password-recovery');
  showToast('Email di reimpostazione password inviata a ' + targetEmail);
}

function updatePasswordStrengthIndicator(pwd) {
  const label = document.getElementById('reg-pwd-strength-label');
  const bar = document.getElementById('reg-pwd-strength-bar');
  if (!label || !bar) return;
  if (!pwd || pwd.length < 8) {
    label.textContent = 'Debole (minimo 8 caratteri)';
    label.className = 'font-extrabold text-ios-red';
    bar.className = 'h-full w-1/3 bg-ios-red transition-all duration-200';
    return;
  }
  const hasUpper = /[A-Z]/.test(pwd);
  const hasNum = /[0-9]/.test(pwd);
  const hasSpec = /[^A-Za-z0-9]/.test(pwd);
  const score = [pwd.length >= 10, hasUpper, hasNum, hasSpec].filter(Boolean).length;
  if (score >= 3) {
    label.textContent = 'Forte';
    label.className = 'font-extrabold text-ios-greenDark';
    bar.className = 'h-full w-full bg-ios-green transition-all duration-200';
  } else {
    label.textContent = 'Media';
    label.className = 'font-extrabold text-ios-orange';
    bar.className = 'h-full w-2/3 bg-ios-orange transition-all duration-200';
  }
}

async function handleRegisterAgency(e) {
  e.preventDefault();
  const btn = document.getElementById('btn-auth-register-submit');
  const name = document.getElementById('reg-ragione-sociale').value.trim();
  const pivaRaw = document.getElementById('reg-piva').value.trim().toUpperCase().replace(/\s+/g, '');
  const adminName = document.getElementById('reg-admin-fullname').value.trim();
  const adminEmail = document.getElementById('reg-admin-email').value.trim();
  const pwd = document.getElementById('reg-password').value;
  const pwdConf = document.getElementById('reg-password-confirm').value;

  if (!/^(IT)?\d{11}$/.test(pivaRaw)) {
    showToast('Inserisci una Partita IVA valida (11 cifre o IT + 11 cifre)');
    return;
  }
  if (pwd.length < 8) {
    showToast('La password deve contenere almeno 8 caratteri');
    return;
  }
  if (pwd !== pwdConf) {
    showToast('Le password non coincidono');
    return;
  }

  await runGuardedAction(btn, async () => {
    try {
      const registerFn =
        window.authModule && typeof window.authModule.registerNewAgency === 'function'
          ? window.authModule.registerNewAgency
          : typeof registerNewAgencyAccount === 'function'
          ? registerNewAgencyAccount
          : null;

      if (!registerFn) {
        throw new Error('Modulo di registrazione non disponibile.');
      }

      const res = await registerFn({
        agencyName: name,
        vatNumber: pivaRaw,
        fullName: adminName,
        email: adminEmail,
        password: pwd
      });

      if (res.requiresEmailConfirmation) {
        document.getElementById('verify-target-email').textContent = adminEmail;
        document.getElementById('verify-agency-name').textContent = name;
        document.getElementById('auth-register-form').classList.add('hidden');
        document.getElementById('auth-verify-box').classList.remove('hidden');
        return;
      }

      if (res.profile && res.profile.agency_id) {
        appState.session = {
          role: 'admin',
          agencyId: res.profile.agency_id,
          agentId: null
        };
      }
      await syncWorkspaceIntoAppState();
      openBackendScreen();
      showToast('Account Agenzia creato su Supabase! Ora crea il tuo primo catalogo.');
    } catch (err) {
      showToast(err.message || 'Errore durante la registrazione');
    }
  }, 'Creazione account...');
}

function cancelPendingVerification() {
  appState.pendingAgencyId = null;
  switchAuthTab('login');
}

async function logoutToAuth() {
  await logoutPortalUser();
  appState.session = null;
  appState.agencies = [];
  isAdminCatalogPreview = false;
  document.getElementById('view-backend').classList.add('hidden');
  document.getElementById('view-catalog').classList.add('hidden');
  document.getElementById('view-auth').classList.remove('hidden');
  loadRememberedCredentials();
}

/* =====================================================================
2. PANNELLO BACK-END AGENZIA / MAGAZZINO
===================================================================== */
function openBackendScreen() {
  const ag = getCurrentAgency();
  const isWarehouse = appState.session && appState.session.role === 'warehouse';
  if (appState.session && appState.session.role === 'agent') {
    openCatalogScreen();
    return;
  }

  document.getElementById('view-auth').classList.add('hidden');
  document.getElementById('view-catalog').classList.add('hidden');
  document.getElementById('view-backend').classList.remove('hidden');

  document.getElementById('be-role-badge').textContent = isWarehouse ? 'Accesso Magazzino' : 'Back-End Agenzia';
  document.getElementById('be-agency-title').textContent = ag.name;
  document.getElementById('be-agency-subtitle').textContent = isWarehouse
    ? `Referente Magazzino: ${ag.warehouseAccount ? ag.warehouseAccount.name : ''} • Solo Ordini e Analisi`
    : `P.IVA ${ag.piva || '—'} • Email: ${ag.ordersEmail || ag.adminEmail || '—'} • Referente: ${ag.adminName}`;

  document.getElementById('be-preview-catalog-btn').classList.toggle('hidden', isWarehouse);
  document.getElementById('be-nav-tabs').classList.toggle('hidden', isWarehouse);

  if (isWarehouse) {
    switchBackendTab('analytics');
  } else {
    switchBackendTab(backendActiveTab);
  }
  lucide.createIcons();
}

function switchBackendTab(tab) {
  const isWarehouse = appState.session && appState.session.role === 'warehouse';
  const targetTab = isWarehouse ? 'analytics' : tab;
  backendActiveTab = targetTab;
  ['catalog', 'agents', 'analytics', 'settings'].forEach(t => {
    const panel = document.getElementById('be-panel-' + t);
    const btn = document.getElementById('be-tab-' + t);
    const active = t === targetTab;
    if (panel) panel.classList.toggle('hidden', !active);
    if (btn) {
      btn.className = active
        ? 'py-2 px-2 rounded-xl text-[11px] sm:text-xs font-extrabold transition bg-white text-ios-ink shadow-2xs truncate'
        : 'py-2 px-2 rounded-xl text-[11px] sm:text-xs font-extrabold transition text-ios-muted hover:text-ios-ink truncate';
    }
  });

  if (targetTab === 'catalog') renderBackendCatalogTab();
  if (targetTab === 'agents') renderBackendAgentsTab();
  if (targetTab === 'analytics') renderBackendAnalytics();
  if (targetTab === 'settings') renderBackendSettings();
  lucide.createIcons();
}

function renderBackendCatalogTab() {
  const ag = getCurrentAgency();
  const catSelect = document.getElementById('be-catalog-select');
  if (!ag.catalogs.length) {
    catSelect.innerHTML = '<option value="">Nessun catalogo creato</option>';
  } else {
    catSelect.innerHTML = ag.catalogs.map(c => `<option value="${c.id}" ${c.id === ag.activeCatalogId ? 'selected' : ''}>${c.name} (${c.products.length})</option>`).join('');
  }
  renderBackendCatalogList();
  renderBackendSectorsAndTypes();
}

/* Modali Crea / Rinomina / Conferma Elimina Catalogo su Supabase */
function openCatalogModal(mode) {
  const ag = getCurrentAgency();
  const cat = getActiveCatalog(ag);
  if (mode === 'rename' && !cat) {
    showToast('Nessun catalogo selezionato da rinominare');
    return;
  }
  document.getElementById('modal-catalog-mode').value = mode;
  document.getElementById('modal-catalog-heading').textContent = mode === 'rename' ? 'Rinomina Catalogo' : 'Nuovo Catalogo';
  document.getElementById('modal-catalog-title-input').value = mode === 'rename' && cat ? cat.name : '';
  document.getElementById('modal-catalog-form').classList.remove('hidden');
  setTimeout(() => document.getElementById('modal-catalog-title-input').focus(), 50);
}

async function saveAgencyCatalogModal(e) {
  e.preventDefault();
  const ag = getCurrentAgency();
  const mode = document.getElementById('modal-catalog-mode').value;
  const title = document.getElementById('modal-catalog-title-input').value.trim();
  if (!title) return;

  try {
    if (mode === 'rename') {
      const cat = getActiveCatalog(ag);
      if (cat) {
        await saveCatalogRecord({ title, sector_category: cat.sectorCategory, is_published: true }, cat.id);
      }
      await syncWorkspaceIntoAppState();
      showToast('Catalogo rinominato in "' + title + '"');
    } else {
      const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') + '-' + Date.now().toString(36);
      const created = await saveCatalogRecord({
        title,
        sector_category: ag.sectorCategories[0] || 'Primaria',
        is_published: true,
        public_slug: slug
      });
      await syncWorkspaceIntoAppState();
      getCurrentAgency().activeCatalogId = created.id;
      showToast('Catalogo "' + title + '" creato su Supabase');
    }
    closeModal('modal-catalog-form');
    renderBackendCatalogTab();
  } catch (err) {
    showToast(err.message || 'Errore salvataggio catalogo');
  }
}

function switchAgencyActiveCatalog(catId) {
  const ag = getCurrentAgency();
  ag.activeCatalogId = catId;
  renderBackendCatalogList();
}

function openDeleteCatalogConfirmModal() {
  const ag = getCurrentAgency();
  const cat = getActiveCatalog(ag);
  if (!cat) {
    showToast('Nessun catalogo da eliminare');
    return;
  }
  document.getElementById('delete-catalog-target-name').textContent =
    `Stai per eliminare il catalogo "${cat.name}" (${cat.products.length} prodotti).`;
  document.getElementById('modal-catalog-delete-confirm').classList.remove('hidden');
  lucide.createIcons();
}

async function confirmDeleteCurrentCatalog() {
  const ag = getCurrentAgency();
  const cat = getActiveCatalog(ag);
  if (!cat) return;
  try {
    await deleteCatalogRecord(cat.id);
    await syncWorkspaceIntoAppState();
    closeModal('modal-catalog-delete-confirm');
    renderBackendCatalogTab();
    showToast('Catalogo eliminato');
  } catch (err) {
    showToast(err.message || 'Errore eliminazione catalogo');
  }
}

/* Lista Prodotti Back-End + Ordinamento Frecce PC & Touch Smartphone */
function renderBackendCatalogList() {
  const ag = getCurrentAgency();
  const cat = getActiveCatalog(ag);
  const container = document.getElementById('be-products-list');
  const query = (document.getElementById('be-product-search')?.value || '').trim().toLowerCase();

  if (!cat) {
    container.innerHTML = `
      <div class="text-center py-6 bg-ios-bg rounded-2xl border border-dashed border-ios-hairline space-y-2">
        <p class="text-xs font-bold text-ios-ink">Nessun catalogo presente</p>
        <p class="text-[11px] text-ios-muted">Crea il tuo primo catalogo per iniziare a caricare prodotti o file CSV.</p>
        <button type="button" onclick="openCatalogModal('create')" class="bg-ios-blue text-white font-bold text-xs px-4 py-2 rounded-xl">
          + Crea Primo Catalogo
        </button>
      </div>`;
    return;
  }

  const list = cat.products.filter(p =>
    !query ||
    p.title.toLowerCase().includes(query) ||
    p.isbn.toLowerCase().includes(query) ||
    p.brand.toLowerCase().includes(query) ||
    (p.sectorCategory || '').toLowerCase().includes(query) ||
    (p.productType || '').toLowerCase().includes(query)
  );

  if (!list.length) {
    container.innerHTML = `<div class="text-center py-6 text-xs text-ios-muted">Nessun prodotto in "${cat.name}". Usa "+ Nuovo Prodotto" o "CSV 1 Prodotti".</div>`;
    return;
  }

  container.innerHTML = list.map((p, idx) => {
    const orderable = isProductTypeOrderable(ag, p.productType);
    return `
    <div
      data-prod-id="${p.id}"
      ontouchstart="handleProductTouchStart(event, '${p.id}')"
      ontouchmove="handleProductTouchMove(event)"
      ontouchend="handleProductTouchEnd()"
      class="be-prod-row flex items-center justify-between gap-2.5 p-3 rounded-2xl bg-ios-bg border border-ios-sep transition"
    >
      <div class="flex items-center gap-2.5 min-w-0">
        <div class="flex flex-col items-center gap-1 shrink-0">
          <button type="button" onclick="moveBackendProduct('${p.id}', -1)" ${idx === 0 ? 'disabled' : ''} class="w-6 h-6 rounded-lg bg-white border border-ios-hairline flex items-center justify-center text-ios-ink disabled:opacity-30" title="Sposta su">
            <i data-lucide="chevron-up" class="w-3.5 h-3.5"></i>
          </button>
          <button type="button" onclick="moveBackendProduct('${p.id}', 1)" ${idx === list.length - 1 ? 'disabled' : ''} class="w-6 h-6 rounded-lg bg-white border border-ios-hairline flex items-center justify-center text-ios-ink disabled:opacity-30" title="Sposta giù">
            <i data-lucide="chevron-down" class="w-3.5 h-3.5"></i>
          </button>
        </div>
        <img src="${(p.covers && p.covers[0]) || 'https://placehold.co/120x160/E5E5EA/636366?text=Libro'}" alt="" class="w-10 h-14 object-cover rounded-lg border border-ios-hairline shrink-0" />
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-1">
            <span class="text-[10px] font-extrabold text-ios-blue bg-blue-50 px-2 py-0.5 rounded-full">${p.brand || 'Editore'}</span>
            <span class="text-[10px] font-bold text-ios-ink bg-white px-2 py-0.5 rounded-full border border-ios-hairline">${p.sectorCategory || 'Primaria'}</span>
            <span class="text-[10px] font-bold px-2 py-0.5 rounded-full ${orderable ? 'bg-amber-100 text-amber-900' : 'bg-slate-200 text-ios-muted'}">${p.productType || 'Scolastica'}</span>
          </div>
          <div class="text-xs font-black text-ios-ink truncate mt-0.5">${p.title}</div>
          <div class="text-[11px] font-mono text-ios-muted">ISBN: ${p.isbn || '—'} ${p.covers && p.covers.length > 1 ? `• ${p.covers.length} foto` : ''}</div>
        </div>
      </div>
      <div class="flex items-center gap-1.5 shrink-0">
        <button type="button" onclick="openBackendProductModal('${p.id}')" class="p-2 rounded-xl bg-white border border-ios-hairline text-ios-blue" title="Modifica">
          <i data-lucide="pencil" class="w-3.5 h-3.5"></i>
        </button>
        <button type="button" onclick="deleteBackendProduct('${p.id}')" class="p-2 rounded-xl bg-white border border-ios-hairline text-ios-red" title="Elimina">
          <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
        </button>
      </div>
    </div>`;
  }).join('');
  lucide.createIcons();
}

async function persistProductsSortOrder(cat) {
  if (!window.sbClient || !cat) return;
  await Promise.all(
    cat.products.map((p, i) =>
      window.sbClient.from('products').update({ sort_order: i }).eq('id', p.id)
    )
  );
}

async function moveBackendProduct(prodId, delta) {
  const ag = getCurrentAgency();
  const cat = getActiveCatalog(ag);
  if (!cat) return;
  const idx = cat.products.findIndex(p => p.id === prodId);
  const targetIdx = idx + delta;
  if (idx < 0 || targetIdx < 0 || targetIdx >= cat.products.length) return;}
