// ============================================================================
// CATALOGO PUBBLICO / AGENTE, PAGINA TRANSITORIA & RICHIESTE COPIE (RPC + orders)
// Dipendenze: js/supabase-client.js, js/tracking.js, js/auth.js
// ============================================================================

window.publicCatalogState = {
  agency: null,
  catalog: null,
  products: [],
  agent: null
};

var isAdminCatalogPreview = false;
var isPublicShareMode = false;
var publicShareAgentId = null;
var catalogSelectedSector = 'Tutti';
var catalogSelectedType = 'Tutte';
var catalogSelectedBrand = 'Tutti';
var activeDetailProductId = null;
var activeDetailSlideIdx = 0;
var pendingOrderPhotoDataUrl = '';

function getCatalogRouteParamsFromUrl() {
  var params = new URLSearchParams(window.location.search);
  return {
    catalogParam: params.get('catalog') || params.get('c') || null,
    slugParam: params.get('slug') || null,
    agencyParam: params.get('agency') || null,
    agentParam: params.get('agent') || params.get('a') || null,
    productParam: params.get('product') || params.get('p') || null
  };
}

function isUuid(val) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(val || '').trim());
}

function escapeHtmlAttr(val) {
  return String(val == null ? '' : val)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtmlText(val) {
  return String(val == null ? '' : val)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function loadPublicCatalogShareRpc(opts) {
  var params = opts || {};
  if (!window.sbClient) throw new Error('Client Supabase non inizializzato.');

  var resolvedCatalogId = params.catalogId && isUuid(params.catalogId) ? String(params.catalogId).trim() : null;
  var resolvedSlug = params.slug ? String(params.slug).trim() : null;
  if (!resolvedSlug && params.catalogId && !isUuid(params.catalogId)) {
    resolvedSlug = String(params.catalogId).trim();
  }
  var resolvedAgencyId = params.agencyId && isUuid(params.agencyId) ? String(params.agencyId).trim() : null;
  var resolvedAgentId = params.agentId && isUuid(params.agentId) ? String(params.agentId).trim() : null;

  var res = await window.sbClient.rpc('get_public_catalog_share', {
    p_agency_id: resolvedAgencyId,
    p_catalog_id: resolvedCatalogId,
    p_agent_id: resolvedAgentId,
    p_slug: resolvedSlug
  });

  if (res.error) {
    throw new Error(mapSupabaseErrorToItalian(res.error));
  }
  if (!res.data) {
    return null;
  }

  window.publicCatalogState = {
    agency: res.data.agency || null,
    catalog: res.data.catalog || null,
    products: Array.isArray(res.data.products) ? res.data.products : [],
    agent: res.data.agent || null
  };

  return window.publicCatalogState;
}

async function loadPublicProductByRpc(productId) {
  if (!window.sbClient) throw new Error('Client Supabase non inizializzato.');
  var cleanId = String(productId || '').trim();
  if (!isUuid(cleanId)) {
    throw new Error('Identificativo prodotto non valido.');
  }

  var res = await window.sbClient.rpc('get_public_product', {
    p_product_id: cleanId
  });

  if (res.error) {
    throw new Error(mapSupabaseErrorToItalian(res.error));
  }
  return res.data || null;
}

async function submitProductCopyOrder(orderParams) {
  var p = orderParams || {};
  if (!window.sbClient) throw new Error('Client Supabase non inizializzato.');

  var cleanQty = Number(p.quantity || 0);
  var cleanCustomer = String(p.customerName || '').trim();

  if (!p.agencyId || !p.productId) {
    throw new Error('Dati del prodotto o dell’agenzia non validi.');
  }
  if (!Number.isFinite(cleanQty) || cleanQty < 1) {
    throw new Error('Inserisci una quantità valida (almeno 1 copia).');
  }
  if (!cleanCustomer) {
    throw new Error('Inserisci il nominativo o riferimento per la richiesta.');
  }

  var authUser = (window.currentAuthContext && window.currentAuthContext.user) ? window.currentAuthContext.user : null;
  var authProfile = (window.currentAuthContext && window.currentAuthContext.profile) ? window.currentAuthContext.profile : null;
  var resolvedAgentId = (authProfile && authProfile.role === 'agent')
    ? authUser.id
    : ((p.agentId && isUuid(p.agentId)) ? String(p.agentId).trim() : ((publicShareAgentId && isUuid(publicShareAgentId)) ? String(publicShareAgentId).trim() : null));

  if (isPublicShareMode && !authUser) {
    var rpcRes = await window.sbClient.rpc('submit_public_copy_request', {
      p_product_id: p.productId,
      p_quantity: Math.floor(cleanQty),
      p_customer_name: cleanCustomer,
      p_customer_contact: String(p.customerContact || '').trim() || '',
      p_notes: String(p.notes || '').trim() || null,
      p_agent_id: resolvedAgentId
    });

    if (rpcRes.error) {
      throw new Error(mapSupabaseErrorToItalian(rpcRes.error));
    }
    return { id: rpcRes.data, public_copy_request: true };
  }

  var payload = {
    agency_id: p.agencyId,
    product_id: p.productId,
    agent_id: resolvedAgentId,
    quantity: Math.floor(cleanQty),
    customer_name: cleanCustomer,
    customer_contact: String(p.customerContact || '').trim() || null,
    notes: String(p.notes || '').trim() || null,
    status: 'new'
  };

  var insRes = await window.sbClient
    .from('orders')
    .insert(payload)
    .select('*')
    .single();

  if (insRes.error) {
    throw new Error(mapSupabaseErrorToItalian(insRes.error));
  }

  return insRes.data;
}

function openPublicWelcomeScreen(info) {
  var data = info || {};
  var agencyName = data.agencyName;
  var catalogName = data.catalogName;
  var agent = data.agent;

  document.documentElement.classList.remove('is-public-share-boot');
  var authEl = document.getElementById('view-auth');
  var beEl = document.getElementById('view-backend');
  var catElView = document.getElementById('view-catalog');
  if (authEl) authEl.classList.add('hidden');
  if (beEl) beEl.classList.add('hidden');
  if (catElView) catElView.classList.add('hidden');

  var welcome = document.getElementById('view-public-welcome');
  if (!welcome) {
    openCatalogScreen();
    return;
  }

  var displayAgentName = (agent && (agent.full_name || agent.name)) || agencyName || 'Referente Catalogo';
  var initials = displayAgentName
    .split(' ')
    .filter(Boolean)
    .map(function (s) { return s[0]; })
    .slice(0, 2)
    .join('')
    .toUpperCase() || 'EC';
  var avatarUrl = (agent && agent.avatar_url) ? agent.avatar_url : '';

  var avatarImg = document.getElementById('pub-welcome-avatar-img');
  var avatarInit = document.getElementById('pub-welcome-avatar-initials');
  if (avatarImg && avatarInit) {
    if (avatarUrl) {
      avatarImg.src = avatarUrl;
      avatarImg.classList.remove('hidden');
      avatarInit.classList.add('hidden');
    } else {
      avatarImg.src = '';
      avatarImg.classList.add('hidden');
      avatarInit.textContent = initials;
      avatarInit.classList.remove('hidden');
    }
  }

  var nameEl = document.getElementById('pub-welcome-agent-name');
  var agencyEl = document.getElementById('pub-welcome-agency-name');
  var catEl = document.getElementById('pub-welcome-catalog-name');

  if (nameEl) nameEl.textContent = agent ? (agent.full_name || agent.name || 'Agente') : (agencyName || 'Catalogo Condiviso');
  if (agencyEl) agencyEl.textContent = agencyName || '';
  if (catEl) catEl.textContent = catalogName || 'Catalogo Editoriale';

  welcome.classList.remove('hidden');
  if (window.lucide && typeof window.lucide.createIcons === 'function') window.lucide.createIcons();
}

function enterCatalogFromWelcome() {
  var welcome = document.getElementById('view-public-welcome');
  if (welcome) welcome.classList.add('hidden');
  openCatalogScreen();
  if (isPublicShareMode) {
    var logoutBtn = document.getElementById('cat-logout-btn');
    var prevBar = document.getElementById('cat-admin-preview-bar');
    if (logoutBtn) logoutBtn.classList.add('hidden');
    if (prevBar) prevBar.classList.add('hidden');
  }
}

function getActiveCatalogAgent() {
  var ag = getCurrentAgency();
  if (appState.session && appState.session.role === 'agent') {
    return (ag.agents || []).find(function (a) { return a.id === appState.session.agentId; }) || null;
  }
  if (window.publicCatalogState && window.publicCatalogState.agent) {
    return window.publicCatalogState.agent;
  }
  return null;
}

function getEffectivePerimeterAgent() {
  var ag = getCurrentAgency();
  if (appState.session && appState.session.role === 'agent') {
    return (ag.agents || []).find(function (a) { return a.id === appState.session.agentId; }) || null;
  }
  if (isPublicShareMode && window.publicCatalogState && window.publicCatalogState.agent) {
    var pubAg = window.publicCatalogState.agent;
    var perim = pubAg.perimeter || {};
    var rawSectors = Array.isArray(pubAg.sectors)
      ? pubAg.sectors
      : (Array.isArray(perim.sectors) ? perim.sectors : []);

    var derivedCategories = rawSectors
      .map(function (s) { return s.sector_key; })
      .filter(function (v) { return v && v !== '*'; });
    var derivedCategoryKeys = rawSectors
      .map(function (s) { return s.category_key; })
      .filter(Boolean);

    return Object.assign({}, pubAg, {
      assignedBrandIds: pubAg.assignedBrandIds || pubAg.brand_ids || perim.brand_ids || [],
      brands: pubAg.brands || perim.brands || [],
      categories: pubAg.categories || Array.from(new Set(derivedCategories)),
      categoryKeys: pubAg.categoryKeys || Array.from(new Set(derivedCategoryKeys))
    });
  }
  return null;
}

function getScopedCatalogsForCurrentUser(ag) {
  var allCats = (ag && ag.catalogs) ? ag.catalogs : [];
  if (!appState.session || appState.session.role !== 'agent') return allCats;

  var agent = getActiveCatalogAgent();
  var assignedIds = (agent && agent.assignedCatalogIds) ? agent.assignedCatalogIds : [];
  if (!assignedIds.length) {
    return [];
  }
  var allowedSet = new Set(assignedIds);
  return allCats.filter(function (c) { return allowedSet.has(c.id); });
}

function getScopedProductsForCurrentUser(ag, cat) {
  if (!cat) return [];
  var rawProds = cat.products || [];
  var agent = getEffectivePerimeterAgent();
  if (!agent) return rawProds;

  var brandIdSet = new Set((agent.assignedBrandIds || []).map(function (id) { return String(id).trim(); }).filter(Boolean));
  var brandNameSet = new Set((agent.brands || []).map(function (b) { return String(b).trim().toLowerCase(); }).filter(Boolean));
  var sectorSet = new Set((agent.categories || []).map(function (s) { return String(s).trim().toLowerCase(); }).filter(function (v) { return v && v !== '*'; }));
  var typeSet = new Set((agent.categoryKeys || []).map(function (k) { return String(k).trim().toLowerCase(); }).filter(Boolean));

  var hasBrandRule = brandIdSet.size > 0 || brandNameSet.size > 0;
  var hasSectorRule = sectorSet.size > 0;
  var hasTypeRule = typeSet.size > 0;

  if (!hasBrandRule && !hasSectorRule && !hasTypeRule) {
    return rawProds;
  }

  return rawProds.filter(function (p) {
    var prodBrandId = p.brandId ? String(p.brandId).trim() : '';
    var prodBrandName = String(p.brand || '').trim().toLowerCase();
    var prodSector = String(p.sectorCategory || '').trim().toLowerCase();
    var prodType = String(p.productType || '').trim().toLowerCase();

    if (hasBrandRule) {
      var okBrand =
        (prodBrandId && brandIdSet.has(prodBrandId)) ||
        (prodBrandName && brandNameSet.has(prodBrandName));
      if (!okBrand) return false;
    }

    if (hasSectorRule) {
      if (!prodSector || !sectorSet.has(prodSector)) return false;
    }

    if (hasTypeRule) {
      if (!prodType || !typeSet.has(prodType)) return false;
    }

    return true;
  });
}

function openCatalogFromBackend() {
  if (!appState.session || appState.session.role === 'agent') return;
  isAdminCatalogPreview = true;
  openCatalogScreen();
}

function returnToBackendFromPreview() {
  if (!appState.session || appState.session.role === 'agent') {
    openCatalogScreen();
    return;
  }
  isAdminCatalogPreview = false;
  openCatalogScreen();
  openBackendScreen();
}

function openCatalogScreen() {
  var ag =
