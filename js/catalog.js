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
  const initials = displayAgentName.split(' ').map(s => s[0]).slice(0, 2).join('').toUpperCase() || 'EC';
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
  if (appState.session?.role !== 'agent') return rawProds;

  const agent = getActiveCatalogAgent();
  if (!agent) return [];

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
    switcher.innerHTML = visibleCatalogs.map(c => `<option value="${c.id}" ${c.id === ag.activeCatalogId ? 'selected' : ''}>${c.name}</option>`).join('');
    switcher.classList.toggle('hidden', visibleCatalogs.length <= 1);
  }

  const activeAgent = getActiveCatalogAgent();
  document.getElementById('cat-header-title').textContent = ag.name;
  document.getElementById('cat-header-subtitle').textContent = activeAgent
    ? `Catalogo • Agente: ${activeAgent.full_name || activeAgent.name}`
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

ffunction populateCatalogFilters() {
  const ag = getCurrentAgency();
  const cat = getActiveCatalog(ag);
  const products = getScopedProductsForCurrentUser(ag, cat);
  const isAgent = appState.session?.role === 'agent';
  const agent = isAgent ? getActiveCatalogAgent() : null;

  let allowedSectors = [...new Set(products.map(p => p.sectorCategory).filter(Boolean))];
  let allowedTypes = [...new Set(products.map(p => p.productType).filter(Boolean))];
  let allowedBrands = [...new Set(products.map(p => p.brand).filter(Boolean))];

  if (isAgent && agent) {
    const agentSectors = (agent.categories || []).filter(v => v && v !== '*');
    const agentTypes = (agent.categoryKeys || []).filter(Boolean);
    const agentBrands = (agent.brands || []).filter(Boolean);

    if (agentSectors.length) {
      const secSet = new Set(agentSectors.map(s => s.toLowerCase()));
      allowedSectors = allowedSectors.filter(s => secSet.has(s.toLowerCase()));
    }
    if (agentTypes.length) {
      const typeSet = new Set(agentTypes.map(t => t.toLowerCase()));
      allowedTypes = allowedTypes.filter(t => typeSet.has(t.toLowerCase()));
    }
    if (agentBrands.length) {
      const brandSet = new Set(agentBrands.map(b => b.toLowerCase()));
      allowedBrands = allowedBrands.filter(b => brandSet.has(b.toLowerCase()));
    }
  }

  const sectors = allowedSectors.length > 1 ? ['Tutti', ...allowedSectors] : allowedSectors;
  const types = allowedTypes.length > 1 ? ['Tutte', ...allowedTypes] : allowedTypes;
  const brands = allowedBrands.length > 1 ? ['Tutti', ...allowedBrands] : allowedBrands;

  if (!sectors.includes(catalogSelectedSector)) {
    catalogSelectedSector = sectors[0] || 'Tutti';
  }
  if (!types.includes(catalogSelectedType)) {
    catalogSelectedType = types[0] || 'Tutte';
  }
  if (!brands.includes(catalogSelectedBrand)) {
    catalogSelectedBrand = brands[0] || 'Tutti';
  }

  document.getElementById('cat-sector-pills').innerHTML = sectors.map(s => `
    <button type="button" onclick="selectCatalogSector('${s.replace(/'/g, "\\'")}')" class="px-3 py-1 rounded-full text-xs font-bold shrink-0 transition ${catalogSelectedSector === s ? 'bg-ios-blue text-white' : 'bg-white border border-ios-hairline text-ios-ink'}">${s}</button>
  `).join('');

  document.getElementById('cat-type-pills').innerHTML = types.map(t => `
    <button type="button" onclick="selectCatalogType('${t.replace(/'/g, "\\'")}')" class="px-3 py-1 rounded-full text-[11px] font-bold shrink-0 transition ${catalogSelectedType === t ? 'bg-ios-orange text-white' : 'bg-amber-50 border border-amber-200 text-amber-900'}">${t}</button>
  `).join('');

  document.getElementById('cat-brand-pills').innerHTML = brands.map(b => `
    <button type="button" onclick="selectCatalogBrand('${b.replace(/'/g, "\\'")}')" class="px-3 py-1 rounded-full text-[11px] font-bold shrink-0 transition ${catalogSelectedBrand === b ? 'bg-ios-ink text-white' : 'bg-ios-bg text-ios-muted'}">${b}</button>
  `).join('');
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
  const ag = getCurrentAgency();
  const agent = getActiveCatalogAgent() || ag.agents[0];
  document.getElementById('cat-agent-banner-name').textContent = agent ? (agent.full_name || agent.name) : ag.name;
  document.getElementById('cat-agent-banner-meta').textContent = `Contatto diretto: ${ag.ordersEmail || ag.adminEmail || ''}`;
}

