// ============================================================================
// LOGICA APPLICATIVA PRINCIPALE – EDUCATALOGO B2B 2026 (COLLEGATA A SUPABASE)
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
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

let appState = {
  agencies: [],
  session: null,
  pendingAgencyId: null
};

let isPublicShareMode = false;
let publicShareType = null; // 'product' | 'catalog'
let backendActiveTab = 'catalog';
let isAdminCatalogPreview = false;
let catalogSelectedSector = 'Tutti';
let catalogSelectedType = 'Tutte';
let catalogSelectedBrand = 'Tutti';
let activeDetailProductId = null;
let activeDetailSlideIdx = 0;
let pendingOrderPhotoDataUrl = '';
let activeCsvMode = 'products';

let editorProductCovers = [];
let editorCarouselIndex = 0;
let touchDragProductId = null;

function isValidUuid(value) {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

function showToast(msg) {
  const box = document.getElementById('toast-box');
  if (!box) return;
  box.textContent = msg;
  box.classList.remove('hidden');
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => box.classList.add('hidden'), 3200);
}
window.showToast = showToast;

async function execGuarded(btn, fn, loadingLabel) {
  if (typeof window.runGuardedAction === 'function') {
    return window.runGuardedAction(btn, fn, loadingLabel);
  }
  const originalText = btn ? btn.textContent : '';
  if (btn) {
    btn.disabled = true;
    if (loadingLabel) btn.textContent = loadingLabel;
  }
  try {
    return await fn();
  } finally {
    if (btn) {
      btn.disabled = false;
      if (loadingLabel && originalText) btn.textContent = originalText;
    }
  }
}

function getSb() {
  if (typeof window.getSupabaseClient === 'function') {
    return window.getSupabaseClient();
  }
  return window.sbClient || null;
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

function parseProductImagesJson(imagesJson, fallbackSector = 'Primaria') {
  if (Array.isArray(imagesJson)) {
    return {
      covers: imagesJson,
      meta: { isbn: '', brand: '', sectorCategory: fallbackSector, classes: '', authors: '', description: '' }
    };
  }
  if (imagesJson && typeof imagesJson === 'object') {
    return {
      covers: Array.isArray(imagesJson.covers) ? imagesJson.covers : [],
      meta: {
        isbn: imagesJson.meta?.isbn || '',
        brand: imagesJson.meta?.brand || '',
        sectorCategory: imagesJson.meta?.sectorCategory || fallbackSector,
        classes: imagesJson.meta?.classes || '',
        authors: imagesJson.meta?.authors || '',
        description: imagesJson.meta?.description || ''
      }
    };
  }
  return {
    covers: [],
    meta: { isbn: '', brand: '', sectorCategory: fallbackSector, classes: '', authors: '', description: '' }
  };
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
        const parsed = parseProductImagesJson(p.images_json, c.sector_category || 'Primaria');
        return {
          id: p.id,
          isbn: parsed.meta.isbn,
          brand: parsed.meta.brand,
          title: p.title,
          sectorCategory: parsed.meta.sectorCategory || c.sector_category || 'Primaria',
          productType: p.product_type || 'Scolastica',
          classes: parsed.meta.classes,
          authors: parsed.meta.authors,
          description: parsed.meta.description,
          covers: parsed.covers,
          sortOrder: p.sort_order ?? 0,
          orderEnabled: Boolean(p.order_enabled),
          isPublic: p.is_public !== false,
          allowPublicCopies: Boolean(p.allow_public_copies)
        };
      });

    return {
      id: c.id,
      name: c.title,
      sectorCategory: c.sector_category || 'Primaria',
      isPublished: Boolean(c.is_published),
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
      teacher: parsedNotes.teacher || '',
      school: parsedNotes.school || parsedNotes.contact || '',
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
    name: agRow.name || agRow.agency_name || 'Agenzia',
    piva: agRow.vat_number || '',
    address: agRow.address || '',
    phone: agRow.phone || agRow.contact_phone || '',
    logoUrl: agRow.logo_url || agRow.agency_logo || '',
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
   CONDIVISIONE PUBBLICA SENZA LOGIN (?p= PRODUCT / ?c= CATALOG)
===================================================================== */
function getPublicShareParams() {
  const params = new URLSearchParams(window.location.search || '');
  const productId = (params.get('p') || params.get('product') || '').trim();
  const agencyId = (params.get('c') || params.get('agency') || '').trim();
  const legacyCatalogId = (params.get('catalog') || '').trim();
  return { productId, agencyId, legacyCatalogId };
}
window.getPublicShareParams = getPublicShareParams;

function buildProductShareUrl(productId) {
  const base = `${window.location.origin}${window.location.pathname}`;
  return `${base}?p=${encodeURIComponent(productId)}`;
}

function buildCatalogShareUrl(agencyId) {
  const base = `${window.location.origin}${window.location.pathname}`;
  return `${base}?c=${encodeURIComponent(agencyId)}`;
}

async function copyOrShareLink(url, title) {
  if (navigator.share) {
    try {
      await navigator.share({ title: title || 'Condivisione', url });
      return;
    } catch (err) {
      if (err && err.name === 'AbortError') return;
    }
  }
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(url);
      showToast('Link copiato negli appunti');
      return;
    } catch (_) {}
  }
  prompt('Copia il link di condivisione:', url);
}

async function shareProductLink(productId, title) {
  if (!productId) return;
  const url = buildProductShareUrl(productId);
  await copyOrShareLink(url, title || 'Scheda Prodotto');
}
window.shareProductLink = shareProductLink;

async function shareCatalogLink(agencyId, title) {
  if (!agencyId) return;
  const url = buildCatalogShareUrl(agencyId);
  await copyOrShareLink(url, title || 'Catalogo');
}
window.shareCatalogLink = shareCatalogLink;

function applyPublicShareChrome() {
  isPublicShareMode = true;
  isAdminCatalogPreview = false;
  document.getElementById('view-auth')?.classList.add('hidden');
  document.getElementById('view-backend')?.classList.add('hidden');
  document.getElementById('cat-admin-preview-bar')?.classList.add('hidden');
  document.getElementById('cat-logout-btn')?.classList.add('hidden');
  document.getElementById('cat-catalog-switcher')?.classList.add('hidden');
  document.getElementById('be-preview-catalog-btn')?.classList.add('hidden');
}

function mapRpcPublicProduct(pRow, aRow) {
  const parsed = parseProductImagesJson(pRow.images_json, '');
  const covers = parsed.covers.length
    ? parsed.covers
    : (pRow.image_url ? [pRow.image_url] : []);

  return {
    id: pRow.id,
    isbn: pRow.code || pRow.sku || parsed.meta.isbn || '',
    brand: parsed.meta.brand || aRow.agency_name || 'Agenzia',
    title: pRow.name || pRow.title || 'Prodotto',
    sectorCategory: parsed.meta.sectorCategory || '',
    productType: '',
    classes: parsed.meta.classes || '',
    authors: parsed.meta.authors || '',
    description: pRow.description || parsed.meta.description || '',
    covers,
    price: pRow.price ?? null,
    isPublic: true,
    allowPublicCopies: Boolean(pRow.allow_public_copies),
    orderEnabled: Boolean(pRow.allow_public_copies)
  };
}

async function loadAndRenderPublicProduct(productId) {
  if (!isValidUuid(productId)) {
    throw new Error('Link prodotto non valido (identificativo non riconosciuto).');
  }
  const sb = getSb();
  if (!sb) throw new Error('Client Supabase non disponibile.');

  const { data, error } = await sb.rpc('get_public_product', {
    p_product_id: productId.trim()
  });
  if (error) {
    throw new Error(typeof mapSupabaseErrorToItalian === 'function' ? mapSupabaseErrorToItalian(error) : error.message);
  }
  if (!data || !data.product) {
    throw new Error('Prodotto non trovato o non disponibile in condivisione pubblica.');
  }

  const pRow = data.product;
  const aRow = data.agency || {};
  const mappedProd = mapRpcPublicProduct(pRow, aRow);

  const mappedAgency = {
    id: pRow.agency_id || aRow.id || null,
    name: aRow.agency_name || 'Agenzia',
    piva: '',
    adminName: aRow.agency_name || 'Agenzia',
    adminEmail: aRow.contact_email || '',
    ordersEmail: aRow.contact_email || '',
    phone: aRow.contact_phone || '',
    logoUrl: aRow.agency_logo || '',
    activeCatalogId: 'public-single',
    sectorCategories: [...DEFAULT_SECTORS],
    productTypes: JSON.parse(JSON.stringify(DEFAULT_TYPES)),
    catalogs: [{
      id: 'public-single',
      name: aRow.agency_name || 'Catalogo Pubblico',
      sectorCategory: '',
      isPublished: true,
      products: [mappedProd]
    }],
    agents: [],
    orders: [],
    ratings: []
  };

  appState.agencies = [mappedAgency];
  appState.session = null;
  publicShareType = 'product';
  applyPublicShareChrome();

  document.getElementById('view-catalog')?.classList.remove('hidden');
  document.getElementById('cat-header-title').textContent = mappedAgency.name;
  document.getElementById('cat-header-subtitle').textContent = 'Scheda prodotto condivisa';
  renderCatalogProducts();
  updateAgentBanner();
  openProductDetail(mappedProd.id);
}

async function loadAndRenderPublicCatalog(agencyId) {
  if (!isValidUuid(agencyId)) {
    throw new Error('Link catalogo non valido (identificativo non riconosciuto).');
  }
  const sb = getSb();
  if (!sb) throw new Error('Client Supabase non disponibile.');

  const { data, error } = await sb.rpc('get_public_catalog', {
    p_agency_id: agencyId.trim()
  });
  if (error) {
    throw new Error(typeof mapSupabaseErrorToItalian === 'function' ? mapSupabaseErrorToItalian(error) : error.message);
  }
  if (!data || !data.agency) {
    throw new Error('Catalogo pubblico non trovato o non disponibile.');
  }

  const aRow = data.agency || {};
  const rawProducts = Array.isArray(data.products) ? data.products : [];
  const mappedProducts = rawProducts.map(pRow => mapRpcPublicProduct(pRow, aRow));

  const mappedAgency = {
    id: aRow.id || agencyId.trim(),
    name: aRow.agency_name || 'Agenzia',
    piva: '',
    adminName: aRow.agency_name || 'Agenzia',
    adminEmail: aRow.contact_email || '',
    ordersEmail: aRow.contact_email || '',
    phone: aRow.contact_phone || '',
    logoUrl: aRow.agency_logo || '',
    activeCatalogId: 'public-catalog',
    sectorCategories: [...DEFAULT_SECTORS],
    productTypes: JSON.parse(JSON.stringify(DEFAULT_TYPES)),
    catalogs: [{
      id: 'public-catalog',
      name: `Catalogo ${aRow.agency_name || ''}`.trim(),
      sectorCategory: '',
      isPublished: true,
      products: mappedProducts
    }],
    agents: [],
    orders: [],
    ratings: []
  };

  appState.agencies = [mappedAgency];
  appState.session = null;
  publicShareType = 'catalog';
  applyPublicShareChrome();
  openCatalogScreen();
}

