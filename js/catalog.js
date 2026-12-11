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

  var authEl = document.getElementById('view-auth');
  var beEl = document.getElementById('view-backend');
  var welcomeEl = document.getElementById('view-public-welcome');
  var catViewEl = document.getElementById('view-catalog');
  if (authEl) authEl.classList.add('hidden');
  if (beEl) beEl.classList.add('hidden');
  if (welcomeEl) welcomeEl.classList.add('hidden');
  if (catViewEl) catViewEl.classList.remove('hidden');

  var previewBar = document.getElementById('cat-admin-preview-bar');
  if (previewBar) previewBar.classList.toggle('hidden', !isAdminCatalogPreview || isPublicShareMode || isAgent);
  var prevName = document.getElementById('cat-preview-agency-name');
  if (prevName) prevName.textContent = ag.name;

  var switcher = document.getElementById('cat-catalog-switcher');
  if (switcher) {
    switcher.innerHTML = visibleCatalogs
      .map(function (c) {
        var selAttr = c.id === ag.activeCatalogId ? ' selected' : '';
        return '<option value="' + escapeHtmlAttr(c.id) + '"' + selAttr + '>' + escapeHtmlText(c.name) + '</option>';
      })
      .join('');
    switcher.classList.toggle('hidden', visibleCatalogs.length <= 1);
  }

  var activeAgent = getActiveCatalogAgent();
  document.getElementById('cat-header-title').textContent = ag.name;
  document.getElementById('cat-header-subtitle').textContent = activeAgent
    ? ('Catalogo • Agente: ' + (activeAgent.full_name || activeAgent.name))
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

function bindPillGroupClicks(containerId, onSelect) {
  var container = document.getElementById(containerId);
  if (!container) return;
  container.onclick = function (evt) {
    var btn = evt.target.closest('button[data-pill-value]');
    if (!btn) return;
    onSelect(btn.getAttribute('data-pill-value') || '');
  };
}