function canOrderProduct(ag, prod) {
  if (!prod) return false;
  if (isPublicShareMode && !appState.session) {
    return Boolean(prod.allowPublicCopies);
  }
  return isProductTypeOrderable(ag, prod.productType) || Boolean(prod.allowPublicCopies);
}

function renderCatalogProducts() {
  const ag = getCurrentAgency();
  const isAgent = appState.session?.role === 'agent';
  const visibleCatalogs = getScopedCatalogsForCurrentUser(ag);
  const grid = document.getElementById('cat-products-grid');

  if (isAgent && !visibleCatalogs.length) {
    document.getElementById('cat-results-count').textContent = '0 titoli';
    grid.innerHTML = '<div class="col-span-full bg-white rounded-3xl border border-ios-sep p-6 text-center text-xs text-ios-muted">Nessun catalogo o perimetro ancora assegnato al tuo account agente. Contatta l’agenzia.</div>';
    return;
  }

  const cat = getActiveCatalog(ag);
  const q = (document.getElementById('cat-search-input')?.value || '').trim().toLowerCase();

  const products = getScopedProductsForCurrentUser(ag, cat).filter(p => {
    if (catalogSelectedSector !== 'Tutti' && p.sectorCategory !== catalogSelectedSector) return false;
    if (catalogSelectedType !== 'Tutte' && p.productType !== catalogSelectedType) return false;
    if (catalogSelectedBrand !== 'Tutti' && p.brand !== catalogSelectedBrand) return false;
    if (q && !(`${p.title} ${p.isbn} ${p.authors} ${p.brand} ${p.classes} ${p.sectorCategory} ${p.productType}`.toLowerCase().includes(q))) return false;
    return true;
  });

  document.getElementById('cat-results-count').textContent = `${products.length} titoli disponibili`;

  if (!products.length) {
    grid.innerHTML = `<div class="col-span-full bg-white rounded-3xl border border-ios-sep p-6 text-center text-xs text-ios-muted">${isAgent ? 'Nessun testo disponibile nel tuo perimetro assegnato.' : 'Nessun testo corrisponde ai filtri selezionati.'}</div>`;
    return;
  }

  grid.innerHTML = products.map(p => {
    const orderable = canOrderProduct(ag, p);
    return `
      <article onclick="openProductDetail('${p.id}')" class="cursor-pointer bg-white rounded-3xl border border-ios-sep p-3.5 flex gap-3 hover:border-ios-blue transition shadow-2xs">
        <img src="${(p.covers && p.covers[0]) || 'https://placehold.co/240x320/E5E5EA/636366?text=Libro'}" alt="${p.title}" class="w-20 h-28 object-cover rounded-2xl book-shadow shrink-0" />
        <div class="min-w-0 flex-1 flex flex-col justify-between">
          <div>
            <div class="flex flex-wrap items-center gap-1">
              <span class="text-[10px] font-extrabold bg-blue-50 text-ios-blue px-2 py-0.5 rounded-full">${p.brand || 'Editore'}</span>
              <span class="text-[10px] font-bold bg-ios-bg text-ios-ink px-2 py-0.5 rounded-full">${p.sectorCategory || ''}</span>
              <span class="text-[10px] font-bold bg-amber-50 text-amber-900 px-2 py-0.5 rounded-full">${p.productType || ''}</span>
            </div>
            <h3 class="text-sm font-black text-ios-ink leading-snug line-clamp-2 mt-1">${p.title}</h3>
            <p class="text-[11px] text-ios-muted truncate mt-0.5">${p.authors || ''}</p>
          </div>
          <div class="flex items-center justify-between pt-1.5 border-t border-ios-sep">
            <span class="text-[10px] font-mono text-ios-muted">${p.isbn || ''}</span>
            ${orderable
              ? `<button type="button" onclick="event.stopPropagation();openDirectOrderForProduct('${p.id}')" class="text-[10px] font-extrabold text-white bg-ios-orange hover:opacity-95 px-2.5 py-1 rounded-full">Ordina</button>`
              : ''}
          </div>
        </div>
      </article>
    `;
  }).join('');
}