async function submitPublicCopyRequestRpc({ productId, quantity, customerName, customerContact, notes }) {
  const sb = getSb();
  if (!sb) throw new Error('Client Supabase non disponibile.');

  const { data, error } = await sb.rpc('submit_public_copy_request', {
    p_product_id: productId,
    p_quantity: Number(quantity),
    p_customer_name: customerName,
    p_customer_contact: customerContact,
    p_notes: notes || null
  });
  if (error) {
    throw new Error(typeof mapSupabaseErrorToItalian === 'function' ? mapSupabaseErrorToItalian(error) : error.message);
  }
  return data;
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
window.switchAuthTab = switchAuthTab;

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

async function applySupabaseSessionContext(sessionCtx) {
  if (!sessionCtx || !sessionCtx.profile) return null;
  isPublicShareMode = false;
  publicShareType = null;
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
window.applySupabaseSessionContext = applySupabaseSessionContext;

async function restorePortalSession() {
  try {
    if (window.authModule && typeof window.authModule.getCurrentSessionContext === 'function') {
      return await window.authModule.getCurrentSessionContext();
    }
    const sb = getSb();
    if (!sb || !sb.auth) {
      return null;
    }
    const { data, error } = await sb.auth.getSession();
    if (error || !data || !data.session || !data.session.user) {
      return null;
    }
    const user = data.session.user;
    const { data: profile } = await sb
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
window.restorePortalSession = restorePortalSession;

async function handleLoginSubmit(e) {
  e.preventDefault();
  const btn = document.getElementById('btn-auth-login-submit');
  const email = document.getElementById('login-email').value.trim();
  const password = document.getElementById('login-password').value;
  const remember = document.getElementById('login-remember').checked;

  await execGuarded(btn, async () => {
    try {
      const loginFn =
        (window.authModule && typeof window.authModule.loginUser === 'function' && window.authModule.loginUser) ||
        (typeof window.loginUser === 'function' && window.loginUser);

      if (!loginFn) {
        throw new Error('Modulo auth non caricato: verifica js/auth.js in index.html.');
      }

      const ctx = await loginFn(email, password);
      saveRememberedCredentials(email, remember);
      await applySupabaseSessionContext(ctx);
    } catch (err) {
      showToast(err.message || 'Errore durante l’accesso');
    }
  }, 'Accesso in corso...');
}
window.handleLoginSubmit = handleLoginSubmit;

function openPasswordRecoveryModal() {
  document.getElementById('rec-email').value = document.getElementById('login-email').value || '';
  document.getElementById('rec-new-password').value = '';
  document.getElementById('modal-password-recovery').classList.remove('hidden');
}
window.openPasswordRecoveryModal = openPasswordRecoveryModal;

async function handlePasswordRecoverySubmit(e) {
  e.preventDefault();
  const targetEmail = document.getElementById('rec-email').value.trim();
  if (!targetEmail) return;

  try {
    const sb = getSb();
    if (window.authModule && typeof window.authModule.sendPasswordResetEmail === 'function') {
      await window.authModule.sendPasswordResetEmail(targetEmail);
    } else if (sb) {
      const { error } = await sb.auth.resetPasswordForEmail(targetEmail, {
        redirectTo: window.location.origin + window.location.pathname
      });
      if (error) throw new Error(mapSupabaseErrorToItalian(error));
    }
    closeModal('modal-password-recovery');
    showToast('Email di reimpostazione password inviata a ' + targetEmail);
  } catch (err) {
    showToast(err.message || 'Errore invio email di ripristino');
  }
}
window.handlePasswordRecoverySubmit = handlePasswordRecoverySubmit;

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
window.updatePasswordStrengthIndicator = updatePasswordStrengthIndicator;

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

  await execGuarded(btn, async () => {
    try {
      const registerFn =
        (window.authModule && typeof window.authModule.registerNewAgency === 'function' && window.authModule.registerNewAgency) ||
        (typeof window.registerNewAgency === 'function' && window.registerNewAgency);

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
window.handleRegisterAgency = handleRegisterAgency;

function cancelPendingVerification() {
  appState.pendingAgencyId = null;
  switchAuthTab('login');
}
window.cancelPendingVerification = cancelPendingVerification;

async function logoutToAuth() {
  try {
    if (window.authModule && typeof window.authModule.logoutUser === 'function') {
      await window.authModule.logoutUser();
    } else if (typeof window.logoutUser === 'function') {
      await window.logoutUser();
    }
  } catch (err) {
    console.warn('Errore durante il logout:', err);
  }
  window.currentAuthContext = null;
  appState.session = null;
  appState.agencies = [];
  isAdminCatalogPreview = false;
  isPublicShareMode = false;
  publicShareType = null;
  document.getElementById('view-backend').classList.add('hidden');
  document.getElementById('view-catalog').classList.add('hidden');
  document.getElementById('view-auth').classList.remove('hidden');
  loadRememberedCredentials();
}
window.logoutToAuth = logoutToAuth;

/* =====================================================================
2. PANNELLO BACK-END AGENZIA / MAGAZZINO (BLOCCATO SENZA SESSIONE)
===================================================================== */
function openBackendScreen() {
  if (isPublicShareMode || !appState.session) {
    document.getElementById('view-backend')?.classList.add('hidden');
    if (isPublicShareMode && appState.agencies.length) {
      openCatalogScreen();
    } else {
      document.getElementById('view-catalog')?.classList.add('hidden');
      document.getElementById('view-auth')?.classList.remove('hidden');
    }
    return;
  }

  const ag = getCurrentAgency();
  const isWarehouse = appState.session.role === 'warehouse';
  if (appState.session.role === 'agent') {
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
  if (window.lucide?.createIcons) window.lucide.createIcons();
}
window.openBackendScreen = openBackendScreen;

function switchBackendTab(tab) {
  if (isPublicShareMode || !appState.session) return;
  const isWarehouse = appState.session.role === 'warehouse';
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
  if (window.lucide?.createIcons) window.lucide.createIcons();
}
window.switchBackendTab = switchBackendTab;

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
window.openCatalogModal = openCatalogModal;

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
      const created = await saveCatalogRecord({
        title,
        sector_category: ag.sectorCategories[0] || 'Primaria',
        is_published: true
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
window.saveAgencyCatalogModal = saveAgencyCatalogModal;

function switchAgencyActiveCatalog(catId) {
  const ag = getCurrentAgency();
  ag.activeCatalogId = catId;
  renderBackendCatalogList();
}
window.switchAgencyActiveCatalog = switchAgencyActiveCatalog;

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
  if (window.lucide?.createIcons) window.lucide.createIcons();
}
window.openDeleteCatalogConfirmModal = openDeleteCatalogConfirmModal;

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
window.confirmDeleteCurrentCatalog = confirmDeleteCurrentCatalog;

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
            ${p.allowPublicCopies ? '<span class="text-[10px] font-extrabold bg-emerald-100 text-ios-greenDark px-2 py-0.5 rounded-full">Copie Pubbliche</span>' : ''}
          </div>
          <div class="text-xs font-black text-ios-ink truncate mt-0.5">${p.title}</div>
          <div class="text-[11px] font-mono text-ios-muted">ISBN: ${p.isbn || '—'} ${p.covers && p.covers.length > 1 ? `• ${p.covers.length} foto` : ''}</div>
        </div>
      </div>
      <div class="flex items-center gap-1.5 shrink-0">
        <button type="button" onclick="shareProductLink('${p.id}', '${String(p.title || '').replace(/'/g, "\\'")}')" class="p-2 rounded-xl bg-white border border-ios-hairline text-ios-blue" title="Condividi link pubblico">
          <i data-lucide="share-2" class="w-3.5 h-3.5"></i>
        </button>
        <button type="button" onclick="openBackendProductModal('${p.id}')" class="p-2 rounded-xl bg-white border border-ios-hairline text-ios-blue" title="Modifica">
          <i data-lucide="pencil" class="w-3.5 h-3.5"></i>
        </button>
        <button type="button" onclick="deleteBackendProduct('${p.id}')" class="p-2 rounded-xl bg-white border border-ios-hairline text-ios-red" title="Elimina">
          <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
        </button>
      </div>
    </div>`;
  }).join('');
  if (window.lucide?.createIcons) window.lucide.createIcons();
}
window.renderBackendCatalogList = renderBackendCatalogList;

async function persistProductsSortOrder(cat) {
  const sb = getSb();
  if (!sb || !cat) return;
  await Promise.all(
    cat.products.map((p, i) =>
      sb.from('products').update({ sort_order: i }).eq('id', p.id)
    )
  );
}

async function moveBackendProduct(prodId, delta) {
  const ag = getCurrentAgency();
  const cat = getActiveCatalog(ag);
  if (!cat) return;
  const idx = cat.products.findIndex(p => p.id === prodId);
  const targetIdx = idx + delta;
  if (idx < 0 || targetIdx < 0 || targetIdx >= cat.products.length) return;
  const [item] = cat.products.splice(idx, 1);
  cat.products.splice(targetIdx, 0, item);
  renderBackendCatalogList();
  await persistProductsSortOrder(cat);
}
window.moveBackendProduct = moveBackendProduct;

function handleProductTouchStart(e, prodId) {
  touchDragProductId = prodId;
}
window.handleProductTouchStart = handleProductTouchStart;

function handleProductTouchMove(e) {
  if (!touchDragProductId || !e.touches || !e.touches.length) return;
  const touch = e.touches[0];
  const el = document.elementFromPoint(touch.clientX, touch.clientY);
  const row = el ? el.closest('.be-prod-row') : null;
  if (!row) return;
  const overId = row.getAttribute('data-prod-id');
  if (!overId || overId === touchDragProductId) return;

  const ag = getCurrentAgency();
  const cat = getActiveCatalog(ag);
  if (!cat) return;
  const fromIdx = cat.products.findIndex(p => p.id === touchDragProductId);
  const toIdx = cat.products.findIndex(p => p.id === overId);
  if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;

  const [moved] = cat.products.splice(fromIdx, 1);
  cat.products.splice(toIdx, 0, moved);
  renderBackendCatalogList();
}
window.handleProductTouchMove = handleProductTouchMove;

async function handleProductTouchEnd() {
  if (touchDragProductId) {
    touchDragProductId = null;
    await persistProductsSortOrder(getActiveCatalog(getCurrentAgency()));
  }
}
window.handleProductTouchEnd = handleProductTouchEnd;

/* =====================================================================
   CATEGORIE DI SETTORE & TIPOLOGIE DI PRODOTTO
===================================================================== */
function renderBackendSectorsAndTypes() {
  const ag = getCurrentAgency();
  const emailEl = document.getElementById('be-cat-orders-email');
  if (emailEl) emailEl.textContent = ag.ordersEmail || ag.adminEmail;

  const secContainer = document.getElementById('be-sector-categories-list');
  secContainer.innerHTML = (ag.sectorCategories || []).map((sec, idx) => `
    <div class="flex items-center justify-between gap-2 p-2 rounded-xl bg-ios-bg border border-ios-sep">
      <span class="text-xs font-extrabold text-ios-ink truncate">${sec}</span>
      <div class="flex items-center gap-1 shrink-0">
        <button type="button" onclick="editSectorCategory(${idx})" class="p-1.5 rounded-lg bg-white border border-ios-hairline text-ios-blue" title="Modifica">
          <i data-lucide="pencil" class="w-3 h-3"></i>
        </button>
        <button type="button" onclick="deleteSectorCategory(${idx})" class="p-1.5 rounded-lg bg-white border border-ios-hairline text-ios-red" title="Elimina">
          <i data-lucide="trash-2" class="w-3 h-3"></i>
        </button>
      </div>
    </div>
  `).join('');

  const typeContainer = document.getElementById('be-product-types-list');
  typeContainer.innerHTML = (ag.productTypes || []).map((pt, idx) => `
    <div class="flex flex-wrap items-center justify-between gap-1.5 p-2 rounded-xl bg-ios-bg border border-ios-sep">
      <div class="flex items-center gap-1.5 min-w-0">
        <span class="text-xs font-extrabold text-ios-ink truncate">${pt.name}</span>
        <span class="text-[9px] font-extrabold px-1.5 py-0.5 rounded-full ${pt.orderable ? 'bg-amber-100 text-amber-900' : 'bg-white text-ios-muted border border-ios-hairline'}">
          ${pt.orderable ? 'Ordina visibile' : 'Ordina nascosto'}
        </span>
      </div>
      <div class="flex items-center gap-1 shrink-0">
        <button type="button" onclick="toggleProductTypeOrderable(${idx})" class="px-2 py-1 rounded-lg text-[10px] font-extrabold border transition ${pt.orderable ? 'bg-amber-50 border-ios-orange text-amber-900' : 'bg-white border-ios-hairline text-ios-ink'}">
          ${pt.orderable ? 'Disattiva Ordini' : 'Abilita Ordini'}
        </button>
        <button type="button" onclick="editProductType(${idx})" class="p-1.5 rounded-lg bg-white border border-ios-hairline text-ios-blue" title="Modifica">
          <i data-lucide="pencil" class="w-3 h-3"></i>
        </button>
        <button type="button" onclick="deleteProductType(${idx})" class="p-1.5 rounded-lg bg-white border border-ios-hairline text-ios-red" title="Elimina">
          <i data-lucide="trash-2" class="w-3 h-3"></i>
        </button>
      </div>
    </div>
  `).join('');
  if (window.lucide?.createIcons) window.lucide.createIcons();
}

function addAgencySectorCategory(e) {
  e.preventDefault();
  const ag = getCurrentAgency();
  const input = document.getElementById('be-new-sector-input');
  const val = (input.value || '').trim();
  if (!val) return;
  if (ag.sectorCategories.some(s => s.toLowerCase() === val.toLowerCase())) {
    showToast('Settore già presente');
    return;
  }
  ag.sectorCategories.push(val);
  input.value = '';
  renderBackendSectorsAndTypes();
  showToast('Settore "' + val + '" aggiunto');
}
window.addAgencySectorCategory = addAgencySectorCategory;

function editSectorCategory(idx) {
  const ag = getCurrentAgency();
  const oldName = ag.sectorCategories[idx];
  if (!oldName) return;
  const updated = prompt('Modifica categoria di settore:', oldName);
  if (!updated || !updated.trim() || updated.trim() === oldName) return;
  ag.sectorCategories[idx] = updated.trim();
  renderBackendCatalogTab();
}
window.editSectorCategory = editSectorCategory;

function deleteSectorCategory(idx) {
  const ag = getCurrentAgency();
  if (ag.sectorCategories.length <= 1) return;
  ag.sectorCategories.splice(idx, 1);
  renderBackendSectorsAndTypes();
}
window.deleteSectorCategory = deleteSectorCategory;

function addAgencyProductType(e) {
  e.preventDefault();
  const ag = getCurrentAgency();
  const input = document.getElementById('be-new-type-input');
  const val = (input.value || '').trim();
  if (!val) return;
  if (ag.productTypes.some(t => t.name.toLowerCase() === val.toLowerCase())) {
    showToast('Tipologia già presente');
    return;
  }
  ag.productTypes.push({ name: val, orderable: true });
  input.value = '';
  renderBackendSectorsAndTypes();
  showToast('Tipologia "' + val + '" aggiunta');
}
window.addAgencyProductType = addAgencyProductType;

async function toggleProductTypeOrderable(idx) {
  const ag = getCurrentAgency();
  const item = ag.productTypes[idx];
  if (!item) return;
  item.orderable = !item.orderable;

  const sb = getSb();
  if (sb && ag.id) {
    await sb
      .from('products')
      .update({ order_enabled: item.orderable })
      .eq('agency_id', ag.id)
      .eq('product_type', item.name);
    await syncWorkspaceIntoAppState();
  }
  renderBackendCatalogTab();
  showToast(`${item.name}: pulsante Ordina ${item.orderable ? 'attivato' : 'nascosto nel Front-End'}`);
}
window.toggleProductTypeOrderable = toggleProductTypeOrderable;

function editProductType(idx) {
  const ag = getCurrentAgency();
  const item = ag.productTypes[idx];
  if (!item) return;
  const updated = prompt('Modifica tipologia di prodotto:', item.name);
  if (!updated || !updated.trim() || updated.trim() === item.name) return;
  item.name = updated.trim();
  renderBackendCatalogTab();
}
window.editProductType = editProductType;

function deleteProductType(idx) {
  const ag = getCurrentAgency();
  if (ag.productTypes.length <= 1) return;
  ag.productTypes.splice(idx, 1);
  renderBackendSectorsAndTypes();
}
window.deleteProductType = deleteProductType;

/* =====================================================================
   MODALE PRODOTTO BACK-END (SALVATAGGIO SU SUPABASE public.products)
===================================================================== */
async function openBackendProductModal(prodId) {
  if (isPublicShareMode || !appState.session) return;
  const ag = getCurrentAgency();
  let cat = getActiveCatalog(ag);
  if (!cat) {
    const created = await saveCatalogRecord({
      title: 'Catalogo Generale 2026',
      sector_category: ag.sectorCategories[0] || 'Primaria',
      is_published: true
    });
    await syncWorkspaceIntoAppState();
    cat = getActiveCatalog(getCurrentAgency(), created.id);
  }
  const prod = prodId ? cat.products.find(p => p.id === prodId) : null;

  const sectorSel = document.getElementById('be-prod-sector');
  sectorSel.innerHTML = (ag.sectorCategories || DEFAULT_SECTORS).map(s => `<option value="${s}">${s}</option>`).join('');

  const typeSel = document.getElementById('be-prod-type');
  typeSel.innerHTML = (ag.productTypes || DEFAULT_TYPES).map(t => `<option value="${t.name}">${t.name} (${t.orderable ? 'Ordina attivo' : 'Solo catalogo'})</option>`).join('');

  document.getElementById('modal-be-product-title').textContent = prod ? 'Modifica Prodotto' : 'Nuovo Prodotto';
  document.getElementById('be-prod-id').value = prod ? prod.id : '';
  document.getElementById('be-prod-isbn').value = prod ? prod.isbn : '';
  document.getElementById('be-prod-brand').value = prod ? prod.brand : '';
  document.getElementById('be-prod-title').value = prod ? prod.title : '';
  sectorSel.value = prod && prod.sectorCategory ? prod.sectorCategory : (ag.sectorCategories[0] || 'Primaria');
  typeSel.value = prod && prod.productType ? prod.productType : (ag.productTypes[0]?.name || 'Scolastica');
  document.getElementById('be-prod-classes').value = prod ? prod.classes : '';
  document.getElementById('be-prod-authors').value = prod ? prod.authors : '';
  document.getElementById('be-prod-desc').value = prod ? prod.description : '';
  document.getElementById('be-prod-url-add').value = '';

  const isPublicEl = document.getElementById('be-prod-is-public');
  if (isPublicEl) isPublicEl.checked = prod ? prod.isPublic !== false : true;

  const allowCopiesEl = document.getElementById('be-prod-allow-public-copies');
  if (allowCopiesEl) allowCopiesEl.checked = prod ? Boolean(prod.allowPublicCopies) : false;

  editorProductCovers = prod && Array.isArray(prod.covers) ? [...prod.covers] : [];
  editorCarouselIndex = 0;
  renderEditorCarousel();

  document.getElementById('modal-be-product').classList.remove('hidden');
  if (window.lucide?.createIcons) window.lucide.createIcons();
}
window.openBackendProductModal = openBackendProductModal;

function handleProdDropzoneDragOver(e) {
  e.preventDefault();
  document.getElementById('prod-dropzone').classList.add('drag-over-active');
}
window.handleProdDropzoneDragOver = handleProdDropzoneDragOver;

function handleProdDropzoneDragLeave(e) {
  e.preventDefault();
  document.getElementById('prod-dropzone').classList.remove('drag-over-active');
}
window.handleProdDropzoneDragLeave = handleProdDropzoneDragLeave;

function handleProdDropzoneDrop(e) {
  e.preventDefault();
  document.getElementById('prod-dropzone').classList.remove('drag-over-active');
  if (e.dataTransfer && e.dataTransfer.files) {
    processProductImageFiles(e.dataTransfer.files);
  }
}
window.handleProdDropzoneDrop = handleProdDropzoneDrop;

function handleProdFileInputChange(e) {
  if (e.target && e.target.files) {
    processProductImageFiles(e.target.files);
    e.target.value = '';
  }
}
window.handleProdFileInputChange = handleProdFileInputChange;

function processProductImageFiles(fileList) {
  const files = Array.from(fileList).filter(f => f.type.startsWith('image/'));
  if (!files.length) {
    showToast('Seleziona uno o più file immagine validi');
    return;
  }
  files.forEach(file => {
    const reader = new FileReader();
    reader.onload = ev => {
      editorProductCovers.push(ev.target.result);
      editorCarouselIndex = editorProductCovers.length - 1;
      renderEditorCarousel();
    };
    reader.readAsDataURL(file);
  });
  showToast(`${files.length} immagine/i aggiunta/e al carosello`);
}

function addProductCoverFromUrl() {
  const input = document.getElementById('be-prod-url-add');
  const url = (input.value || '').trim();
  if (!url) return;
  editorProductCovers.push(url);
  editorCarouselIndex = editorProductCovers.length - 1;
  input.value = '';
  renderEditorCarousel();
}
window.addProductCoverFromUrl = addProductCoverFromUrl;

function stepEditorCarousel(delta) {
  if (editorProductCovers.length <= 1) return;
  editorCarouselIndex = (editorCarouselIndex + delta + editorProductCovers.length) % editorProductCovers.length;
  renderEditorCarousel();
}
window.stepEditorCarousel = stepEditorCarousel;

function setPrincipalCover(idx) {
  if (idx <= 0 || idx >= editorProductCovers.length) return;
  const [selected] = editorProductCovers.splice(idx, 1);
  editorProductCovers.unshift(selected);
  editorCarouselIndex = 0;
  renderEditorCarousel();
  showToast('Copertina impostata come principale');
}
window.setPrincipalCover = setPrincipalCover;

function moveEditorCover(idx, delta) {
  const target = idx + delta;
  if (target < 0 || target >= editorProductCovers.length) return;
  const [item] = editorProductCovers.splice(idx, 1);
  editorProductCovers.splice(target, 0, item);
  editorCarouselIndex = target;
  renderEditorCarousel();
}
window.moveEditorCover = moveEditorCover;

function removeEditorCover(idx) {
  editorProductCovers.splice(idx, 1);
  if (editorCarouselIndex >= editorProductCovers.length) {
    editorCarouselIndex = Math.max(0, editorProductCovers.length - 1);
  }
  renderEditorCarousel();
}
window.removeEditorCover = removeEditorCover;

function renderEditorCarousel() {
  const box = document.getElementById('be-prod-carousel-editor');
  if (!editorProductCovers.length) {
    box.classList.add('hidden');
    return;
  }
  box.classList.remove('hidden');
  const preview = document.getElementById('editor-carousel-preview-img');
  preview.src = editorProductCovers[editorCarouselIndex] || editorProductCovers[0];

  const thumbs = document.getElementById('editor-carousel-thumbs');
  thumbs.innerHTML = editorProductCovers.map((src, idx) => `
    <div class="bg-white rounded-xl border ${idx === editorCarouselIndex ? 'border-ios-blue ring-1 ring-ios-blue' : 'border-ios-sep'} p-2 space-y-1.5">
      <div class="relative cursor-pointer" onclick="editorCarouselIndex=${idx};renderEditorCarousel()">
        <img src="${src}" alt="Slide ${idx + 1}" class="w-full h-20 object-contain rounded-lg bg-ios-bg" />
        ${idx === 0
          ? '<span class="absolute top-1 left-1 text-[9px] font-black bg-ios-blue text-white px-1.5 py-0.5 rounded-full">★ Principale</span>'
          : `<span class="absolute top-1 left-1 text-[9px] font-bold bg-black/60 text-white px-1.5 py-0.5 rounded-full">#${idx + 1}</span>`}
      </div>
      <div class="flex items-center justify-between gap-1">
        <div class="flex items-center gap-0.5">
          <button type="button" onclick="moveEditorCover(${idx}, -1)" ${idx === 0 ? 'disabled' : ''} class="p-1 rounded bg-ios-bg text-ios-ink disabled:opacity-30" title="Sposta indietro">
            <i data-lucide="arrow-left" class="w-3 h-3"></i>
          </button>
          <button type="button" onclick="moveEditorCover(${idx}, 1)" ${idx === editorProductCovers.length - 1 ? 'disabled' : ''} class="p-1 rounded bg-ios-bg text-ios-ink disabled:opacity-30" title="Sposta avanti">
            <i data-lucide="arrow-right" class="w-3 h-3"></i>
          </button>
        </div>
        ${idx !== 0
          ? `<button type="button" onclick="setPrincipalCover(${idx})" class="text-[9px] font-extrabold text-ios-blue bg-blue-50 px-1.5 py-0.5 rounded">Principale</button>`
          : '<span class="text-[9px] font-bold text-ios-greenDark">Copertina 1</span>'}
        <button type="button" onclick="removeEditorCover(${idx})" class="p-1 rounded bg-red-50 text-ios-red" title="Rimuovi">
          <i data-lucide="x" class="w-3 h-3"></i>
        </button>
      </div>
    </div>
  `).join('');
  if (window.lucide?.createIcons) window.lucide.createIcons();
}

async function saveBackendProduct(e) {
  e.preventDefault();
  if (isPublicShareMode || !appState.session) return;
  const ag = getCurrentAgency();
  const cat = getActiveCatalog(ag);
  if (!cat) return;

  const id = document.getElementById('be-prod-id').value || null;
  const isbn = document.getElementById('be-prod-isbn').value.trim();
  const brand = document.getElementById('be-prod-brand').value.trim();
  const title = document.getElementById('be-prod-title').value.trim();
  const sectorCategory = document.getElementById('be-prod-sector').value;
  const productType = document.getElementById('be-prod-type').value;
  const classes = document.getElementById('be-prod-classes').value.trim();
  const authors = document.getElementById('be-prod-authors').value.trim();
  const description = document.getElementById('be-prod-desc').value.trim();

  const isPublicEl = document.getElementById('be-prod-is-public');
  const allowCopiesEl = document.getElementById('be-prod-allow-public-copies');
  const isPublic = isPublicEl ? Boolean(isPublicEl.checked) : true;
  const allowPublicCopies = allowCopiesEl ? Boolean(allowCopiesEl.checked) : false;

  const covers = editorProductCovers.length
    ? [...editorProductCovers]
    : [`https://placehold.co/320x440/007AFF/FFFFFF?text=${encodeURIComponent(title.slice(0, 18))}`];

  try {
    const saved = await saveProductRecord({
      catalog_id: cat.id,
      title,
      product_type: productType,
      images: covers,
      isbn,
      brand,
      sectorCategory,
      classes,
      authors,
      description,
      order_enabled: isProductTypeOrderable(ag, productType),
      is_public: isPublic,
      allow_public_copies: allowPublicCopies
    }, id);

    const sb = getSb();
    const targetId = id || saved?.id;
    if (sb && targetId) {
      await sb
        .from('products')
        .update({
          is_public: isPublic,
          allow_public_copies: allowPublicCopies
        })
        .eq('id', targetId);
    }

    await syncWorkspaceIntoAppState();
    closeModal('modal-be-product');
    renderBackendCatalogTab();
    showToast('Prodotto salvato su Supabase');
  } catch (err) {
    showToast(err.message || 'Errore salvataggio prodotto');
  }
}
window.saveBackendProduct = saveBackendProduct;

async function deleteBackendProduct(prodId) {
  if (isPublicShareMode || !appState.session) return;
  try {
    await deleteProductRecord(prodId);
    await syncWorkspaceIntoAppState();
    renderBackendCatalogTab();
    showToast('Prodotto eliminato');
  } catch (err) {
    showToast(err.message || 'Errore eliminazione prodotto');
  }
}
window.deleteBackendProduct = deleteBackendProduct;

/* =====================================================================
   AGENTI & ZONE BACK-END + CSV
===================================================================== */
function renderBackendAgentsTab() {
  const ag = getCurrentAgency();
  const container = document.getElementById('be-agents-list');
  if (!ag.agents.length) {
    container.innerHTML = '<div class="text-center py-6 text-xs text-ios-muted">Nessun agente collegato all’agenzia su Supabase.</div>';
    return;
  }
  container.innerHTML = ag.agents.map(a => `
    <div class="p-3 rounded-2xl bg-ios-bg border border-ios-sep flex flex-wrap items-center justify-between gap-3">
      <div class="min-w-0 space-y-0.5">
        <div class="flex items-center gap-2">
          <span class="text-xs font-black text-ios-ink">${a.name}</span>
          <span class="text-[10px] font-extrabold px-2 py-0.5 rounded-full ${a.isActive ? 'bg-emerald-50 text-ios-greenDark' : 'bg-red-50 text-ios-red'}">
            ${a.isActive ? 'Attivo' : 'Disattivato'}
          </span>
        </div>
        <div class="text-[11px] text-ios-muted">${a.email}</div>
      </div>
      <div class="flex items-center gap-1.5 shrink-0">
        <button type="button" onclick="openBackendAgentModal('${a.id}')" class="p-2 rounded-xl bg-white border border-ios-hairline text-ios-blue" title="Modifica Agente">
          <i data-lucide="pencil" class="w-3.5 h-3.5"></i>
        </button>
      </div>
    </div>
  `).join('');
  if (window.lucide?.createIcons) window.lucide.createIcons();
}

function openBackendAgentModal(agentId) {
  const ag = getCurrentAgency();
  const agent = agentId ? ag.agents.find(a => a.id === agentId) : null;
  document.getElementById('modal-be-agent-title').textContent = agent ? 'Modifica Agente' : 'Nuovo Agente';
  document.getElementById('be-agent-id').value = agent ? agent.id : '';
  document.getElementById('be-agent-name').value = agent ? agent.name : '';
  document.getElementById('be-agent-password').value = 'agente123';
  document.getElementById('be-agent-phone').value = agent ? agent.phone : '';
  document.getElementById('be-agent-wa').value = agent ? agent.whatsapp : '';
  document.getElementById('be-agent-email').value = agent ? agent.email : '';
  document.getElementById('be-agent-brands').value = agent && agent.brands ? agent.brands.join(', ') : '';
  document.getElementById('be-agent-categories').value = agent && agent.categories ? agent.categories.join(', ') : '';
  document.getElementById('be-agent-zones').value = agent && agent.zones ? agent.zones.join(', ') : '';
  document.getElementById('modal-be-agent').classList.remove('hidden');
}
window.openBackendAgentModal = openBackendAgentModal;

async function saveBackendAgent(e) {
  e.preventDefault();
  const id = document.getElementById('be-agent-id').value;
  const fullName = document.getElementById('be-agent-name').value.trim();

  if (!id) {
    showToast('Per creare nuovi utenti Auth (Agenti/Magazzino) collegare la Edge Function dedicata su Supabase.');
    closeModal('modal-be-agent');
    return;
  }

  try {
    await updateTeamMemberProfile(id, { full_name: fullName });
    await syncWorkspaceIntoAppState();
    closeModal('modal-be-agent');
    renderBackendAgentsTab();
    showToast('Profilo agente aggiornato su Supabase');
  } catch (err) {
    showToast(err.message || 'Errore aggiornamento agente');
  }
}
window.saveBackendAgent = saveBackendAgent;

function openBackendCsvModal(mode) {
  activeCsvMode = mode;
  const ag = getCurrentAgency();
  document.getElementById('modal-csv-filename').textContent = 'Nessun file selezionato • Puoi anche incollare o modificare il testo qui sotto';
  const fileInput = document.getElementById('modal-csv-file-input');
  if (fileInput) fileInput.value = '';

  if (mode === 'products') {
    document.getElementById('modal-csv-title').textContent = 'CSV 1 Prodotti (Importa / Esporta)';
    document.getElementById('modal-csv-hint').textContent = 'Colonne: ISBN;Marchio;Titolo;Settore(Primaria/SS1/SS2/Università);Tipologia(Scolastica/Parascolastica/Vacanze/INVALSI);Classi;Autori';
    const cat = getActiveCatalog(ag);
    const lines = ['ISBN;Marchio;Titolo;Settore;Tipologia;Classi;Autori'];
    (cat ? cat.products : []).forEach(p => {
      lines.push(`${p.isbn};${p.brand};${p.title};${p.sectorCategory};${p.productType};${p.classes};${p.authors}`);
    });
    document.getElementById('modal-csv-textarea').value = lines.join('\n');
  } else {
    document.getElementById('modal-csv-title').textContent = 'CSV 2 Zone & Agenti (Esporta)';
    document.getElementById('modal-csv-hint').textContent = 'Colonne: Nome;Email;Telefono;Marchi;Settori;Zone';
    const lines = ['Nome;Email;Telefono;Marchi;Settori;Zone'];
    (ag.agents || []).forEach(a => {
      lines.push(`${a.name};${a.email};${a.phone};${(a.brands || []).join(',')};${(a.categories || []).join(',')};${(a.zones || []).join(',')}`);
    });
    document.getElementById('modal-csv-textarea').value = lines.join('\n');
  }
  document.getElementById('modal-be-csv').classList.remove('hidden');
  if (window.lucide?.createIcons) window.lucide.createIcons();
}
window.openBackendCsvModal = openBackendCsvModal;

function handleCsvDropzoneDragOver(e) {
  e.preventDefault();
  document.getElementById('csv-file-dropzone').classList.add('drag-over-active');
}
window.handleCsvDropzoneDragOver = handleCsvDropzoneDragOver;

function handleCsvDropzoneDragLeave(e) {
  e.preventDefault();
  document.getElementById('csv-file-dropzone').classList.remove('drag-over-active');
}
window.handleCsvDropzoneDragLeave = handleCsvDropzoneDragLeave;

function handleCsvDropzoneDrop(e) {
  e.preventDefault();
  document.getElementById('csv-file-dropzone').classList.remove('drag-over-active');
  const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
  if (file) readCsvFileIntoTextarea(file);
}
window.handleCsvDropzoneDrop = handleCsvDropzoneDrop;

function handleCsvFileUpload(e) {
  const file = e.target && e.target.files && e.target.files[0];
  if (file) readCsvFileIntoTextarea(file);
}
window.handleCsvFileUpload = handleCsvFileUpload;

function readCsvFileIntoTextarea(file) {
  const reader = new FileReader();
  reader.onload = ev => {
    document.getElementById('modal-csv-textarea').value = ev.target.result || '';
    document.getElementById('modal-csv-filename').textContent = `File caricato: ${file.name}`;
    showToast(`File "${file.name}" caricato. Premi "Importa Dati" per confermare.`);
  };
  reader.readAsText(file, 'UTF-8');
}

async function importCurrentCsvModal() {
  const ag = getCurrentAgency();
  const raw = document.getElementById('modal-csv-textarea').value.trim();
  if (!raw) return;
  const lines = raw.split(/\r?\n/).filter(Boolean);
  const dataLines = lines.slice(1);

  if (activeCsvMode === 'products') {
    let cat = getActiveCatalog(ag);
    if (!cat) {
      const created = await saveCatalogRecord({
        title: 'Catalogo Importato CSV',
        sector_category: ag.sectorCategories[0] || 'Primaria',
        is_published: true
      });
      await syncWorkspaceIntoAppState();
      cat = getActiveCatalog(getCurrentAgency(), created.id);
    }

    let imported = 0;
    for (const line of dataLines) {
      const [isbn, brand, title, sector, type, classes, authors] = line.split(';').map(s => (s || '').trim());
      if (!title) continue;
      const sectorCategory = sector || ag.sectorCategories[0] || 'Primaria';
      const productType = type || ag.productTypes[0]?.name || 'Scolastica';
      const existing = cat.products.find(p => isbn && p.isbn === isbn);

      await saveProductRecord({
        catalog_id: cat.id,
        title,
        product_type: productType,
        images: existing ? existing.covers : [`https://placehold.co/320x440/007AFF/FFFFFF?text=${encodeURIComponent(title.slice(0, 16))}`],
        isbn: isbn || '',
        brand: brand || 'Editore',
        sectorCategory,
        classes: classes || '',
        authors: authors || '',
        description: existing ? existing.description : '',
        order_enabled: isProductTypeOrderable(ag, productType)
      }, existing ? existing.id : null);
      imported++;
    }

    await syncWorkspaceIntoAppState();
    closeModal('modal-be-csv');
    renderBackendCatalogTab();
    showToast(`${imported} prodotti importati su Supabase`);
  }
}
window.importCurrentCsvModal = importCurrentCsvModal;

function exportCurrentCsvModal() {
  const content = document.getElementById('modal-csv-textarea').value;
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = activeCsvMode === 'products' ? 'catalogo_prodotti.csv' : 'zone_agenti.csv';
  a.click();
  URL.revokeObjectURL(url);
}
window.exportCurrentCsvModal = exportCurrentCsvModal;

/* =====================================================================
   ANALISI & ORDINI BACK-END (COLLEGATI A public.orders)
===================================================================== */
function normalizeOrderIsoDate(o) {
  if (o.isoDate) return o.isoDate;
  const m = String(o.createdAt || '').match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : '';
}

function clearOrdersDateFilter() {
  const input = document.getElementById('be-orders-date-filter');
  if (input) input.value = '';
  renderBackendAnalytics();
}
window.clearOrdersDateFilter = clearOrdersDateFilter;

function getOrderStatusBadgeClass(status) {
  if (status === 'Completato') return 'bg-emerald-100 text-ios-greenDark border-emerald-200';
  if (status === 'In preparazione') return 'bg-amber-100 text-amber-900 border-amber-200';
  if (status === 'Annullato') return 'bg-red-100 text-ios-red border-red-200';
  return 'bg-blue-50 text-ios-blue border-blue-200';
}

function getFilteredAgencyOrders(ag) {
  const filterSel = document.getElementById('be-orders-agent-filter');
  const selectedAgent = filterSel ? (filterSel.value || 'ALL') : 'ALL';
  const dateInput = document.getElementById('be-orders-date-filter');
  const selectedDate = dateInput ? (dateInput.value || '') : '';
  return (ag.orders || []).filter(o => {
    if (selectedAgent !== 'ALL' && o.agentName !== selectedAgent) return false;
    if (selectedDate && normalizeOrderIsoDate(o) !== selectedDate) return false;
    return true;
  });
}

function renderBackendAnalytics() {
  if (isPublicShareMode || !appState.session || appState.session.role === 'agent') return;
  const ag = getCurrentAgency();
  const filterSel = document.getElementById('be-orders-agent-filter');
  const selectedAgent = filterSel.value || 'ALL';
  filterSel.innerHTML = `<option value="ALL">Tutti gli agenti</option>` +
    ag.agents.map(a => `<option value="${a.name}" ${a.name === selectedAgent ? 'selected' : ''}>${a.name}</option>`).join('');

  const dateInput = document.getElementById('be-orders-date-filter');
  const clearDateBtn = document.getElementById('be-orders-date-clear');
  if (clearDateBtn) clearDateBtn.classList.toggle('hidden', !(dateInput && dateInput.value));

  const orders = getFilteredAgencyOrders(ag);
  const totalCopies = orders.reduce((acc, o) => acc + Number(o.qty || 0), 0);

  document.getElementById('be-kpi-grid').innerHTML = `
    <div class="bg-white rounded-2xl border border-ios-sep p-3">
      <div class="text-[10px] font-bold text-ios-muted uppercase">Richieste Ordine</div>
      <div class="text-xl font-black text-ios-ink tabular-nums mt-0.5">${orders.length}</div>
    </div>
    <div class="bg-white rounded-2xl border border-ios-sep p-3">
      <div class="text-[10px] font-bold text-ios-muted uppercase">Copie Totali</div>
      <div class="text-xl font-black text-ios-blue tabular-nums mt-0.5">${totalCopies}</div>
    </div>
    <div class="bg-white rounded-2xl border border-ios-sep p-3">
      <div class="text-[10px] font-bold text-ios-muted uppercase">Cataloghi</div>
      <div class="text-xl font-black text-ios-orange tabular-nums mt-0.5">${ag.catalogs.length}</div>
    </div>
    <div class="bg-white rounded-2xl border border-ios-sep p-3">
      <div class="text-[10px] font-bold text-ios-muted uppercase">Agenti Attivi</div>
      <div class="text-xl font-black text-ios-greenDark tabular-nums mt-0.5">${ag.agents.length}</div>
    </div>
  `;

  const ordersList = document.getElementById('be-orders-list');
  if (!orders.length) {
    ordersList.innerHTML = '<div class="text-center py-6 text-xs text-ios-muted">Nessun ordine trovato per i filtri selezionati.</div>';
  } else {
    ordersList.innerHTML = orders.map(o => {
      const currentStatus = ORDER_STATUSES.includes(o.status) ? o.status : 'Nuovo';
      const badgeCls = getOrderStatusBadgeClass(currentStatus);
      return `
      <div class="p-3 rounded-2xl bg-ios-bg border border-ios-sep flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-3 min-w-0 flex-1">
          <img src="${o.photo || o.cover}" alt="Copertina" class="w-12 h-16 object-cover rounded-xl border border-ios-hairline shrink-0" />
          <div class="min-w-0 space-y-0.5">
            <div class="flex flex-wrap items-center gap-1.5 text-[10px] font-bold text-ios-muted">
              <span>${o.createdAt}</span>
              <span>• Agente: <strong class="text-ios-ink">${o.agentName}</strong></span>
              <span class="px-2 py-0.5 rounded-full border text-[10px] font-extrabold ${badgeCls}">${currentStatus}</span>
            </div>
            <div class="text-xs font-black text-ios-ink truncate">${o.title}</div>
            <div class="text-[11px] text-ios-ink">${o.teacher} • ${o.school} ${o.comune ? `• <strong>${o.comune}</strong>` : ''}</div>
          </div>
        </div>
        <div class="flex flex-wrap items-center gap-2 shrink-0">
          <label class="flex items-center gap-1 bg-white border border-ios-hairline rounded-xl px-2 py-1 text-[11px] font-bold text-ios-ink">
            <span class="text-ios-muted">Copie:</span>
            <input type="number" min="1" value="${o.qty}" onchange="updateOrderQuantity('${o.id}', this.value)" class="w-12 text-center font-extrabold text-ios-ink bg-transparent focus:outline-none" />
          </label>
          <select onchange="handleBackendOrderStatusChange('${o.id}', this.value)" class="text-[11px] font-extrabold rounded-xl px-2.5 py-1.5 border ${badgeCls} focus:outline-none">
            ${ORDER_STATUSES.map(st => `<option value="${st}" ${st === currentStatus ? 'selected' : ''}>${st}</option>`).join('')}
          </select>
          <button type="button" onclick="printSingleOrder('${o.id}')" class="bg-white border border-ios-hairline text-ios-ink font-bold text-[11px] px-2.5 py-1.5 rounded-xl flex items-center gap-1">
            <i data-lucide="printer" class="w-3.5 h-3.5"></i>
            <span>Stampa</span>
          </button>
        </div>
      </div>`;
    }).join('');
  }

  const ratingsList = document.getElementById('be-ratings-list');
  ratingsList.innerHTML = '<div class="text-xs text-ios-muted">Sincronizzato con Supabase.</div>';
  if (window.lucide?.createIcons) window.lucide.createIcons();
}
window.renderBackendAnalytics = renderBackendAnalytics;

async function updateOrderQuantity(orderId, rawQty) {
  const sb = getSb();
  if (!sb) return;
  const qty = Math.max(1, parseInt(rawQty, 10) || 1);
  const { error } = await sb.from('orders').update({ quantity: qty }).eq('id', orderId);
  if (error) {
    showToast(mapSupabaseErrorToItalian(error));
    return;
  }
  await syncWorkspaceIntoAppState();
  renderBackendAnalytics();
  showToast(`Quantità aggiornata a ${qty} copie`);
}
window.updateOrderQuantity = updateOrderQuantity;

async function handleBackendOrderStatusChange(orderId, newStatus) {
  const dbStatus = UI_TO_DB_STATUS[newStatus] || 'new';
  try {
    await updateOrderStatus(orderId, dbStatus);
    await syncWorkspaceIntoAppState();
    renderBackendAnalytics();
    showToast(`Stato ordine aggiornato a "${newStatus}" su Supabase`);
  } catch (err) {
    showToast(err.message || 'Errore aggiornamento stato ordine');
  }
}
window.handleBackendOrderStatusChange = handleBackendOrderStatusChange;

function printSingleOrder(orderId) {
  const ag = getCurrentAgency();
  const o = ag.orders.find(x => x.id === orderId);
  if (!o) return;
  const w = window.open('', '_blank', 'width=720,height=840');
  if (!w) return;
  w.document.write(`
    <html><head><title>Ordine ${o.isbn}</title></head>
    <body style="font-family:sans-serif;padding:24px;color:#1C1C1E;">
      <h2>${ag.name} – Scheda Richiesta Copie</h2>
      <p><strong>Stato Ordine:</strong> ${o.status || 'Nuovo'}</p>
      <p><strong>Data e Ora:</strong> ${o.createdAt}</p>
      <p><strong>Titolo:</strong> ${o.title} (ISBN: ${o.isbn})</p>
      <p><strong>Quantità:</strong> ${o.qty} copie</p>
      <p><strong>Insegnante:</strong> ${o.teacher}</p>
      <p><strong>Scuola / Plesso:</strong> ${o.school}</p>
      <p><strong>Comune:</strong> ${o.comune}</p>
      <p><strong>Agente di riferimento:</strong> ${o.agentName}</p>
      <img src="${o.photo || o.cover}" style="max-height:240px;border-radius:12px;margin-top:12px;" />
      <script>window.onload=function(){window.print();}<\/script>
    </body></html>`);
  w.document.close();
}
window.printSingleOrder = printSingleOrder;

function printAllOrdersReport() {
  window.print();
}
window.printAllOrdersReport = printAllOrdersReport;

function exportOrdersCsv() {
  const ag = getCurrentAgency();
  const filtered = getFilteredAgencyOrders(ag);
  const rows = ['Data_Ora;Stato;ISBN;Titolo;Copie;Insegnante;Scuola;Comune;Agente'];
  filtered.forEach(o => {
    rows.push(`${o.createdAt};${o.status || 'Nuovo'};${o.isbn};${o.title};${o.qty};${o.teacher};${o.school};${o.comune};${o.agentName}`);
  });
  const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'ordini_agenzia.csv';
  a.click();
  URL.revokeObjectURL(url);
}
window.exportOrdersCsv = exportOrdersCsv;

/* =====================================================================
   CLOUD & PROFILO AGENZIA SU SUPABASE
===================================================================== */
function renderBackendSettings() {
  const ag = getCurrentAgency();
  document.getElementById('set-agency-name').value = ag.name || '';
  document.getElementById('set-agency-piva').value = ag.piva || '';
  document.getElementById('set-admin-name').value = ag.adminName || '';
  document.getElementById('set-admin-email').value = ag.adminEmail || '';
  document.getElementById('set-orders-email').value = ag.ordersEmail || ag.adminEmail || '';

  const wh = ag.warehouseAccount;
  document.getElementById('wh-fullname').value = wh ? wh.name : '';
  document.getElementById('wh-email').value = wh ? wh.email : '';
  document.getElementById('wh-password').value = '';
  document.getElementById('wh-password-confirm').value = '';
  document.getElementById('wh-delete-btn').classList.toggle('hidden', !wh);

  const agentsPwdContainer = document.getElementById('set-agents-passwords-list');
  if (!ag.agents.length) {
    agentsPwdContainer.innerHTML = '<div class="text-xs text-ios-muted">Nessun agente registrato.</div>';
  } else {
    agentsPwdContainer.innerHTML = ag.agents.map(a => `
      <div class="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-2xl bg-ios-bg border border-ios-sep">
        <div class="min-w-0">
          <div class="text-xs font-black text-ios-ink truncate">${a.name}</div>
          <div class="text-[11px] text-ios-muted truncate">${a.email}</div>
        </div>
        <span class="text-[11px] font-bold ${a.isActive ? 'text-ios-greenDark' : 'text-ios-red'}">${a.isActive ? 'Attivo' : 'Bloccato'}</span>
      </div>
    `).join('');
  }
}

async function saveAgencySettings(e) {
  e.preventDefault();
  try {
    await updateAgencySettings({
      name: document.getElementById('set-agency-name').value.trim(),
      vat_number: document.getElementById('set-agency-piva').value.trim().toUpperCase(),
      contact_email: document.getElementById('set-orders-email').value.trim()
    });
    await syncWorkspaceIntoAppState();
    openBackendScreen();
    showToast('Dati agenzia e P.IVA aggiornati su Supabase');
  } catch (err) {
    showToast(err.message || 'Errore aggiornamento dati agenzia');
  }
}
window.saveAgencySettings = saveAgencySettings;

function saveWarehouseAccount(e) {
  e.preventDefault();
  showToast('Per creare/modificare le credenziali Auth del Magazzino collegare la Edge Function dedicata su Supabase.');
}
window.saveWarehouseAccount = saveWarehouseAccount;

function deleteWarehouseAccount() {
  showToast('Operazione gestita dalla Edge Function account team.');
}
window.deleteWarehouseAccount = deleteWarehouseAccount;

/* =====================================================================
3. VISTA CATALOGO FRONT-OFFICE & PUBBLICA + TRACCIAMENTO CONDIVISIONI
===================================================================== */
function openCatalogFromBackend() {
  if (isPublicShareMode || !appState.session) {
    isAdminCatalogPreview = false;
    openCatalogScreen();
    return;
  }
  isAdminCatalogPreview = true;
  openCatalogScreen();
}
window.openCatalogFromBackend = openCatalogFromBackend;

function returnToBackendFromPreview() {
  if (isPublicShareMode || !appState.session) {
    isAdminCatalogPreview = false;
    document.getElementById('view-backend')?.classList.add('hidden');
    if (isPublicShareMode && appState.agencies.length) {
      openCatalogScreen();
    } else {
      logoutToAuth();
    }
    return;
  }
  isAdminCatalogPreview = false;
  openBackendScreen();
}
window.returnToBackendFromPreview = returnToBackendFromPreview;

function openCatalogScreen() {
  const ag = getCurrentAgency();
  document.getElementById('view-auth').classList.add('hidden');
  document.getElementById('view-backend').classList.add('hidden');
  document.getElementById('view-catalog').classList.remove('hidden');

  const previewBar = document.getElementById('cat-admin-preview-bar');
  if (previewBar) {
    const showAdminBar = Boolean(isAdminCatalogPreview && !isPublicShareMode && appState.session);
    previewBar.classList.toggle('hidden', !showAdminBar);
  }
  document.getElementById('cat-preview-agency-name').textContent = ag.name;

  const switcher = document.getElementById('cat-catalog-switcher');
  switcher.innerHTML = (ag.catalogs || []).map(c => `<option value="${c.id}" ${c.id === ag.activeCatalogId ? 'selected' : ''}>${c.name}</option>`).join('');

  const activeAgent = getActiveCatalogAgent();
  document.getElementById('cat-header-title').textContent = ag.name;
  document.getElementById('cat-header-subtitle').textContent = isPublicShareMode
    ? 'Catalogo pubblico • Consultazione senza registrazione'
    : (activeAgent ? `Catalogo • Agente: ${activeAgent.name}` : 'Catalogo completo • Tutti i marchi');

  populateCatalogFilters();
  renderCatalogProducts();
  updateAgentBanner();
  if (window.lucide?.createIcons) window.lucide.createIcons();
}
window.openCatalogScreen = openCatalogScreen;

function switchCatalogViewActiveCatalog(catId) {
  const ag = getCurrentAgency();
  ag.activeCatalogId = catId;
  populateCatalogFilters();
  renderCatalogProducts();
}
window.switchCatalogViewActiveCatalog = switchCatalogViewActiveCatalog;

function getActiveCatalogAgent() {
  const ag = getCurrentAgency();
  if (appState.session && appState.session.role === 'agent') {
    return ag.agents.find(a => a.id === appState.session.agentId) || null;
  }
  return null;
}

function populateCatalogFilters() {
  const ag = getCurrentAgency();
  const cat = getActiveCatalog(ag);
  const products = cat ? cat.products : [];

  const sectors = ['Tutti', ...new Set(products.map(p => p.sectorCategory).filter(Boolean))];
  const types = ['Tutte', ...new Set(products.map(p => p.productType).filter(Boolean))];
  const brands = ['Tutti', ...new Set(products.map(p => p.brand).filter(Boolean))];

  document.getElementById('cat-sector-pills').innerHTML = sectors.map(s => `
    <button type="button" onclick="selectCatalogSector('${s}')" class="px-3 py-1 rounded-full text-xs font-bold shrink-0 transition ${catalogSelectedSector === s ? 'bg-ios-blue text-white' : 'bg-white border border-ios-hairline text-ios-ink'}">${s}</button>
  `).join('');

  document.getElementById('cat-type-pills').innerHTML = types.map(t => `
    <button type="button" onclick="selectCatalogType('${t}')" class="px-3 py-1 rounded-full text-[11px] font-bold shrink-0 transition ${catalogSelectedType === t ? 'bg-ios-orange text-white' : 'bg-amber-50 border border-amber-200 text-amber-900'}">${t}</button>
  `).join('');

  document.getElementById('cat-brand-pills').innerHTML = brands.map(b => `
    <button type="button" onclick="selectCatalogBrand('${b}')" class="px-3 py-1 rounded-full text-[11px] font-bold shrink-0 transition ${catalogSelectedBrand === b ? 'bg-ios-ink text-white' : 'bg-ios-bg text-ios-muted'}">${b}</button>
  `).join('');
}

function selectCatalogSector(sec) {
  catalogSelectedSector = sec;
  populateCatalogFilters();
  renderCatalogProducts();
}
window.selectCatalogSector = selectCatalogSector;

function selectCatalogType(type) {
  catalogSelectedType = type;
  populateCatalogFilters();
  renderCatalogProducts();
}
window.selectCatalogType = selectCatalogType;

function selectCatalogBrand(brand) {
  catalogSelectedBrand = brand;
  populateCatalogFilters();
  renderCatalogProducts();
}
window.selectCatalogBrand = selectCatalogBrand;

function updateAgentBanner() {
  const ag = getCurrentAgency();
  const agent = getActiveCatalogAgent() || ag.agents[0];
  document.getElementById('cat-agent-banner-name').textContent = agent ? agent.name : ag.name;
  document.getElementById('cat-agent-banner-meta').textContent = `Contatto diretto: ${ag.ordersEmail || ag.adminEmail || ''}`;
}

function renderCatalogProducts() {
  const ag = getCurrentAgency();
  const cat = getActiveCatalog(ag);
  const q = (document.getElementById('cat-search-input')?.value || '').trim().toLowerCase();
  const grid = document.getElementById('cat-products-grid');

  const products = (cat ? cat.products : []).filter(p => {
    if (catalogSelectedSector !== 'Tutti' && p.sectorCategory !== catalogSelectedSector) return false;
    if (catalogSelectedType !== 'Tutte' && p.productType !== catalogSelectedType) return false;
    if (catalogSelectedBrand !== 'Tutti' && p.brand !== catalogSelectedBrand) return false;
    if (q && !(`${p.title} ${p.isbn} ${p.authors} ${p.brand} ${p.classes} ${p.sectorCategory} ${p.productType}`.toLowerCase().includes(q))) return false;
    return true;
  });

  document.getElementById('cat-results-count').textContent = `${products.length} titoli disponibili`;

  if (!products.length) {
    grid.innerHTML = '<div class="col-span-full bg-white rounded-3xl border border-ios-sep p-6 text-center text-xs text-ios-muted">Nessun testo corrisponde ai filtri selezionati.</div>';
    return;
  }

  grid.innerHTML = products.map(p => {
    const canOrder = isPublicShareMode ? Boolean(p.allowPublicCopies) : isProductTypeOrderable(ag, p.productType);
    const safeTitle = String(p.title || '').replace(/'/g, "\\'");
    return `
      <article onclick="openProductDetail('${p.id}')" class="cursor-pointer bg-white rounded-3xl border border-ios-sep p-3.5 flex gap-3 hover:border-ios-blue transition shadow-2xs">
        <div class="relative shrink-0">
          <img src="${(p.covers && p.covers[0]) || 'https://placehold.co/240x320/E5E5EA/636366?text=Libro'}" alt="${p.title}" class="w-20 h-28 object-cover rounded-2xl book-shadow" />
          <button
            type="button"
            onclick="event.stopPropagation();shareProductLink('${p.id}', '${safeTitle}')"
            title="Condividi prodotto"
            aria-label="Condividi prodotto"
            class="absolute -bottom-1.5 -right-1.5 w-7 h-7 rounded-full bg-white text-ios-blue border border-ios-hairline shadow-sm flex items-center justify-center hover:bg-blue-50 transition"
          >
            <i data-lucide="share-2" class="w-3.5 h-3.5"></i>
          </button>
        </div>
        <div class="min-w-0 flex-1 flex flex-col justify-between">
          <div>
            <div class="flex flex-wrap items-center gap-1">
              <span class="text-[10px] font-extrabold bg-blue-50 text-ios-blue px-2 py-0.5 rounded-full">${p.brand || 'Editore'}</span>
              ${p.sectorCategory ? `<span class="text-[10px] font-bold bg-ios-bg text-ios-ink px-2 py-0.5 rounded-full">${p.sectorCategory}</span>` : ''}
              ${p.productType ? `<span class="text-[10px] font-bold bg-amber-50 text-amber-900 px-2 py-0.5 rounded-full">${p.productType}</span>` : ''}
            </div>
            <h3 class="text-sm font-black text-ios-ink leading-snug line-clamp-2 mt-1">${p.title}</h3>
            <p class="text-[11px] text-ios-muted truncate mt-0.5">${p.authors || ''}</p>
          </div>
          <div class="flex items-center justify-between pt-1.5 border-t border-ios-sep">
            <span class="text-[10px] font-mono text-ios-muted">${p.isbn || ''}</span>
            ${canOrder
              ? `<button type="button" onclick="event.stopPropagation();openDirectOrderForProduct('${p.id}')" class="text-[10px] font-extrabold text-white bg-ios-orange hover:opacity-95 px-2.5 py-1 rounded-full">Comunica copie</button>`
              : ''}
          </div>
        </div>
      </article>
    `;
  }).join('');
  if (window.lucide?.createIcons) window.lucide.createIcons();
}
window.renderCatalogProducts = renderCatalogProducts;

function shareFilteredCatalogView() {
  const ag = getCurrentAgency();
  if (ag && ag.id) {
    shareCatalogLink(ag.id, ag.name);
    return;
  }
  const cat = getActiveCatalog(ag);
  const agent = getActiveCatalogAgent();
  const shareUrl = cat
    ? `${window.location.origin}${window.location.pathname}?catalog=${encodeURIComponent(cat.id)}`
    : window.location.href;

  if (typeof shareAndTrackCatalog === 'function') {
    shareAndTrackCatalog({
      agencyId: ag.id,
      catalogId: cat ? cat.id : null,
      agentId: agent ? agent.id : null,
      title: cat ? `${ag.name} – ${cat.name}` : ag.name,
      url: shareUrl
    });
  } else {
    copyOrShareLink(shareUrl, ag.name);
  }
}
window.shareFilteredCatalogView = shareFilteredCatalogView;

/* =====================================================================
4. SCHEDA PRODOTTO + CAROSELLO + INVIO COPIE PUBBLICHE / ORDINI
===================================================================== */
function openProductDetail(prodId) {
  const ag = getCurrentAgency();
  const cat = getActiveCatalog(ag);
  const prod = cat ? cat.products.find(p => p.id === prodId) : null;
  if (!prod) return;

  activeDetailProductId = prod.id;
  activeDetailSlideIdx = 0;

  document.getElementById('detail-brand-badge').textContent = prod.brand || 'Editore';
  document.getElementById('detail-sector-badge').textContent = prod.sectorCategory || ag.name || 'Catalogo';
  document.getElementById('detail-type-badge').textContent = prod.productType || (prod.allowPublicCopies ? 'Copie abilitate' : 'Scheda info');
  document.getElementById('detail-classes-badge').textContent = prod.classes || (prod.price != null ? `€ ${prod.price}` : 'Dettaglio');
  document.getElementById('detail-title').textContent = prod.title;
  document.getElementById('detail-authors').textContent = prod.authors || '';
  document.getElementById('detail-isbn').textContent = prod.isbn || '—';
  document.getElementById('detail-description').textContent = prod.description || '';

  const canOrder = isPublicShareMode ? Boolean(prod.allowPublicCopies) : isProductTypeOrderable(ag, prod.productType);
  document.getElementById('detail-order-cta-box').classList.toggle('hidden', !canOrder);

  const agent = getActiveCatalogAgent() || ag.agents[0];
  document.getElementById('detail-agent-name').textContent = agent ? agent.name : ag.name;

  buildDetailCarousel(prod);
  renderDetailStars();
  document.getElementById('product-detail-overlay').classList.remove('hidden');
  if (window.lucide?.createIcons) window.lucide.createIcons();
}
window.openProductDetail = openProductDetail;

function openDirectOrderForProduct(prodId) {
  activeDetailProductId = prodId;
  openOrderRequestModal();
}
window.openDirectOrderForProduct = openDirectOrderForProduct;

function closeProductDetail() {
  document.getElementById('product-detail-overlay')?.classList.add('hidden');
  if (isPublicShareMode || !appState.session) {
    document.getElementById('view-backend')?.classList.add('hidden');
    document.getElementById('view-auth')?.classList.add('hidden');
    document.getElementById('view-catalog')?.classList.remove('hidden');
  }
}
window.closeProductDetail = closeProductDetail;

function buildDetailCarousel(prod) {
  const covers = (prod.covers && prod.covers.length)
    ? prod.covers
    : ['https://placehold.co/320x440/007AFF/FFFFFF?text=Copertina'];
  const img = document.getElementById('detail-cover-img');
  img.src = covers[activeDetailSlideIdx] || covers[0];

  const hasMulti = covers.length > 1;
  document.getElementById('detail-carousel-prev').classList.toggle('hidden', !hasMulti);
  document.getElementById('detail-carousel-next').classList.toggle('hidden', !hasMulti);

  document.getElementById('detail-carousel-dots').innerHTML = hasMulti
    ? covers.map((_, idx) => `<button type="button" onclick="goDetailSlide(${idx})" class="w-2 h-2 rounded-full ${idx === activeDetailSlideIdx ? 'bg-ios-blue' : 'bg-ios-hairline'}"></button>`).join('')
    : '';
}

function stepDetailCarousel(delta) {
  const ag = getCurrentAgency();
  const cat = getActiveCatalog(ag);
  const prod = cat ? cat.products.find(p => p.id === activeDetailProductId) : null;
  if (!prod || !prod.covers || prod.covers.length <= 1) return;
  activeDetailSlideIdx = (activeDetailSlideIdx + delta + prod.covers.length) % prod.covers.length;
  buildDetailCarousel(prod);
}
window.stepDetailCarousel = stepDetailCarousel;

function goDetailSlide(idx) {
  const ag = getCurrentAgency();
  const cat = getActiveCatalog(ag);
  const prod = cat ? cat.products.find(p => p.id === activeDetailProductId) : null;
  if (!prod) return;
  activeDetailSlideIdx = idx;
  buildDetailCarousel(prod);
}
window.goDetailSlide = goDetailSlide;

function copyDetailIsbn() {
  const isbn = document.getElementById('detail-isbn').textContent;
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(isbn).catch(() => {});
  }
  showToast('ISBN copiato: ' + isbn);
}
window.copyDetailIsbn = copyDetailIsbn;

function shareSingleProduct() {
  const ag = getCurrentAgency();
  const cat = getActiveCatalog(ag);
  const prod = cat ? cat.products.find(p => p.id === activeDetailProductId) : null;
  const prodId = prod ? prod.id : activeDetailProductId;
  const title = document.getElementById('detail-title').textContent;

  if (prodId) {
    shareProductLink(prodId, title);
    return;
  }

  const agent = getActiveCatalogAgent();
  if (typeof shareAndTrackProduct === 'function') {
    shareAndTrackProduct({
      agencyId: ag.id,
      catalogId: cat ? cat.id : null,
      productId: prodId,
      agentId: agent ? agent.id : null,
      title,
      url: window.location.href
    });
  }
}
window.shareSingleProduct = shareSingleProduct;

function renderDetailStars() {
  const row = document.getElementById('detail-stars-row');
  row.innerHTML = [1, 2, 3, 4, 5].map(n => `
    <button type="button" onclick="rateActiveProduct(${n})" class="text-xl text-ios-orange hover:scale-110 transition">★</button>
  `).join('');
}

function rateActiveProduct(stars) {
  document.getElementById('detail-rating-summary').textContent = `Hai votato ${stars}/5 stelle`;
  showToast(`Valutazione ${stars} ★ registrata`);
}
window.rateActiveProduct = rateActiveProduct;

function openOrderRequestModal() {
  const ag = getCurrentAgency();
  const cat = getActiveCatalog(ag);
  const prod = cat ? cat.products.find(p => p.id === activeDetailProductId) : null;
  if (!prod) return;

  const canOrder = isPublicShareMode ? Boolean(prod.allowPublicCopies) : isProductTypeOrderable(ag, prod.productType);
  if (!canOrder) return;

  pendingOrderPhotoDataUrl = '';
  document.getElementById('order-modal-cover').src = (prod.covers && prod.covers[0]) || '';
  document.getElementById('order-modal-title').textContent = prod.title;
  document.getElementById('order-modal-isbn').textContent = 'ISBN: ' + (prod.isbn || '—');
  document.getElementById('order-qty').value = 1;
  document.getElementById('order-school').value = '';
  const notesEl = document.getElementById('order-notes');
  if (notesEl) notesEl.value = '';
  document.getElementById('modal-order-request').classList.remove('hidden');
  if (window.lucide?.createIcons) window.lucide.createIcons();
}
window.openOrderRequestModal = openOrderRequestModal;

function handleOrderPhotoSelect(e) {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = ev => {
    pendingOrderPhotoDataUrl = ev.target.result;
    document.getElementById('order-modal-cover').src = pendingOrderPhotoDataUrl;
    showToast('Foto copertina acquisita');
  };
  reader.readAsDataURL(file);
}
window.handleOrderPhotoSelect = handleOrderPhotoSelect;

async function submitOrderRequest(e) {
  e.preventDefault();
  const ag = getCurrentAgency();
  const cat = getActiveCatalog(ag);
  const prod = cat ? cat.products.find(p => p.id === activeDetailProductId) : null;
  if (!prod) return;

  const qty = Number(document.getElementById('order-qty').value || 1);
  const teacher = document.getElementById('order-teacher').value.trim();
  const school = document.getElementById('order-school').value.trim();
  const comune = document.getElementById('order-comune').value.trim();
  const extraNotes = (document.getElementById('order-notes')?.value || '').trim();
  const contactText = `${school}${comune ? ` (${comune})` : ''}`;

  try {
    if (isPublicShareMode || !appState.session) {
      const noteParts = [`Scuola: ${school}`];
      if (comune) noteParts.push(`Comune: ${comune}`);
      if (extraNotes) noteParts.push(`Note: ${extraNotes}`);

      await submitPublicCopyRequestRpc({
        productId: prod.id,
        quantity: qty,
        customerName: teacher,
        customerContact: contactText,
        notes: noteParts.join(' • ')
      });
      closeModal('modal-order-request');
      showToast('Copie comunicate correttamente all’agenzia!');
      return;
    }

    await submitProductCopyOrder({
      agencyId: ag.id,
      productId: prod.id,
      quantity: qty,
      customerName: teacher,
      customerContact: contactText,
      notes: JSON.stringify({ school, comune, extraNotes, photo: pendingOrderPhotoDataUrl || '' })
    });

    if (appState.session) {
      await syncWorkspaceIntoAppState();
    }
    closeModal('modal-order-request');
    showToast('Richiesta inviata e salvata su Supabase!');
  } catch (err) {
    showToast(err.message || 'Errore durante l’invio della richiesta');
  }
}
window.submitOrderRequest = submitOrderRequest;

function openAgentContactModal(withBookContext) {
  const ag = getCurrentAgency();
  const agent = getActiveCatalogAgent() || ag.agents[0];
  const name = agent ? agent.name : ag.name;
  const phone = agent ? agent.phone : (ag.phone || '');
  const wa = agent ? agent.whatsapp : '';
  const email = agent ? agent.email : (ag.ordersEmail || ag.adminEmail);

  document.getElementById('contact-agent-name').textContent = name;
  document.getElementById('contact-agent-zones').textContent = 'Referente catalogo';

  const bookTitle = withBookContext ? document.getElementById('detail-title').textContent : '';
  const msg = encodeURIComponent(bookTitle ? `Buongiorno, vorrei informazioni sul testo "${bookTitle}".` : `Buongiorno, vorrei informazioni sul catalogo ${ag.name}.`);

  const actions = [];
  if (phone) {
    actions.push(`<a href="tel:${phone.replace(/[^\d+]/g, '')}" class="w-full py-3 rounded-2xl bg-ios-blue text-white font-extrabold text-xs text-center">Chiama (${phone})</a>`);
  }
  if (wa) {
    const waNum = wa.replace(/[^\d]/g, '');
    actions.push(`<a href="https://wa.me/${waNum}?text=${msg}" target="_blank" class="w-full py-3 rounded-2xl bg-ios-green text-white font-extrabold text-xs text-center">Scrivi su WhatsApp</a>`);
  }
  if (email) {
    actions.push(`<a href="mailto:${email}?subject=Richiesta%20Catalogo&body=${msg}" class="w-full py-3 rounded-2xl bg-ios-bg border border-ios-hairline text-ios-ink font-extrabold text-xs text-center">Invia Email (${email})</a>`);
  }
  document.getElementById('contact-agent-actions').innerHTML = actions.join('');
  document.getElementById('modal-agent-contact').classList.remove('hidden');
}
window.openAgentContactModal = openAgentContactModal;

function closeModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.add('hidden');
}
window.closeModal = closeModal;

/* =====================================================================
   AVVIO INIZIALE: LINK PUBBLICO (?p=... / ?c=... / ?catalog=...) O SESSIONE AUTH
===================================================================== */
window.addEventListener('DOMContentLoaded', async () => {
  loadRememberedCredentials();

  const { productId, agencyId, legacyCatalogId } = getPublicShareParams();

  if (productId) {
    try {
      await loadAndRenderPublicProduct(productId);
      if (window.lucide?.createIcons) window.lucide.createIcons();
      return;
    } catch (err) {
      showToast(err.message || 'Prodotto pubblico non disponibile');
    }
  }

  if (agencyId) {
    try {
      await loadAndRenderPublicCatalog(agencyId);
      if (window.lucide?.createIcons) window.lucide.createIcons();
      return;
    } catch (err) {
      showToast(err.message || 'Catalogo pubblico non disponibile');
    }
  }

  if (legacyCatalogId && typeof loadPublicOrAgentCatalogView === 'function') {
    try {
      const pub = await loadPublicOrAgentCatalogView(legacyCatalogId);
      const mappedPublicAgency = mapWorkspaceToUiAgency({
        agency: pub.agency,
        catalogs: [pub.catalog],
        products: pub.products,
        teamProfiles: [],
        orders: []
      }, pub.catalog.id);

      appState.agencies = [mappedPublicAgency];
      appState.session = null;
      isAdminCatalogPreview = false;
      applyPublicShareChrome();
      openCatalogScreen();
      if (window.lucide?.createIcons) window.lucide.createIcons();
      return;
    } catch (err) {
      showToast(err.message || 'Catalogo pubblico non disponibile');
    }
  }

  const ctx = await restorePortalSession();
  if (ctx && ctx.profile) {
    await applySupabaseSessionContext(ctx);
  }

  if (window.lucide?.createIcons) window.lucide.createIcons();
});