function populateCatalogFilters() {
  var ag = getCurrentAgency();
  var cat = getActiveCatalog(ag);
  var products = getScopedProductsForCurrentUser(ag, cat);
  var agent = getEffectivePerimeterAgent();

  var allowedSectors = Array.from(new Set(products.map(function (p) { return p.sectorCategory; }).filter(Boolean)));
  var allowedTypes = Array.from(new Set(products.map(function (p) { return p.productType; }).filter(Boolean)));
  var allowedBrands = Array.from(new Set(products.map(function (p) { return p.brand; }).filter(Boolean)));

  if (agent) {
    var agentSectors = (agent.categories || []).filter(function (v) { return v && v !== '*'; });
    var agentTypes = (agent.categoryKeys || []).filter(Boolean);
    var agentBrands = (agent.brands || []).filter(Boolean);

    if (agentSectors.length) {
      var secSet = new Set(agentSectors.map(function (s) { return String(s).trim().toLowerCase(); }));
      allowedSectors = allowedSectors.filter(function (s) { return secSet.has(String(s).trim().toLowerCase()); });
    }
    if (agentTypes.length) {
      var typeSet = new Set(agentTypes.map(function (t) { return String(t).trim().toLowerCase(); }));
      allowedTypes = allowedTypes.filter(function (t) { return typeSet.has(String(t).trim().toLowerCase()); });
    }
    if (agentBrands.length) {
      var brandSet = new Set(agentBrands.map(function (b) { return String(b).trim().toLowerCase(); }));
      allowedBrands = allowedBrands.filter(function (b) { return brandSet.has(String(b).trim().toLowerCase()); });
    }
  }

  var sectors = allowedSectors.length > 1 ? ['Tutti'].concat(allowedSectors) : allowedSectors;
  var types = allowedTypes.length > 1 ? ['Tutte'].concat(allowedTypes) : allowedTypes;
  var brands = allowedBrands.length > 1 ? ['Tutti'].concat(allowedBrands) : allowedBrands;

  if (sectors.indexOf(catalogSelectedSector) === -1) {
    catalogSelectedSector = sectors[0] || 'Tutti';
  }
  if (types.indexOf(catalogSelectedType) === -1) {
    catalogSelectedType = types[0] || 'Tutte';
  }
  if (brands.indexOf(catalogSelectedBrand) === -1) {
    catalogSelectedBrand = brands[0] || 'Tutti';
  }

  var sectorEl = document.getElementById('cat-sector-pills');
  if (sectorEl) {
    sectorEl.innerHTML = sectors.map(function (s) {
      var activeClass = catalogSelectedSector === s
        ? 'bg-ios-blue text-white'
        : 'bg-white border border-ios-hairline text-ios-ink';
      return '<button type="button" data-pill-value="' + escapeHtmlAttr(s) + '" class="px-3 py-1 rounded-full text-xs font-bold shrink-0 transition ' + activeClass + '">' + escapeHtmlText(s) + '</button>';
    }).join('');
    bindPillGroupClicks('cat-sector-pills', selectCatalogSector);
  }

  var typeEl = document.getElementById('cat-type-pills');
  if (typeEl) {
    typeEl.innerHTML = types.map(function (t) {
      var activeClass = catalogSelectedType === t
        ? 'bg-ios-orange text-white'
        : 'bg-amber-50 border border-amber-200 text-amber-900';
      return '<button type="button" data-pill-value="' + escapeHtmlAttr(t) + '" class="px-3 py-1 rounded-full text-[11px] font-bold shrink-0 transition ' + activeClass + '">' + escapeHtmlText(t) + '</button>';
    }).join('');
    bindPillGroupClicks('cat-type-pills', selectCatalogType);
  }

  var brandEl = document.getElementById('cat-brand-pills');
  if (brandEl) {
    brandEl.innerHTML = brands.map(function (b) {
      var activeClass = catalogSelectedBrand === b
        ? 'bg-ios-ink text-white'
        : 'bg-ios-bg text-ios-muted';
      return '<button type="button" data-pill-value="' + escapeHtmlAttr(b) + '" class="px-3 py-1 rounded-full text-[11px] font-bold shrink-0 transition ' + activeClass + '">' + escapeHtmlText(b) + '</button>';
    }).join('');
    bindPillGroupClicks('cat-brand-pills', selectCatalogBrand);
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
  document.getElementById('cat-agent-banner-name').textContent = agent ? (agent.full_name || agent.name) : ag.name;
  document.getElementById('cat-agent-banner-meta').textContent = 'Contatto diretto: ' + (ag.ordersEmail || ag.adminEmail || '');
}

function canOrderProduct(ag, prod) {
  if (!prod) return false;
  if (isPublicShareMode && !appState.session) {
    return Boolean(prod.allowPublicCopies);
  }
  return isProductTypeOrderable(ag, prod.productType) || Boolean(prod.allowPublicCopies);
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
    if (catalogSelectedSector !== 'Tutti' && p.sectorCategory !== catalogSelectedSector) return false;
    if (catalogSelectedType !== 'Tutte' && p.productType !== catalogSelectedType) return false;
    if (catalogSelectedBrand !== 'Tutti' && p.brand !== catalogSelectedBrand) return false;
    if (q) {
      var hay = [p.title, p.isbn, p.authors, p.brand, p.classes, p.sectorCategory, p.productType].join(' ').toLowerCase();
      if (hay.indexOf(q) === -1) return false;
    }
    return true;
  });

  document.getElementById('cat-results-count').textContent = products.length + ' titoli disponibili';

  if (!products.length) {
    grid.innerHTML = '<div class="col-span-full bg-white rounded-3xl border border-ios-sep p-6 text-center text-xs text-ios-muted">' + (isAgent ? 'Nessun testo disponibile nel tuo perimetro assegnato.' : 'Nessun testo corrisponde ai filtri selezionati