function shareFilteredCatalogView() {
  const ag = getCurrentAgency();
  const cat = getActiveCatalog(ag);
  const agent = getActiveCatalogAgent();
  const shareUrl = new URL(`${window.location.origin}${window.location.pathname}`);
  if (cat?.publicSlug) {
    shareUrl.searchParams.set('slug', cat.publicSlug);
  } else if (cat?.id) {
    shareUrl.searchParams.set('catalog', cat.id);
  } else if (ag?.id) {
    shareUrl.searchParams.set('agency', ag.id);
  }
  if (agent?.id) {
    shareUrl.searchParams.set('agent', agent.id);
  }

  shareAndTrackCatalog({
    agencyId: ag.id,
    catalogId: cat ? cat.id : null,
    agentId: agent ? agent.id : null,
    title: cat ? `${ag.name} – ${cat.name}` : ag.name,
    url: shareUrl.toString()
  });
}

function openProductDetail(prodId) {
  const ag = getCurrentAgency();
  const cat = getActiveCatalog(ag);
  const scopedList = getScopedProductsForCurrentUser(ag, cat);
  const prod = scopedList.find(p => p.id === prodId) || (cat ? cat.products.find(p => p.id === prodId) : null);
  if (!prod) return;

  activeDetailProductId = prod.id;
  activeDetailSlideIdx = 0;

  document.getElementById('detail-brand-badge').textContent = prod.brand || 'Editore';
  document.getElementById('detail-sector-badge').textContent = prod.sectorCategory || 'Primaria';
  document.getElementById('detail-type-badge').textContent = prod.productType || 'Scolastica';
  document.getElementById('detail-classes-badge').textContent = prod.classes || 'Tutte le classi';
  document.getElementById('detail-title').textContent = prod.title;
  document.getElementById('detail-authors').textContent = prod.authors || '';
  document.getElementById('detail-isbn').textContent = prod.isbn || '—';
  document.getElementById('detail-description').textContent = prod.description || '';

  const orderable = canOrderProduct(ag, prod);
  document.getElementById('detail-order-cta-box').classList.toggle('hidden', !orderable);

  const agent = getActiveCatalogAgent() || ag.agents[0];
  document.getElementById('detail-agent-name').textContent = agent ? (agent.full_name || agent.name) : ag.name;

  buildDetailCarousel(prod);
  renderDetailStars();
  document.getElementById('product-detail-overlay').classList.remove('hidden');
  if (window.lucide?.createIcons) window.lucide.createIcons();
}

function openDirectOrderForProduct(prodId) {
  activeDetailProductId = prodId;
  openOrderRequestModal();
}

function closeProductDetail() {
  document.getElementById('product-detail-overlay').classList.add('hidden');
}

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

function goDetailSlide(idx) {
  const ag = getCurrentAgency();
  const cat = getActiveCatalog(ag);
  const prod = cat ? cat.products.find(p => p.id === activeDetailProductId) : null;
  if (!prod) return;
  activeDetailSlideIdx = idx;
  buildDetailCarousel(prod);
}

function copyDetailIsbn() {
  const isbn = document.getElementById('detail-isbn').textContent;
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(isbn).catch(() => {});
  }
  showToast('ISBN copiato: ' + isbn);
}

function shareSingleProduct() {
  const ag = getCurrentAgency();
  const cat = getActiveCatalog(ag);
  const prod = cat ? cat.products.find(p => p.id === activeDetailProductId) : null;
  const agent = getActiveCatalogAgent();
  const title = document.getElementById('detail-title').textContent;

  const shareUrl = new URL(`${window.location.origin}${window.location.pathname}`);
  if (prod?.id) shareUrl.searchParams.set('product', prod.id);
  if (cat?.id && isUuid(cat.id)) shareUrl.searchParams.set('catalog', cat.id);
  if (agent?.id) shareUrl.searchParams.set('agent', agent.id);

  shareAndTrackProduct({
    agencyId: ag.id,
    catalogId: cat ? cat.id : null,
    productId: prod ? prod.id : activeDetailProductId,
    agentId: agent ? agent.id : null,
    title,
    url: shareUrl.toString()
  });
}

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

function openOrderRequestModal() {
  const ag = getCurrentAgency();
  const cat = getActiveCatalog(ag);
  const prod = cat ? cat.products.find(p => p.id === activeDetailProductId) : null;
  if (!prod || !canOrderProduct(ag, prod)) return;
  pendingOrderPhotoDataUrl = '';
  document.getElementById('order-modal-cover').src = (prod.covers && prod.covers[0]) || '';
  document.getElementById('order-modal-title').textContent = prod.title;
  document.getElementById('order-modal-isbn').textContent = 'ISBN: ' + (prod.isbn || '—');
  document.getElementById('order-qty').value = 1;
  document.getElementById('order-school').value = '';
  document.getElementById('modal-order-request').classList.remove('hidden');
  if (window.lucide?.createIcons) window.lucide.createIcons();
}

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

