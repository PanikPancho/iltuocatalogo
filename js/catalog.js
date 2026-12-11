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

let isAdminCatalogPreview = false;
let isPublicShareMode = false;
let publicShareAgentId = null;
let catalogSelectedSector = 'Tutti';
let catalogSelectedType = 'Tutte';
let catalogSelectedBrand = 'Tutti';
let activeDetailProductId = null;
let activeDetailSlideIdx = 0;
let pendingOrderPhotoDataUrl = '';

function getCatalogRouteParamsFromUrl() {
  const params = new URLSearchParams(window.location.search);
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
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtmlText(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function loadPublicCatalogShareRpc({ agencyId = null, catalogId = null, agentId = null, slug = null }) {
  if (!window.sbClient) throw new Error('Client Supabase non inizializzato.');

  let resolvedCatalogId = catalogId && isUuid(catalogId) ? catalogId.trim() : null;
  let resolvedSlug = slug ? String(slug).trim() : null;
  if (!resolvedSlug && catalogId && !isUuid(catalogId)) {
    resolvedSlug = String(catalogId).trim();
  }
  const resolvedAgencyId = agencyId && isUuid(agencyId) ? agencyId.trim() : null;
  const resolvedAgentId = agentId && isUuid(agentId) ? agentId.trim() : null;

  const { data, error } = await window.sbClient.rpc('get_public_catalog_share', {
    p_agency_id: resolvedAgencyId,
    p_catalog_id: resolvedCatalogId,
    p_agent_id: resolvedAgentId,
    p_slug: resolvedSlug
  });

  if (error) {
    throw new Error(mapSupabaseErrorToItalian(error));
  }
  if (!data) {
    return null;
  }

  window.publicCatalogState = {
    agency: data.agency || null,
    catalog: data.catalog || null,
    products: Array.isArray(data.products) ? data.products : [],
    agent: data.agent || null
  };

  return window.publicCatalogState;
}

async function loadPublicProductByRpc(productId) {
  if (!window.sbClient) throw new Error('Client Supabase non inizializzato.');
  const cleanId = String(productId || '').trim();
  if (!isUuid(cleanId)) {
    throw new Error('Identificativo prodotto non valido.');
  }

  const { data, error } = await window.sbClient.rpc('get_public_product', {
    p_product_id: cleanId
  });

  if (error) {
    throw new Error(mapSupabaseErrorToItalian(error));
  }
  return data || null;
}

async function submitProductCopyOrder({
  agencyId,
  productId,
  quantity,
  customerName,
  customerContact = '',
  notes = '',
  agentId = null
}) {
  if (!window.sbClient) throw new Error('Client Supabase non inizializzato.');

  const cleanQty = Number(quantity || 0);
  const cleanCustomer = String(customerName || '').trim();

  if (!agencyId || !productId) {
    throw new Error('Dati del prodotto o dell’agenzia non validi.');
  }
  if (!Number.isFinite(cleanQty) || cleanQty < 1) {
    throw new Error('Inserisci una quantità valida (almeno 1 copia).');
  }
  if (!cleanCustomer) {
    throw new Error('Inserisci il nominativo o riferimento per la richiesta.');
  }

  const authUser = window.currentAuthContext?.user || null;
  const authProfile = window.currentAuthContext?.profile || null;
  const resolvedAgentId = authProfile?.role === 'agent'
    ? authUser.id
    : (agentId && isUuid(agentId) ? agentId.trim() : (publicShareAgentId && isUuid(publicShareAgentId) ? publicShareAgentId.trim() : null));

  if (isPublicShareMode && !authUser) {
    const { data: reqId, error: rpcErr } = await window.sbClient.rpc('submit_public_copy_request', {
      p_product_id: productId,
      p_quantity: Math.floor(cleanQty),
      p_customer_name: cleanCustomer,
      p_customer_contact: String(customerContact || '').trim() || '',
      p_notes: String(notes || '').trim() || null,
      p_agent_id: resolvedAgentId
    });

    if (rpcErr) {
      throw new Error(mapSupabaseErrorToItalian(rpcErr));
    }
    return { id: reqId, public_copy_request: true };
  }

  const payload = {
    agency_id: agencyId,
    product_id: productId,
    agent_id: resolvedAgentId,
    quantity: Math.floor(cleanQty),
    customer_name: cleanCustomer,
    customer_contact: String(customerContact || '').trim() || null,
    notes: String(notes || '').trim() || null,
    status: 'new'
  };

  const { data, error } = await window.sbClient
    .from('orders')
    .insert(payload)
    .select('*')
    .single();

  if (error) {
    throw new Error(mapSupabaseErrorToItalian(error));
  }

  return data;
}

function openPublicWelcomeScreen({ agencyName, catalogName, agent }) {
  document.documentElement.classList.remove('is-public-share-boot');
  document.getElementById('view-auth')?.classList.add('hidden');
  document.getElementById('view-backend')?.classList.add('hidden');
  document.getElementById('view-catalog')?.classList.add('hidden');

  const welcome = document.getElementById('view-public-welcome');
  if (!welcome) {
    openCatalogScreen();
    return;
  }

  const displayAgentName = agent?.full_name || agent?.name || agencyName || 'Referente Catalogo';
  const initials = displayAgentName
    .split(' ')
    .filter(Boolean)
    .map(s => s[0])
    .slice(0, 2)
    .join('')
    .toUpperCase() || 'EC';
  const avatarUrl = agent?.avatar_url || '';

  const avatarImg = document.getElementById('pub-welcome-avatar-img');
  const avatarInit = document.getElementById('pub-welcome-avatar-initials');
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

  const nameEl = document.getElementById('pub-welcome-agent-name');
  const agencyEl = document.getElementById('pub-welcome-agency-name');
  const catEl = document.getElementById('pub-welcome-catalog-name');

  if (nameEl) nameEl.textContent = agent ? (agent.full_name || agent.name || 'Agente') : (agencyName || 'Catalogo Condiviso');
  if (agencyEl) agencyEl.textContent = agencyName || '';
  if (catEl) catEl.textContent = catalogName || 'Catalogo Editoriale';

  welcome.classList.remove('hidden');
  if (window.lucide?.createIcons) window.lucide.createIcons();
}

function enterCatalogFromWelcome() {
  document.getElementById('view-public-welcome')?.classList.add('hidden');
  openCatalogScreen();
  if (isPublicShareMode) {
    document.getElementById('cat-logout-btn')?.classList.add('hidden');
    document.getElementById('cat-admin-preview-bar')?.classList.add('hidden');
  }
}

function getActiveCatalogAgent() {
  const ag = getCurrentAgency();
  if (appState.session && appState.session.role === 'agent') {
    return ag.agents.find(a => a.id === appState.session.agentId) || null;
  }
  if (window.publicCatalogState?.agent) {
    return window.publicCatalogState.agent;
  }
  return null;
}

function getEffectivePerimeterAgent() {
  const ag = getCurrentAgency();
  if (appState.session && appState.session.role === 'agent') {
    return ag.agents.find(a => a.id === appState.session.agentId) || null;
  }
  if (isPublicShareMode && window.publicCatalogState?.agent) {
    const pubAg = window.publicCatalogState.agent;
    const perim = pubAg.perimeter || {};
    const rawSectors = Array.isArray(pubAg.sectors)
      ? pubAg.sectors
      : (Array.isArray(perim.sectors) ? perim.sectors : []);

    return {
      ...pubAg,
      assignedBrandIds: pubAg.assignedBrandIds || pubAg.brand_ids || perim.brand_ids || [],
      brands: pubAg.brands || perim.brands || [],
      categories: pubAg.categories || Array.from(new Set(rawSectors.map(s => s.sector_key).filter(v => v && v !== '*'))),
      categoryKeys: pubAg.categoryKeys || Array.from(new Set(rawSectors.map(s => s.category_key).filter(Boolean)))
    };
  }
  return null;
}

function getScopedCatalogsForCurrentUser(ag) {
  const allCats = ag.catalogs || [];
  if (appState.session?.role !== 'agent') return allCats;

  const agent = getActiveCatalogAgent();
  const assignedIds = agent?.assignedCatalogIds || [];
  if (!assignedIds.length) {
    return [];
  }
  const allowedSet = new Set(assignedIds);
  return allCats.filter(c => allowedSet.has(c.id));
}

function getScopedProductsForCurrentUser(ag, cat) {
  if (!cat) return [];
  const rawProds = cat.products || [];
  const agent = getEffectivePerimeterAgent();
  if (!agent) return rawProds;

  const brandIdSet = new Set((agent.assignedBrandIds || []).map(id => String(id).trim()).filter(Boolean));
  const brandNameSet = new Set((agent.brands || []).map(b => String(b).trim().toLowerCase()).filter(Boolean));
  const sectorSet = new Set((agent.categories || []).map(s => String(s).trim().toLowerCase()).filter(v => v && v !== '*'));
  const typeSet = new Set((agent.categoryKeys || []).map(k => String(k).trim().toLowerCase()).filter(Boolean));

  const hasBrandRule = brandIdSet.size > 0 || brandNameSet.size > 0;
  const hasSectorRule = sectorSet.size > 0;
  const hasTypeRule = typeSet.size > 0;

  if (!hasBrandRule && !hasSectorRule && !hasTypeRule) {
    return rawProds;
  }

  return rawProds.filter(p => {
    const prodBrandId = p.brandId ? String(p.brandId).trim() : '';
    const prodBrandName = String(p.brand || '').trim().toLowerCase();
    const prodSector = String(p.sectorCategory || '').trim().toLowerCase();
    const prodType = String(p.productType || '').trim().toLowerCase();

    if (hasBrandRule) {
      const okBrand =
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
  const ag = getCurrentAgency();
  const isAgent = appState.session?.role === 'agent';
  const visibleCatalogs = getScopedCatalogsForCurrentUser(ag);

  if (isAgent) {
    if (visibleCatalogs.length && !visibleCatalogs.some(c => c.id === ag.activeCatalogId)) {
      ag.activeCatalogId = visibleCatalogs[0].id;
    } else if (!visibleCatalogs.length) {
      ag.activeCatalogId = null;
    }
  }

  document.getElementById('view-auth')?.classList.add('hidden');
  document.getElementById('view-backend')?.classList.add('hidden');
  document.getElementById('view-public-welcome')?.classList.add('hidden');
  document.getElementById('view-catalog')?.classList.remove('hidden');

  const previewBar = document.getElementById('cat-admin-preview-bar');
  previewBar?.classList.toggle('hidden', !isAdminCatalogPreview || isPublicShareMode || isAgent);
  const prevName = document.getElementById('cat-preview-agency-name');
  if (prevName) prevName.textContent = ag.name;

  const switcher = document.getElementById('cat-catalog-switcher');
  if (switcher) {
    switcher.innerHTML = visibleCatalogs
      .map(c => '<option value="' + escapeHtmlAttr(c.id) + '" ' + (c.id === ag.activeCatalogId ? 'selected' : '') + '>' + escapeHtmlText(c.name) + '</option>')
      .join('');
    switcher.classList.toggle('hidden', visibleCatalogs.length <= 1);
  }

  const activeAgent = getActiveCatalogAgent();
  document.getElementById('cat-header-title').textContent = ag.name;
  document.getElementById('cat-header-subtitle').textContent = activeAgent
    ? 'Catalogo • Agente: ' + (activeAgent.full_name || activeAgent.name)
    : 'Catalogo';

  const logoutBtn = document.getElementById('cat-logout-btn');
  if (logoutBtn) logoutBtn.classList.toggle('hidden', isPublicShareMode || !appState.session);

  populateCatalogFilters();
  renderCatalogProducts();
  updateAgentBanner();
  if (window.lucide?.createIcons) window.lucide.createIcons();
}

function switchCatalogViewActiveCatalog(catId) {
  const ag = getCurrentAgency();
  ag.activeCatalogId = catId;
  catalogSelectedSector = 'Tutti';
  catalogSelectedType = 'Tutte';
  catalogSelectedBrand = 'Tutti';
  populateCatalogFilters();
  renderCatalogProducts();
}

function bindPillGroupClicks(containerId, onSelect) {
  const container = document.getElementById(containerId);
  if (!container) return;
  container.onclick = function (evt) {
    const btn = evt.target.closest('button[data-pill-value]');
    if (!btn) return;
    onSelect(btn.getAttribute('data-pill-value') || '');
  };
}

function populateCatalogFilters() {
  const ag = getCurrentAgency();
  const cat = getActiveCatalog(ag);
  const products = getScopedProductsForCurrentUser(ag, cat);
  const agent = getEffectivePerimeterAgent();

  let allowedSectors = [...new Set(products.map(p => p.sectorCategory).filter(Boolean))];
  let allowedTypes = [...new Set(products.map(p => p.productType).filter(Boolean))];
  let allowedBrands = [...new Set(products.map(p => p.brand).filter(Boolean))];

  if (agent) {
    const agentSectors = (agent.categories || []).filter(v => v && v !== '*');
    const agentTypes = (agent.categoryKeys || []).filter(Boolean);
    const agentBrands = (agent.brands || []).filter(Boolean);

    if (agentSectors.length) {
      const secSet = new Set(agentSectors.map(s => s.trim().toLowerCase()));
      allowedSectors = allowedSectors.filter(s => secSet.has(s.trim().toLowerCase()));
    }
    if (agentTypes.length) {
      const typeSet = new Set(agentTypes.map(t => t.trim().toLowerCase()));
      allowedTypes = allowedTypes.filter(t => typeSet.has(t
