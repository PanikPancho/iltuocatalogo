// ============================================================================
// CATALOGO PUBBLICO / AGENTE, PAGINA TRANSITORIA & RICHIESTE COPIE
// Dipendenze: js/supabase-client.js, js/tracking.js, js/auth.js, js/app.js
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

function safeLabel(val) {
  if (typeof window.extractLabelString === 'function') {
    return window.extractLabelString(val);
  }
  if (val == null) return '';
  if (typeof val === 'string') {
    var s = val.trim();
    return s === '[object Object]' ? '' : s;
  }
  if (typeof val === 'number' || typeof val === 'boolean') {
    return String(val).trim();
  }
  if (typeof val === 'object') {
    var candidate = val.name || val.brand_name || val.brandName || val.title || val.label || val.sector_key || val.category_key || '';
    if (typeof candidate === 'object') return safeLabel(candidate);
    var out = String(candidate || '').trim();
    return out === '[object Object]' ? '' : out;
  }
  return '';
}

function getCatalogRouteParamsFromUrl() {
  var p = new URLSearchParams(window.location.search);
  return {
    catalogParam: p.get('catalog') || p.get('c') || null,
    slugParam: p.get('slug') || null,
    agencyParam: p.get('agency') || null,
    agentParam: p.get('agent') || p.get('a') || null,
    productParam: p.get('product') || p.get('p') || null
  };
}

function isUuid(val) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(val || '').trim());
}

function escAttr(val) {
  return String(safeLabel(val) || (val == null ? '' : val))
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escText(val) {
  return String(safeLabel(val) || (val == null ? '' : val))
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

  if (res.error) throw new Error(mapSupabaseErrorToItalian(res.error));
  if (!res.data) return null;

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
  if (!isUuid(cleanId)) throw new Error('Identificativo prodotto non valido.');

  var res = await window.sbClient.rpc('get_public_product', { p_product_id: cleanId });
  if (res.error) throw new Error(mapSupabaseErrorToItalian(res.error));
  return res.data || null;
}

async function submitProductCopyOrder(orderParams) {
  var p = orderParams || {};
  if (!window.sbClient) throw new Error('Client Supabase non inizializzato.');

  var cleanQty = Number(p.quantity || 0);
  var cleanCustomer = String(p.customerName || '').trim();

  if (!p.agencyId || !p.productId) throw new Error('Dati del prodotto o dell’agenzia non validi.');
  if (!Number.isFinite(cleanQty) || cleanQty < 1) throw new Error('Inserisci una quantità valida (almeno 1 copia).');
  if (!cleanCustomer) throw new Error('Inserisci il nominativo o riferimento per la richiesta.');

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
    if (rpcRes.error) throw new Error(mapSupabaseErrorToItalian(rpcRes.error));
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

  var insRes = await window.sbClient.from('orders').insert(payload).select('*').single();
  if (insRes.error) throw new Error(mapSupabaseErrorToItalian(insRes.error));
  return insRes.data;
}

function openPublicWelcomeScreen(info) {
  var data = info || {};
  var agencyName = safeLabel(data.agencyName);
  var catalogName = safeLabel(data.catalogName);
  var agent = data.agent;

  if (typeof clearBootVisualFlags === 'function') clearBootVisualFlags();
  var elAuth = document.getElementById('view-auth');
  var elBe = document.getElementById('view-backend');
  var elCat = document.getElementById('view-catalog');
  if (elAuth) elAuth.classList.add('hidden');
  if (elBe) elBe.classList.add('hidden');
  if (elCat) elCat.classList.add('hidden');

  var welcome = document.getElementById('view-public-welcome');
  if (!welcome) {
    openCatalogScreen();
    return;
  }

  var displayName = safeLabel(agent && (agent.full_name || agent.name)) || agencyName || 'Referente Catalogo';
  var initials = displayName.split(' ').filter(Boolean).map(function (s) { return s[0]; }).slice(0, 2).join('').toUpperCase() || 'EC';
  var avatarUrl = (agent && agent.avatar_url) ? String(agent.avatar_url).trim() : '';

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
  var contactsEl = document.getElementById('pub-welcome-agent-contacts');

  if (nameEl) nameEl.textContent = agent ? (safeLabel(agent.full_name || agent.name) || 'Agente') : (agencyName || 'Catalogo Condiviso');
  if (agencyEl) agencyEl.textContent = agencyName || '';
  if (catEl) catEl.textContent = catalogName || 'Catalogo Editoriale';
  if (contactsEl) {
    var cParts = [];
    if (agent && agent.phone) cParts.push('Tel: ' + safeLabel(agent.phone));
    if (agent && agent.whatsapp) cParts.push('WhatsApp: ' + safeLabel(agent.whatsapp));
    contactsEl.textContent = cParts.join(' • ');
  }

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

    var derivedCategories = rawSectors.map(function (s) { return safeLabel(s && s.sector_key); }).filter(function (v) { return v && v !== '*'; });
    var derivedCategoryKeys = rawSectors.map(function (s) { return safeLabel(s && s.category_key); }).filter(Boolean);

    var rawBrands = (pubAg.brands || perim.brands || []).map(safeLabel).filter(Boolean);
    var rawBrandIds = (pubAg.brand_ids || perim.brand_ids || []).map(safeLabel).filter(Boolean);

    return Object.assign({}, pubAg, {
      assignedBrandIds: pubAg.assignedBrandIds || rawBrandIds,
      brands: pubAg.brands ? pubAg.brands.map(safeLabel).filter(Boolean) : rawBrands,
      categories: pubAg.categories ? pubAg.categories.map(safeLabel).filter(Boolean) : Array.from(new Set(derivedCategories)),
      categoryKeys: pubAg.categoryKeys ? pubAg.categoryKeys.map(safeLabel).filter(Boolean) : Array.from(new Set(derivedCategoryKeys))
    });
  }
  return null;
}