async function submitOrderRequest(e) {
  e.preventDefault();
  const ag = getCurrentAgency();
  const cat = getActiveCatalog(ag);
  const prod = cat ? cat.products.find(p => p.id === activeDetailProductId) : null;
  if (!prod || !ag.id) return;

  const qty = Number(document.getElementById('order-qty').value || 1);
  const teacher = document.getElementById('order-teacher').value.trim();
  const school = document.getElementById('order-school').value.trim();
  const comune = document.getElementById('order-comune').value.trim();
  const extraNotes = document.getElementById('order-notes')?.value?.trim() || '';
  const agent = getActiveCatalogAgent();

  try {
    await submitProductCopyOrder({
      agencyId: ag.id,
      productId: prod.id,
      quantity: qty,
      customerName: teacher,
      customerContact: `${school} (${comune})`,
      notes: JSON.stringify({ school, comune, notes: extraNotes, photo: pendingOrderPhotoDataUrl || '' }),
      agentId: agent?.id || publicShareAgentId || null
    });

    if (appState.session && appState.session.role !== 'agent') {
      await syncWorkspaceIntoAppState();
    }
    closeModal('modal-order-request');
    showToast('Richiesta inviata e salvata su Supabase!');
  } catch (err) {
    showToast(err.message || 'Errore durante l’invio della richiesta');
  }
}

function openAgentContactModal(withBookContext) {
  const ag = getCurrentAgency();
  const agent = getActiveCatalogAgent() || ag.agents[0];
  const name = agent ? (agent.full_name || agent.name) : ag.name;
  const phone = agent ? agent.phone : (ag.phone || '');
  const wa = agent ? agent.whatsapp : '';
  const email = agent?.email || ag.ordersEmail || ag.adminEmail;

  document.getElementById('contact-agent-name').textContent = name;
  document.getElementById('contact-agent-zones').textContent = 'Referente catalogo';

  const bookTitle = withBookContext ? document.getElementById('detail-title').textContent : '';
  const msg = encodeURIComponent(bookTitle ? `Buongiorno, vorrei informazioni sul testo "${bookTitle}".` : `Buongiorno, vorrei informazioni sul catalogo ${ag.name}.`);

  const actions = [];
  if (phone) {
    actions.push(`<button type="button" onclick="trackAgencyPhoneContact({ agencyId: '${ag.id}', agentId: ${agent?.id ? `'${agent.id}'` : 'null'}, phoneNumber: '${phone}' })" class="w-full py-3 rounded-2xl bg-ios-blue text-white font-extrabold text-xs text-center">Chiama (${phone})</button>`);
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

window.getCatalogRouteParamsFromUrl = getCatalogRouteParamsFromUrl;
window.loadPublicCatalogShareRpc = loadPublicCatalogShareRpc;
window.loadPublicProductByRpc = loadPublicProductByRpc;
window.submitProductCopyOrder = submitProductCopyOrder;
window.openPublicWelcomeScreen = openPublicWelcomeScreen;
window.enterCatalogFromWelcome = enterCatalogFromWelcome;
window.openCatalogFromBackend = openCatalogFromBackend;
window.returnToBackendFromPreview = returnToBackendFromPreview;
window.openCatalogScreen = openCatalogScreen;
window.switchCatalogViewActiveCatalog = switchCatalogViewActiveCatalog;
window.selectCatalogSector = selectCatalogSector;
window.selectCatalogType = selectCatalogType;
window.selectCatalogBrand = selectCatalogBrand;
window.renderCatalogProducts = renderCatalogProducts;
window.shareFilteredCatalogView = shareFilteredCatalogView;
window.openProductDetail = openProductDetail;
window.openDirectOrderForProduct = openDirectOrderForProduct;
window.closeProductDetail = closeProductDetail;
window.stepDetailCarousel = stepDetailCarousel;
window.goDetailSlide = goDetailSlide;
window.copyDetailIsbn = copyDetailIsbn;
window.shareSingleProduct = shareSingleProduct;
window.rateActiveProduct = rateActiveProduct;
window.openOrderRequestModal = openOrderRequestModal;
window.handleOrderPhotoSelect = handleOrderPhotoSelect;
window.submitOrderRequest = submitOrderRequest;
window.openAgentContactModal = openAgentContactModal;