function getScopedCatalogsForCurrentUser(ag) {
  var allCats = (ag && ag.catalogs) ? ag.catalogs : [];
  if (!appState.session || appState.session.role !== 'agent') return allCats;

  var agent = getActiveCatalogAgent();
  var assignedIds = (agent && agent.assignedCatalogIds) ? agent.assignedCatalogIds : [];
  if (!assignedIds.length) return [];

  var allowedSet = new Set(assignedIds);
  return allCats.filter(function (c) { return allowedSet.has(c.id); });
}

function getScopedProductsForCurrentUser(ag, cat) {
  if (!cat) return [];
  var rawProds = cat.products || [];
  var agent = getEffectivePerimeterAgent();
  if (!agent) return rawProds;

  var brandIdSet = new Set((agent.assignedBrandIds || []).map(function (id) { return safeLabel(id); }).filter(Boolean));
  var brandNameSet = new Set((agent.brands || []).map(function (b) { return safeLabel(b).toLowerCase(); }).filter(Boolean));
  var sectorSet = new Set((agent.categories || []).map(function (s) { return safeLabel(s).toLowerCase(); }).filter(function (v) { return v && v !== '*'; }));
  var typeSet = new Set((agent.categoryKeys || []).map(function (k) { return safeLabel(k).toLowerCase(); }).filter(Boolean));

  var hasBrandRule = brandIdSet.size > 0 || brandNameSet.size > 0;
  var hasSectorRule = sectorSet.size > 0;
  var hasTypeRule = typeSet.size > 0;

  if (!hasBrandRule && !hasSectorRule && !hasTypeRule) return rawProds;

  return rawProds.filter(function (p) {
    var prodBrandId = p.brandId ? safeLabel(p.brandId) : '';
    var prodBrandName = safeLabel(p.brand).toLowerCase();
    var prodSector = safeLabel(p.sectorCategory).toLowerCase();
    var prodType = safeLabel(p.productType).toLowerCase();

    if (hasBrandRule) {
      var okBrand = (prodBrandId && brandIdSet.has(prodBrandId)) || (prodBrandName && brandNameSet.has(prodBrandName));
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
  var ag = getCurrentAgency();
  var isAgent = Boolean(appState.session && appState.session.role === 'agent');
  var visibleCatalogs = getScopedCatalogsForCurrentUser(ag);

  if (isAgent) {
    if (visibleCatalogs.length && !visibleCatalogs.some(function (c) { return c.id === ag.activeCatalogId; })) {
      ag.activeCatalogId = visibleCatalogs[0].id;
    } else if (!visibleCatalogs.length) {
      ag.activeCatalogId = null;
    }
  }

  var elAuth = document.getElementById('view-auth');
  var elBe = document.getElementById('view-backend');
  var elWelcome = document.getElementById('view-public-welcome');
  var elCat = document.getElementById('view-catalog');
  if (elAuth) elAuth.classList.add('hidden');
  if (elBe) elBe.classList.add('hidden');
  if (elWelcome) elWelcome.classList.add('hidden');
  if (elCat) elCat.classList.remove('hidden');

  var previewBar = document.getElementById('cat-admin-preview-bar');
  if (previewBar) previewBar.classList.toggle('hidden', !isAdminCatalogPreview || isPublicShareMode || isAgent);
  var prevName = document.getElementById('cat-preview-agency-name');
  if (prevName) prevName.textContent = safeLabel(ag.name);

  var switcher = document.getElementById('cat-catalog-switcher');
  if (switcher) {
    switcher.innerHTML = visibleCatalogs.map(function (c) {
      var sel = c.id === ag.activeCatalogId ? ' selected' : '';
      return '<option value="' + escAttr(c.id) + '"' + sel + '>' + escText(safeLabel(c.name) || 'Catalogo') + '</option>';
    }).join('');
    switcher.classList.toggle('hidden', visibleCatalogs.length <= 1);
  }

  var activeAgent = getActiveCatalogAgent();
  document.getElementById('cat-header-title').textContent = safeLabel(ag.name) || 'Catalogo Editoriale';
  document.getElementById('cat-header-subtitle').textContent = activeAgent
    ? ('Catalogo • Agente: ' + (safeLabel(activeAgent.full_name || activeAgent.name) || 'Agente'))
    : 'Catalogo';

  var logoutBtn = document.getElementById('cat-logout-btn');
  if (logoutBtn) logoutBtn.classList.toggle('hidden', isPublicShareMode || !appState.session);

  populateCatalogFilters();
  renderCatalogProducts();
  updateAgentBanner();
  if (window.lucide && typeof window.lucide.createIcons === 'function') window.lucide.createIcons();
}

function switchCatalogViewActiveCatalog(catId) {
  var ag = getCurrentAgency();
  ag.activeCatalogId = catId;
  catalogSelectedSector = 'Tutti';
  catalogSelectedType = 'Tutte';
  catalogSelectedBrand = 'Tutti';
  populateCatalogFilters();
  renderCatalogProducts();
}

function bindPillClicks(containerId, onSelect) {
  var container = document.getElementById(containerId);
  if (!container) return;
  container.onclick = function (evt) {
    var btn = evt.target.closest('button[data-val]');
    if (!btn) return;
    onSelect(btn.getAttribute('data-val') || '');
  };
}

function dedupCaseInsensitive(values) {
  var seen = new Set();
  var out = [];
  (values || []).forEach(function (v) {
    var clean = safeLabel(v);
    var key = clean.toLowerCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push(clean);
  });
  return out;
}

function populateCatalogFilters() {
  var ag = getCurrentAgency();
  var cat = getActiveCatalog(ag);
  var products = getScopedProductsForCurrentUser(ag, cat);
  var agent = getEffectivePerimeterAgent();

  var allowedSectors = dedupCaseInsensitive(products.map(function (p) { return p.sectorCategory; }));
  var allowedTypes = dedupCaseInsensitive(products.map(function (p) { return p.productType; }));
  var allowedBrands = dedupCaseInsensitive(products.map(function (p) { return p.brand; }));

  if (agent) {
    var agentSectors = (agent.categories || []).map(safeLabel).filter(function (v) { return v && v !== '*'; });
    var agentTypes = (agent.categoryKeys || []).map(safeLabel).filter(Boolean);
    var agentBrands = (agent.brands || []).map(safeLabel).filter(Boolean);

    if (agentSectors.length) {
      var secSet = new Set(agentSectors.map(function (s) { return s.toLowerCase(); }));
      allowedSectors = allowedSectors.filter(function (s) { return secSet.has(s.toLowerCase()); });
    }
    if (agentTypes.length) {
      var typeSet = new Set(agentTypes.map(function (t) { return t.toLowerCase(); }));
      allowedTypes = allowedTypes.filter(function (t) { return typeSet.has(t.toLowerCase()); });
    }
    if (agentBrands.length) {
      var brandSet = new Set(agentBrands.map(function (b) { return b.toLowerCase(); }));
      allowedBrands = allowedBrands.filter(function (b) { return brandSet.has(b.toLowerCase()); });
    }
  }

  var sectors = allowedSectors.length > 1 ? ['Tutti'].concat(allowedSectors) : allowedSectors;
  var types = allowedTypes.length > 1 ? ['Tutte'].concat(allowedTypes) : allowedTypes;
  var brands = allowedBrands.length > 1 ? ['Tutti'].concat(allowedBrands) : allowedBrands;

  if (sectors.indexOf(catalogSelectedSector) === -1) catalogSelectedSector = sectors[0] || 'Tutti';
  if (types.indexOf(catalogSelectedType) === -1) catalogSelectedType = types[0] || 'Tutte';
  if (brands.indexOf(catalogSelectedBrand) === -1) catalogSelectedBrand = brands[0] || 'Tutti';

  var sectorEl = document.getElementById('cat-sector-pills');
  if (sectorEl) {
    sectorEl.innerHTML = sectors.map(function (s) {
      var cls = catalogSelectedSector === s ? 'bg-ios-blue text-white' : 'bg-white border border-ios-hairline text-ios-ink';
      return '<button type="button" data-val="' + escAttr(s) + '" class="px-3 py-1 rounded-full text-xs font-bold shrink-0 transition ' + cls + '">' + escText(s) + '</button>';
    }).join('');
    bindPillClicks('cat-sector-pills', selectCatalogSector);
  }

  var typeEl = document.getElementById('cat-type-pills');
  if (typeEl) {
    typeEl.innerHTML = types.map(function (t) {
      var cls = catalogSelectedType === t ? 'bg-ios-orange text-white' : 'bg-amber-50 border border-amber-200 text-amber-900';
      return '<button type="button" data-val="' + escAttr(t) + '" class="px-3 py-1 rounded-full text-[11px] font-bold shrink-0 transition ' + cls + '">' + escText(t) + '</button>';
    }).join('');
    bindPillClicks('cat-type-pills', selectCatalogType);
  }

  var brandEl = document.getElementById('cat-brand-pills');
  if (brandEl) {
    brandEl.innerHTML = brands.map(function (b) {
      var cls = catalogSelectedBrand === b ? 'bg-ios-ink text-white' : 'bg-ios-bg text-ios-muted';
      return '<button type="button" data-val="' + escAttr(b) + '" class="px-3 py-1 rounded-full text-[11px] font-bold shrink-0 transition ' + cls + '">' + escText(b) + '</button>';
    }).join('');
    bindPillClicks('cat-brand-pills', selectCatalogBrand);
  }
}

function selectCatalogSector(sec) {
  catalogSelectedSector = sec;
  populateCatalogFilters();
  renderCatalogProducts();
}

function selectCatalogType(type) {
  catalogSelectedType = type;
  populateCatalogFilters();
  renderCatalogProducts();
}

function selectCatalogBrand(brand) {
  catalogSelectedBrand = brand;
  populateCatalogFilters();
  renderCatalogProducts();
}

function updateAgentBanner() {
  var ag = getCurrentAgency();
  var agent = getActiveCatalogAgent() || (ag.agents && ag.agents[0]);
  var pubAgency = (window.publicCatalogState && window.publicCatalogState.agency) ? window.publicCatalogState.agency : {};
  var contactEmail = pubAgency.contact_email || ag.ordersEmail || ag.adminEmail || '';
  var contactPhone = (agent && agent.phone) || pubAgency.contact_phone || pubAgency.phone || ag.phone || '';

  document.getElementById('cat-agent-banner-name').textContent = agent ? (safeLabel(agent.full_name || agent.name) || ag.name) : safeLabel(ag.name);
  var metaParts = [];
  if (contactPhone) metaParts.push('Tel: ' + safeLabel(contactPhone));
  if (contactEmail) metaParts.push(safeLabel(contactEmail));
  document.getElementById('cat-agent-banner-meta').textContent = metaParts.length ? ('Contatto diretto: ' + metaParts.join(' • ')) : '';
}

function canOrderProduct(ag, prod) {
  if (!prod) return false;
  if (isPublicShareMode && !appState.session) return Boolean(prod.allowPublicCopies);
  return isProductTypeOrderable(ag, prod.productType) || Boolean(prod.allowPublicCopies);
}

function renderProductCardHtml(ag, p) {
  var orderable = canOrderProduct(ag, p);
  var coverSrc = (p.covers && p.covers[0]) || 'https://placehold.co/240x320/E5E5EA/636366?text=Libro';
  var brandLbl = safeLabel(p.brand) || 'Editore';
  var sectorLbl = safeLabel(p.sectorCategory);
  var typeLbl = safeLabel(p.productType);
  var titleLbl = safeLabel(p.title);
  var authorsLbl = safeLabel(p.authors);
  var isbnLbl = safeLabel(p.isbn);

  var orderBtn = orderable
    ? '<button type="button" data-order-id="' + escAttr(p.id) + '" class="cat-order-btn text-[10px] font-extrabold text-white bg-ios-orange hover:opacity-95 px-2.5 py-1 rounded-full">Ordina</button>'
    : '';

  return (
    '<article data-prod-id="' + escAttr(p.id) + '" class="cat-prod-card cursor-pointer bg-white rounded-3xl border border-ios-sep p-3.5 flex gap-3 hover:border-ios-blue transition shadow-2xs">' +
      '<img src="' + escAttr(coverSrc) + '" alt="' + escAttr(titleLbl) + '" class="w-20 h-28 object-cover rounded-2xl book-shadow shrink-0" />' +
      '<div class="min-w-0 flex-1 flex flex-col justify-between">' +
        '<div>' +
          '<div class="flex flex-wrap items-center gap-1">' +
            '<span class="text-[10px] font-extrabold bg-blue-50 text-ios-blue px-2 py-0.5 rounded-full">' + escText(brandLbl) + '</span>' +
            '<span class="text-[10px] font-bold bg-ios-bg text-ios-ink px-2 py-0.5 rounded-full">' + escText(sectorLbl) + '</span>' +
            '<span class="text-[10px] font-bold bg-amber-50 text-amber-900 px-2 py-0.5 rounded-full">' + escText(typeLbl) + '</span>' +
          '</div>' +
          '<h3 class="text-sm font-black text-ios-ink leading-snug line-clamp-2 mt-1">' + escText(titleLbl) + '</h3>' +
          '<p class="text-[11px] text-ios-muted truncate mt-0.5">' + escText(authorsLbl) + '</p>' +
        '</div>' +
        '<div class="flex items-center justify-between pt-1.5 border-t border-ios-sep">' +
          '<span class="text-[10px] font-mono text-ios-muted">' + escText(isbnLbl) + '</span>' +
          orderBtn +
        '</div>' +
      '</div>' +
    '</article>'
  );
}

function renderCatalogProducts() {
  var ag = getCurrentAgency();
  var isAgent = Boolean(appState.session && appState.session.role === 'agent');
  var visibleCatalogs = getScopedCatalogsForCurrentUser(ag);
  var grid = document.getElementById('cat-products-grid');

  if (isAgent && !visibleCatalogs.length) {
    document.getElementById('cat-results-count').textContent = '0 titoli';
    grid.innerHTML = '<div class="col-span-full bg-white rounded-3xl border border-ios-sep p-6 text-center text-xs text-ios-muted">Nessun catalogo o perimetro ancora assegnato al tuo account agente. Contatta l’agenzia.</div>';
    return;
  }

  var cat = getActiveCatalog(ag);
  var searchInput = document.getElementById('cat-search-input');
  var q = (searchInput ? searchInput.value : '').trim().toLowerCase();

  var products = getScopedProductsForCurrentUser(ag, cat).filter(function (p) {
    var pSector = safeLabel(p.sectorCategory).toLowerCase();
    var pType = safeLabel(p.productType).toLowerCase();
    var pBrand = safeLabel(p.brand).toLowerCase();

    if (catalogSelectedSector !== 'Tutti' && pSector !== safeLabel(catalogSelectedSector).toLowerCase()) return false;
    if (catalogSelectedType !== 'Tutte' && pType !== safeLabel(catalogSelectedType).toLowerCase()) return false;
    if (catalogSelectedBrand !== 'Tutti' && pBrand !== safeLabel(catalogSelectedBrand).toLowerCase()) return false;
    if (q) {
      var hay = [
        safeLabel(p.title),
        safeLabel(p.isbn),
        safeLabel(p.authors),
        safeLabel(p.brand),
        safeLabel(p.classes),
        safeLabel(p.sectorCategory),
        safeLabel(p.productType),
        safeLabel(p.description)
      ].join(' ').toLowerCase();
      if (hay.indexOf(q) === -1) return false;
    }
    return true;
  });

  document.getElementById('cat-results-count').textContent = products.length + ' titoli disponibili';

  if (!products.length) {
    var emptyMsg = isAgent ? 'Nessun testo disponibile nel tuo perimetro assegnato.' : 'Nessun testo corrisponde ai filtri selezionati.';
    grid.innerHTML = '<div class="col-span-full bg-white rounded-3xl border border-ios-sep p-6 text-center text-xs text-ios-muted">' + emptyMsg + '</div>';
    return;
  }

  grid.innerHTML = products.map(function (p) { return renderProductCardHtml(ag, p); }).join('');

  grid.onclick = function (evt) {
    var orderBtn = evt.target.closest('.cat-order-btn');
    if (orderBtn) {
      evt.stopPropagation();
      openDirectOrderForProduct(orderBtn.getAttribute('data-order-id') || '');
      return;
    }
    var card = evt.target.closest('.cat-prod-card');
    if (card) {
      openProductDetail(card.getAttribute('data-prod-id') || '');
    }
  };
}

function shareFilteredCatalogView() {
  var ag = getCurrentAgency();
  var cat = getActiveCatalog(ag);
  var agent = getActiveCatalogAgent();
  var shareUrl = new URL(window.location.origin + window.location.pathname);
  if (cat && cat.publicSlug) {
    shareUrl.searchParams.set('slug', cat.publicSlug);
  } else if (cat && cat.id) {
    shareUrl.searchParams.set('catalog', cat.id);
  } else if (ag && ag.id) {
    shareUrl.searchParams.set('agency', ag.id);
  }
  if (agent && agent.id) {
    shareUrl.searchParams.set('agent', agent.id);
  }

  shareAndTrackCatalog({
    agencyId: ag.id,
    catalogId: cat ? cat.id : null,
    agentId: agent ? agent.id : null,
    title: cat ? (safeLabel(ag.name) + ' – ' + safeLabel(cat.name)) : safeLabel(ag.name),
    url: shareUrl.toString()
  });
}

function renderProductExternalLinks(prod) {
  var box = document.getElementById('detail-external-links-box');
  var l1 = document.getElementById('detail-ext-link-1');
  var l1Lbl = document.getElementById('detail-ext-link-1-label');
  var l2 = document.getElementById('detail-ext-link-2');
  var l2Lbl = document.getElementById('detail-ext-link-2-label');
  if (!box || !l1 || !l2) return;

  var ext = (prod && prod.externalLinks) ? prod.externalLinks : {};
  var url1 = String(ext.link1Url || '').trim();
  var url2 = String(ext.link2Url || '').trim();

  var has1 = Boolean(url1 && /^https?:\/\//i.test(url1));
  var has2 = Boolean(url2 && /^https?:\/\//i.test(url2));

  if (has1) {
    l1.href = url1;
    if (l1Lbl) l1Lbl.textContent = safeLabel(ext.link1Label) || 'Link Esterno 1';
    l1.classList.remove('hidden');
  } else {
    l1.href = '#';
    l1.classList.add('hidden');
  }

  if (has2) {
    l2.href = url2;
    if (l2Lbl) l2Lbl.textContent = safeLabel(ext.link2Label) || 'Link Esterno 2';
    l2.classList.remove('hidden');
  } else {
    l2.href = '#';
    l2.classList.add('hidden');
  }

  box.classList.toggle('hidden', !(has1 || has2));
}

function openProductDetail(prodId) {
  var ag = getCurrentAgency();
  var cat = getActiveCatalog(ag);
  var scopedList = getScopedProductsForCurrentUser(ag, cat);
  var prod = scopedList.find(function (p) { return p.id === prodId; }) || (cat ? cat.products.find(function (p) { return p.id === prodId; }) : null);
  if (!prod) return;

  activeDetailProductId = prod.id;
  activeDetailSlideIdx = 0;

  document.getElementById('detail-brand-badge').textContent = safeLabel(prod.brand) || 'Editore';
  document.getElementById('detail-sector-badge').textContent = safeLabel(prod.sectorCategory) || 'Primaria';
  document.getElementById('detail-type-badge').textContent = safeLabel(prod.productType) || 'Scolastica';
  document.getElementById('detail-classes-badge').textContent = safeLabel(prod.classes) || 'Tutte le classi';
  document.getElementById('detail-title').textContent = safeLabel(prod.title);
  document.getElementById('detail-authors').textContent = safeLabel(prod.authors);
  document.getElementById('detail-isbn').textContent = safeLabel(prod.isbn) || '—';
  document.getElementById('detail-description').textContent = prod.description || '';

  renderProductExternalLinks(prod);

  var orderable = canOrderProduct(ag, prod);
  document.getElementById('detail-order-cta-box').classList.toggle('hidden', !orderable);

  var agent = getActiveCatalogAgent() || (ag.agents && ag.agents[0]);
  document.getElementById('detail-agent-name').textContent = agent ? (safeLabel(agent.full_name || agent.name) || safeLabel(ag.name)) : safeLabel(ag.name);

  buildDetailCarousel(prod);
  renderDetailStars();
  document.getElementById('product-detail-overlay').classList.remove('hidden');
  if (window.lucide && typeof window.lucide.createIcons === 'function') window.lucide.createIcons();
}

function openDirectOrderForProduct(prodId) {
  activeDetailProductId = prodId;
  openOrderRequestModal();
}

function closeProductDetail() {
  document.getElementById('product-detail-overlay').classList.add('hidden');
}

function buildDetailCarousel(prod) {
  var covers = (prod.covers && prod.covers.length)
    ? prod.covers
    : ['https://placehold.co/320x440/007AFF/FFFFFF?text=Copertina'];
  var img = document.getElementById('detail-cover-img');
  img.src = covers[activeDetailSlideIdx] || covers[0];

  var hasMulti = covers.length > 1;
  document.getElementById('detail-carousel-prev').classList.toggle('hidden', !hasMulti);
  document.getElementById('detail-carousel-next').classList.toggle('hidden', !hasMulti);

  var dotsEl = document.getElementById('detail-carousel-dots');
  dotsEl.innerHTML = hasMulti
    ? covers.map(function (_, idx) {
      var dotCls = idx === activeDetailSlideIdx ? 'bg-ios-blue' : 'bg-ios-hairline';
      return '<button type="button" data-slide-idx="' + idx + '" class="w-2 h-2 rounded-full ' + dotCls + '"></button>';
    }).join('')
    : '';

  dotsEl.onclick = function (evt) {
    var btn = evt.target.closest('button[data-slide-idx]');
    if (!btn) return;
    goDetailSlide(Number(btn.getAttribute('data-slide-idx')) || 0);
  };
}

function stepDetailCarousel(delta) {
  var ag = getCurrentAgency();
  var cat = getActiveCatalog(ag);
  var prod = cat ? cat.products.find(function (p) { return p.id === activeDetailProductId; }) : null;
  if (!prod || !prod.covers || prod.covers.length <= 1) return;
  activeDetailSlideIdx = (activeDetailSlideIdx + delta + prod.covers.length) % prod.covers.length;
  buildDetailCarousel(prod);
}

function goDetailSlide(idx) {
  var ag = getCurrentAgency();
  var cat = getActiveCatalog(ag);
  var prod = cat ? cat.products.find(function (p) { return p.id === activeDetailProductId; }) : null;
  if (!prod) return;
  activeDetailSlideIdx = idx;
  buildDetailCarousel(prod);
}

function copyDetailIsbn() {
  var isbn = document.getElementById('detail-isbn').textContent;
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    navigator.clipboard.writeText(isbn).catch(function () {});
  }
  showToast('ISBN copiato: ' + isbn);
}

function shareSingleProduct() {
  var ag = getCurrentAgency();
  var cat = getActiveCatalog(ag);
  var prod = cat ? cat.products.find(function (p) { return p.id === activeDetailProductId; }) : null;
  var agent = getActiveCatalogAgent();
  var title = document.getElementById('detail-title').textContent;

  var shareUrl = new URL(window.location.origin + window.location.pathname);
  if (prod && prod.id) shareUrl.searchParams.set('product', prod.id);
  if (cat && cat.id && isUuid(cat.id)) shareUrl.searchParams.set('catalog', cat.id);
  if (agent && agent.id) shareUrl.searchParams.set('agent', agent.id);

  shareAndTrackProduct({
    agencyId: ag.id,
    catalogId: cat ? cat.id : null,
    productId: prod ? prod.id : activeDetailProductId,
    agentId: agent ? agent.id : null,
    title: title,
    url: shareUrl.toString()
  });
}

function renderDetailStars() {
  var row = document.getElementById('detail-stars-row');
  row.innerHTML = [1, 2, 3, 4, 5].map(function (n) {
    return '<button type="button" data-stars="' + n + '" class="text-xl text-ios-orange hover:scale-110 transition">★</button>';
  }).join('');

  row.onclick = function (evt) {
    var btn = evt.target.closest('button[data-stars]');
    if (!btn) return;
    rateActiveProduct(Number(btn.getAttribute('data-stars')) || 5);
  };
}

function rateActiveProduct(stars) {
  document.getElementById('detail-rating-summary').textContent = 'Hai votato ' + stars + '/5 stelle';
  showToast('Valutazione ' + stars + ' ★ registrata');
}

function openOrderRequestModal() {
  var ag = getCurrentAgency();
  var cat = getActiveCatalog(ag);
  var prod = cat ? cat.products.find(function (p) { return p.id === activeDetailProductId; }) : null;
  if (!prod || !canOrderProduct(ag, prod)) return;
  pendingOrderPhotoDataUrl = '';
  document.getElementById('order-modal-cover').src = (prod.covers && prod.covers[0]) || '';
  document.getElementById('order-modal-title').textContent = safeLabel(prod.title);
  document.getElementById('order-modal-isbn').textContent = 'ISBN: ' + (safeLabel(prod.isbn) || '—');
  document.getElementById('order-qty').value = 1;
  document.getElementById('order-school').value = '';
  document.getElementById('modal-order-request').classList.remove('hidden');
  if (window.lucide && typeof window.lucide.createIcons === 'function') window.lucide.createIcons();
}

function handleOrderPhotoSelect(e) {
  var file = e.target.files && e.target.files[0];
  if (!file) return;
  var reader = new FileReader();
  reader.onload = function (ev) {
    pendingOrderPhotoDataUrl = ev.target.result;
    document.getElementById('order-modal-cover').src = pendingOrderPhotoDataUrl;
    showToast('Foto copertina acquisita');
  };
  reader.readAsDataURL(file);
}

async function submitOrderRequest(e) {
  e.preventDefault();
  var ag = getCurrentAgency();
  var cat = getActiveCatalog(ag);
  var prod = cat ? cat.products.find(function (p) { return p.id === activeDetailProductId; }) : null;
  if (!prod || !ag.id) return;

  var qty = Number(document.getElementById('order-qty').value || 1);
  var teacher = document.getElementById('order-teacher').value.trim();
  var school = document.getElementById('order-school').value.trim();
  var comune = document.getElementById('order-comune').value.trim();
  var notesEl = document.getElementById('order-notes');
  var extraNotes = notesEl && notesEl.value ? notesEl.value.trim() : '';
  var agent = getActiveCatalogAgent();

  try {
    await submitProductCopyOrder({
      agencyId: ag.id,
      productId: prod.id,
      quantity: qty,
      customerName: teacher,
      customerContact: school + ' (' + comune + ')',
      notes: JSON.stringify({ school: school, comune: comune, notes: extraNotes, photo: pendingOrderPhotoDataUrl || '' }),
      agentId: (agent && agent.id) || publicShareAgentId || null
    });

    if (appState.session && appState.session.role !== 'agent') {
      await syncWorkspaceIntoAppState();
    }
    closeModal('modal-order-request');
    showToast('Richiesta inviata e salvata su Supabase!');
  } catch (err) {
    showToast((err && err.message) || 'Errore durante l’invio della richiesta');
  }
}

function openAgentContactModal(withBookContext) {
  var ag = getCurrentAgency();
  var agent = getActiveCatalogAgent() || (ag.agents && ag.agents[0]);
  var pubAgency = (window.publicCatalogState && window.publicCatalogState.agency) ? window.publicCatalogState.agency : {};

  var name = agent ? (safeLabel(agent.full_name || agent.name) || safeLabel(ag.name)) : safeLabel(ag.name);
  var phone = (agent && agent.phone) || pubAgency.contact_phone || pubAgency.phone || ag.phone || '';
  var wa = (agent && agent.whatsapp) || (agent && agent.phone) || pubAgency.contact_phone || pubAgency.phone || '';
  var email = (agent && agent.email) || pubAgency.contact_email || ag.ordersEmail || ag.adminEmail || '';

  document.getElementById('contact-agent-name').textContent = name;
  document.getElementById('contact-agent-zones').textContent = ag.name ? ('Agenzia: ' + safeLabel(ag.name)) : 'Referente catalogo';

  var bookTitle = withBookContext ? document.getElementById('detail-title').textContent : '';
  var rawMsg = bookTitle
    ? ('Buongiorno, vorrei informazioni sul testo "' + bookTitle + '".')
    : ('Buongiorno, vorrei informazioni sul catalogo ' + safeLabel(ag.name) + '.');
  var msg = encodeURIComponent(rawMsg);

  var actionsContainer = document.getElementById('contact-agent-actions');
  var actions = [];
  if (phone) {
    actions.push('<button type="button" data-tel="' + escAttr(phone) + '" class="cat-tel-btn w-full py-3 rounded-2xl bg-ios-blue text-white font-extrabold text-xs text-center">Chiama (' + escText(phone) + ')</button>');
  }
  if (wa) {
    var waNum = String(wa).replace(/[^\d]/g, '');
    if (waNum) {
      actions.push('<a href="https://wa.me/' + escAttr(waNum) + '?text=' + escAttr(msg) + '" target="_blank" rel="noopener noreferrer" class="w-full py-3 rounded-2xl bg-ios-green text-white font-extrabold text-xs text-center">Scrivi su WhatsApp</a>');
    }
  }
  if (email) {
    actions.push('<a href="mailto:' + escAttr(email) + '?subject=Richiesta%20Catalogo&body=' + escAttr(msg) + '" class="w-full py-3 rounded-2xl bg-ios-bg border border-ios-hairline text-ios-ink font-extrabold text-xs text-center">Invia Email (' + escText(email) + ')</a>');
  }
  actionsContainer.innerHTML = actions.join('');

  actionsContainer.onclick = function (evt) {
    var telBtn = evt.target.closest('.cat-tel-btn');
    if (!telBtn) return;
    trackAgencyPhoneContact({
      agencyId: ag.id,
      agentId: agent ? agent.id : null,
      phoneNumber: telBtn.getAttribute('data-tel') || ''
    });
  };
  document.getElementBy
