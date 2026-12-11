// ============================================================================
// BACKEND AGENZIA & MAGAZZINO (CATALOGHI, PRODOTTI, MARCHI, TEAM, ORDINI, CSV)
// Dipendenze: js/supabase-client.js, js/auth.js (window.currentAuthContext)
// ============================================================================

window.agencyWorkspaceState = {
  agency: null,
  brands: [],
  catalogs: [],
  products: [],
  teamProfiles: [],
  agentCatalogs: [],
  agentBrands: [],
  agentSectors: [],
  orders: [],
  publicCopyRequests: []
};

let backendActiveTab = 'catalog';
let editorProductCovers = [];
let editorCarouselIndex = 0;
let touchDragProductId = null;
let activeCsvMode = 'products';
let pendingAgentAvatarDataUrl = '';

function getCurrentAgencyIdOrThrow() {
  const agencyId = window.currentAuthContext?.profile?.agency_id;
  if (!agencyId) {
    throw new Error('Nessuna agenzia associata alla sessione corrente.');
  }
  return agencyId;
}

function assertBackendAuthorized() {
  if (!appState.session || appState.session.role === 'agent') {
    throw new Error('Accesso al Back-End non consentito.');
  }
}

function slugifyBrandName(name) {
  return String(name || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '') || 'marchio';
}

async function loadAgencyWorkspaceData() {
  if (!window.sbClient) throw new Error('Client Supabase non inizializzato.');
  const agencyId = getCurrentAgencyIdOrThrow();

  const [
    resAgency,
    resBrands,
    resCatalogs,
    resProducts,
    resTeam,
    resAgentCatalogs,
    resAgentBrands,
    resAgentSectors,
    resOrders,
    resCopyRequests
  ] = await Promise.all([
    window.sbClient.from('agencies').select('*').eq('id', agencyId).single(),
    window.sbClient.from('agency_brands').select('*').eq('agency_id', agencyId).order('sort_order', { ascending: true }).order('name', { ascending: true }),
    window.sbClient.from('catalogs').select('*').eq('agency_id', agencyId).order('sort_order', { ascending: true }).order('created_at', { ascending: false }),
    window.sbClient.from('products').select('*').eq('agency_id', agencyId).order('sort_order', { ascending: true }),
    window.sbClient.from('profiles').select('*').eq('agency_id', agencyId).order('created_at', { ascending: false }),
    window.sbClient.from('agent_catalogs').select('*').eq('agency_id', agencyId),
    window.sbClient.from('agent_brands').select('*').eq('agency_id', agencyId),
    window.sbClient.from('agent_sectors').select('*').eq('agency_id', agencyId),
    window.sbClient.from('orders').select('*').eq('agency_id', agencyId).order('created_at', { ascending: false }),
    window.sbClient.from('public_copy_requests').select('*').eq('agency_id', agencyId).order('created_at', { ascending: false })
  ]);

  const firstErr =
    resAgency.error ||
    resBrands.error ||
    resCatalogs.error ||
    resProducts.error ||
    resTeam.error ||
    resAgentCatalogs.error ||
    resAgentBrands.error ||
    resAgentSectors.error ||
    resOrders.error ||
    resCopyRequests.error;

  if (firstErr) {
    throw new Error(mapSupabaseErrorToItalian(firstErr));
  }

  window.agencyWorkspaceState = {
    agency: resAgency.data || null,
    brands: resBrands.data || [],
    catalogs: resCatalogs.data || [],
    products: resProducts.data || [],
    teamProfiles: resTeam.data || [],
    agentCatalogs: resAgentCatalogs.data || [],
    agentBrands: resAgentBrands.data || [],
    agentSectors: resAgentSectors.data || [],
    orders: resOrders.data || [],
    publicCopyRequests: resCopyRequests.data || []
  };

  if (window.currentAuthContext && resAgency.data) {
    window.currentAuthContext.agency = resAgency.data;
  }

  return window.agencyWorkspaceState;
}

// ============================================================================
// 1. IMPOSTAZIONI AGENZIA & MARCHI EX NOVO (public.agency_brands)
// ============================================================================
async function updateAgencySettings(patch) {
  if (!window.sbClient) throw new Error('Client Supabase non inizializzato.');
  const agencyId = getCurrentAgencyIdOrThrow();

  const { data, error } = await window.sbClient
    .from('agencies')
    .update(patch)
    .eq('id', agencyId)
    .select('*')
    .single();

  if (error) throw new Error(mapSupabaseErrorToItalian(error));

  window.agencyWorkspaceState.agency = data;
  if (window.currentAuthContext) window.currentAuthContext.agency = data;
  return data;
}

async function createAgencyBrandRecord({ name, sortOrder = null, isActive = true }) {
  if (!window.sbClient) throw new Error('Client Supabase non inizializzato.');
  const agencyId = getCurrentAgencyIdOrThrow();
  const cleanName = String(name || '').trim();
  if (!cleanName) throw new Error('Inserisci il nome del marchio.');

  const currentBrands = window.agencyWorkspaceState.brands || [];
  const nextSort = typeof sortOrder === 'number' ? sortOrder : currentBrands.length;

  const { data, error } = await window.sbClient
    .from('agency_brands')
    .insert({
      agency_id: agencyId,
      name: cleanName,
      slug: slugifyBrandName(cleanName),
      sort_order: nextSort,
      is_active: Boolean(isActive)
    })
    .select('*')
    .single();

  if (error) throw new Error(mapSupabaseErrorToItalian(error));
  await loadAgencyWorkspaceData();
  return data;
}

async function updateAgencyBrandRecord(brandId, patch) {
  if (!window.sbClient) throw new Error('Client Supabase non inizializzato.');
  const agencyId = getCurrentAgencyIdOrThrow();
  const cleanPatch = {};
  if (typeof patch.name === 'string') {
    cleanPatch.name = patch.name.trim();
    cleanPatch.slug = slugifyBrandName(cleanPatch.name);
  }
  if (typeof patch.sort_order === 'number') cleanPatch.sort_order = patch.sort_order;
  if (typeof patch.is_active === 'boolean') cleanPatch.is_active = patch.is_active;

  const { data, error } = await window.sbClient
    .from('agency_brands')
    .update(cleanPatch)
    .eq('id', brandId)
    .eq('agency_id', agencyId)
    .select('*')
    .single();

  if (error) throw new Error(mapSupabaseErrorToItalian(error));
  await loadAgencyWorkspaceData();
  return data;
}

async function deleteAgencyBrandRecord(brandId) {
  if (!window.sbClient) throw new Error('Client Supabase non inizializzato.');
  const agencyId = getCurrentAgencyIdOrThrow();
  const { error } = await window.sbClient
    .from('agency_brands')
    .delete()
    .eq('id', brandId)
    .eq('agency_id', agencyId);

  if (error) throw new Error(mapSupabaseErrorToItalian(error));
  await loadAgencyWorkspaceData();
  return true;
}

function getAgencyAllBrands(ag) {
  const agency = ag || getCurrentAgency();
  return Array.isArray(agency.brands) ? agency.brands : [];
}

async function addAgencyBrand(e) {
  e.preventDefault();
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
  const input = document.getElementById('be-new-brand-input');
  const val = (input?.value || '').trim();
  if (!val) return;

  try {
    await createAgencyBrandRecord({ name: val });
    await syncWorkspaceIntoAppState();
    if (input) input.value = '';
    renderBackendBrandsList();
    showToast(`Marchio "${val}" salvato su Supabase`);
  } catch (err) {
    showToast(err.message || 'Errore creazione marchio');
  }
}

async function renameAgencyBrandUi(brandId, oldName) {
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
  const updated = prompt('Modifica nome marchio:', oldName);
  if (!updated || !updated.trim() || updated.trim() === oldName) return;
  try {
    await updateAgencyBrandRecord(brandId, { name: updated.trim() });
    await syncWorkspaceIntoAppState();
    renderBackendCatalogTab();
    showToast('Marchio aggiornato');
  } catch (err) {
    showToast(err.message || 'Errore aggiornamento marchio');
  }
}

async function removeAgencyBrandUi(brandId, brandName) {
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
  try {
    await deleteAgencyBrandRecord(brandId);
    await syncWorkspaceIntoAppState();
    renderBackendCatalogTab();
    showToast(`Marchio "${brandName}" eliminato`);
  } catch (err) {
    showToast(err.message || 'Errore eliminazione marchio');
  }
}

function renderBackendBrandsList() {
  const container = document.getElementById('be-brands-list');
  if (!container) return;
  const brands = getAgencyAllBrands(getCurrentAgency());
  if (!brands.length) {
    container.innerHTML = '<div class="text-[11px] text-ios-muted">Nessun marchio ancora registrato. Creane uno qui sopra.</div>';
    return;
  }
  container.innerHTML = brands.map(b => `
    <div class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-extrabold bg-ios-bg text-ios-ink border border-ios-hairline">
      <span>${b.name}</span>
      <button type="button" onclick="renameAgencyBrandUi('${b.id}', '${b.name.replace(/'/g, "\\'")}')" class="text-ios-blue hover:underline" title="Rinomina">✎</button>
      <button type="button" onclick="removeAgencyBrandUi('${b.id}', '${b.name.replace(/'/g, "\\'")}')" class="text-ios-red hover:underline" title="Elimina">×</button>
    </div>
  `).join('');
}

// ============================================================================
// 2. CRUD CATALOGHI (public.catalogs)
// ============================================================================
async function saveCatalogRecord(catalogPayload, catalogId = null) {
  if (!window.sbClient) throw new Error('Client Supabase non inizializzato.');
  const agencyId = getCurrentAgencyIdOrThrow();

  const cleanPayload = {
    agency_id: agencyId,
    title: String(catalogPayload.title || '').trim(),
    sector_category: String(catalogPayload.sector_category || '').trim() || null,
    is_published: Boolean(catalogPayload.is_published ?? true),
    public_slug: catalogPayload.public_slug ?? null,
    sort_order: Number(catalogPayload.sort_order ?? 0)
  };

  if (!cleanPayload.title) {
    throw new Error('Il titolo del catalogo è obbligatorio.');
  }

  if (catalogId) {
    const { data, error } = await window.sbClient
      .from('catalogs')
      .update(cleanPayload)
      .eq('id', catalogId)
      .eq('agency_id', agencyId)
      .select('*')
      .single();

    if (error) throw new Error(mapSupabaseErrorToItalian(error));
    await loadAgencyWorkspaceData();
    return data;
  }

  const maxCatalogs = window.agencyWorkspaceState.agency?.max_catalogs;
  if (typeof maxCatalogs === 'number' && maxCatalogs > 0 && window.agencyWorkspaceState.catalogs.length >= maxCatalogs) {
    throw new Error(`Hai raggiunto il limite massimo di ${maxCatalogs} cataloghi per questa agenzia.`);
  }

  const { data, error } = await window.sbClient
    .from('catalogs')
    .insert(cleanPayload)
    .select('*')
    .single();

  if (error) throw new Error(mapSupabaseErrorToItalian(error));
  await loadAgencyWorkspaceData();
  return data;
}

async function deleteCatalogRecord(catalogId) {
  if (!window.sbClient) throw new Error('Client Supabase non inizializzato.');
  const agencyId = getCurrentAgencyIdOrThrow();

  const { error } = await window.sbClient
    .from('catalogs')
    .delete()
    .eq('id', catalogId)
    .eq('agency_id', agencyId);

  if (error) throw new Error(mapSupabaseErrorToItalian(error));
  await loadAgencyWorkspaceData();
  return true;
}

// ============================================================================
// 3. CRUD PRODOTTI (public.products)
// ============================================================================
async function saveProductRecord(productPayload, productId = null) {
  if (!window.sbClient) throw new Error('Client Supabase non inizializzato.');
  const agencyId = getCurrentAgencyIdOrThrow();

  const imagesArr = Array.isArray(productPayload.images_json)
    ? productPayload.images_json
    : (Array.isArray(productPayload.images) ? productPayload.images : []);

  const metaObj = productPayload.specs && typeof productPayload.specs === 'object'
    ? productPayload.specs
    : {};

  const cleanPayload = {
    agency_id: agencyId,
    catalog_id: productPayload.catalog_id,
    brand_id: productPayload.brand_id || null,
    title: String(productPayload.title || '').trim(),
    description: productPayload.description ?? null,
    product_type: String(productPayload.product_type || '').trim() || null,
    images_json: {
      covers: imagesArr,
      meta: metaObj
    },
    sort_order: Number(productPayload.sort_order ?? 0),
    order_enabled: Boolean(productPayload.order_enabled ?? true),
    allow_public_copies: Boolean(productPayload.allow_public_copies ?? false),
    is_public: Boolean(productPayload.is_public ?? true)
  };

  if (!cleanPayload.catalog_id) throw new Error('Seleziona un catalogo di destinazione per il prodotto.');
  if (!cleanPayload.title) throw new Error('Il titolo del prodotto è obbligatorio.');

  if (productId) {
    const { data, error } = await window.sbClient
      .from('products')
      .update(cleanPayload)
      .eq('id', productId)
      .eq('agency_id', agencyId)
      .select('*')
      .single();

    if (error) throw new Error(mapSupabaseErrorToItalian(error));
    await loadAgencyWorkspaceData();
    return data;
  }

  const { data, error } = await window.sbClient
    .from('products')
    .insert(cleanPayload)
    .select('*')
    .single();

  if (error) throw new Error(mapSupabaseErrorToItalian(error));
  await loadAgencyWorkspaceData();
  return data;
}

async function deleteProductRecord(productId) {
  if (!window.sbClient) throw new Error('Client Supabase non inizializzato.');
  const agencyId = getCurrentAgencyIdOrThrow();

  const { error } = await window.sbClient
    .from('products')
    .delete()
    .eq('id', productId)
    .eq('agency_id', agencyId);

  if (error) throw new Error(mapSupabaseErrorToItalian(error));
  await loadAgencyWorkspaceData();
  return true;
}

// ============================================================================
// 4. EDGE FUNCTION create-staff-user & PROFILI TEAM
// ============================================================================
async function invokeCreateStaffUserEdgeFunction(payload) {
  const sb = typeof window.getSupabaseClient === 'function' ? window.getSupabaseClient() : window.sbClient;
  if (!sb) throw new Error('Client Supabase non inizializzato.');

  const { data, error } = await sb.functions.invoke('create-staff-user', {
    body: payload
  });

  if (error) {
    throw new Error(mapSupabaseErrorToItalian(error));
  }
  if (data && data.error) {
    throw new Error(data.error);
  }
  return data;
}

async function updateTeamMemberProfile(profileId, patch) {
  if (!window.sbClient) throw new Error('Client Supabase non inizializzato.');
  const agencyId = getCurrentAgencyIdOrThrow();

  const allowedPatch = {};
  if (typeof patch.full_name === 'string') allowedPatch.full_name = patch.full_name.trim();
  if (typeof patch.is_active === 'boolean') allowedPatch.is_active = patch.is_active;
  if (patch.role === 'agent' || patch.role === 'warehouse' || patch.role === 'agency_admin') {
    allowedPatch.role = patch.role;
  }
  if (typeof patch.avatar_url === 'string' || patch.avatar_url === null) {
    allowedPatch.avatar_url = patch.avatar_url ? patch.avatar_url.trim() : null;
  }

  const { data, error } = await window.sbClient
    .from('profiles')
    .update(allowedPatch)
    .eq('id', profileId)
    .eq('agency_id', agencyId)
    .select('*')
    .single();

  if (error) throw new Error(mapSupabaseErrorToItalian(error));
  await loadAgencyWorkspaceData();
  return data;
}

async function updateOrderStatus(recordId, nextStatus, notes = null, source = 'order') {
  if (!window.sbClient) throw new Error('Client Supabase non inizializzato.');
  const agencyId = getCurrentAgencyIdOrThrow();
  const tableName = source === 'public_copy_request' ? 'public_copy_requests' : 'orders';

  const patch = { status: nextStatus };
  if (notes !== null) {
    patch.notes = String(notes).trim();
  }

  const { data, error } = await window.sbClient
    .from(tableName)
    .update(patch)
    .eq('id', recordId)
    .eq('agency_id', agencyId)
    .select('*')
    .single();

  if (error) throw new Error(mapSupabaseErrorToItalian(error));
  await loadAgencyWorkspaceData();
  return data;
}

// ============================================================================
// 5. INTERFACCIA BACK-END
// ============================================================================
function openBackendScreen() {
  if (!appState.session || appState.session.role === 'agent') {
    if (appState.session?.role === 'agent') {
      openCatalogScreen();
    } else {
      document.getElementById('view-backend')?.classList.add('hidden');
      document.getElementById('view-auth')?.classList.remove('hidden');
    }
    return;
  }

  const ag = getCurrentAgency();
  const isWarehouse = appState.session.role === 'warehouse';

  document.getElementById('view-auth')?.classList.add('hidden');
  document.getElementById('view-catalog')?.classList.add('hidden');
  document.getElementById('view-public-welcome')?.classList.add('hidden');
  document.getElementById('view-backend')?.classList.remove('hidden');

  document.getElementById('be-role-badge').textContent = isWarehouse ? 'Accesso Magazzino' : 'Back-End Agenzia';
  document.getElementById('be-agency-title').textContent = ag.name;
  document.getElementById('be-agency-subtitle').textContent = isWarehouse
    ? `Referente Magazzino: ${ag.warehouseAccount ? ag.warehouseAccount.name : ''} • Solo Ordini e Analisi`
    : `P.IVA ${ag.piva || '—'} • Email: ${ag.ordersEmail || ag.adminEmail || '—'} • Referente: ${ag.adminName}`;

  document.getElementById('be-preview-catalog-btn')?.classList.toggle('hidden', isWarehouse);
  document.getElementById('be-nav-tabs')?.classList.toggle('hidden', isWarehouse);

  switchBackendTab(isWarehouse ? 'analytics' : backendActiveTab);
  if (window.lucide?.createIcons) window.lucide.createIcons();
}

function switchBackendTab(tab) {
  if (!appState.session || appState.session.role === 'agent') return;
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
  renderBackendBrandsList();
}

function openCatalogModal(mode) {
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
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
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
  const ag = getCurrentAgency();
  const mode = document.getElementById('modal-catalog-mode').value;
  const title = document.getElementById('modal-catalog-title-input').value.trim();
  if (!title) return;

  try {
    if (mode === 'rename') {
      const cat = getActiveCatalog(ag);
      if (cat) {
        await saveCatalogRecord({
          title,
          sector_category: cat.sectorCategory,
          is_published: true,
          public_slug: cat.publicSlug || null
        }, cat.id);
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
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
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

async function confirmDeleteCurrentCatalog() {
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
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
    const orderable = isProductTypeOrderable(ag, p.productType) || p.allowPublicCopies;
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
  if (window.lucide?.createIcons) window.lucide.createIcons();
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
  if (idx < 0 || targetIdx < 0 || targetIdx >= cat.products.length) return;
  const [item] = cat.products.splice(idx, 1);
  cat.products.splice(targetIdx, 0, item);
  renderBackendCatalogList();
  await persistProductsSortOrder(cat);
}

function handleProductTouchStart(e, prodId) {
  touchDragProductId = prodId;
}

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

async function handleProductTouchEnd() {
  if (touchDragProductId) {
    touchDragProductId = null;
    await persistProductsSortOrder(getActiveCatalog(getCurrentAgency()));
  }
}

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
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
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

function editSectorCategory(idx) {
  const ag = getCurrentAgency();
  const oldName = ag.sectorCategories[idx];
  if (!oldName) return;
  const updated = prompt('Modifica categoria di settore:', oldName);
  if (!updated || !updated.trim() || updated.trim() === oldName) return;
  ag.sectorCategories[idx] = updated.trim();
  renderBackendCatalogTab();
}

function deleteSectorCategory(idx) {
  const ag = getCurrentAgency();
  if (ag.sectorCategories.length <= 1) return;
  ag.sectorCategories.splice(idx, 1);
  renderBackendSectorsAndTypes();
}

function addAgencyProductType(e) {
  e.preventDefault();
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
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

async function toggleProductTypeOrderable(idx) {
  const ag = getCurrentAgency();
  const item = ag.productTypes[idx];
  if (!item) return;
  item.orderable = !item.orderable;

  if (window.sbClient && ag.id) {
    await window.sbClient
      .from('products')
      .update({ order_enabled: item.orderable })
      .eq('agency_id', ag.id)
      .eq('product_type', item.name);
    await syncWorkspaceIntoAppState();
  }
  renderBackendCatalogTab();
  showToast(`${item.name}: pulsante Ordina ${item.orderable ? 'attivato' : 'nascosto nel Front-End'}`);
}

function editProductType(idx) {
  const ag = getCurrentAgency();
  const item = ag.productTypes[idx];
  if (!item) return;
  const updated = prompt('Modifica tipologia di prodotto:', item.name);
  if (!updated || !updated.trim() || updated.trim() === item.name) return;
  item.name = updated.trim();
  renderBackendCatalogTab();
}

function deleteProductType(idx) {
  const ag = getCurrentAgency();
  if (ag.productTypes.length <= 1) return;
  ag.productTypes.splice(idx, 1);
  renderBackendSectorsAndTypes();
}

async function openBackendProductModal(prodId) {
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
  const ag = getCurrentAgency();
  let cat = getActiveCatalog(ag);
  if (!cat) {
    const created = await saveCatalogRecord({
      title: 'Catalogo Generale 2026',
      sector_category: ag.sectorCategories[0] || 'Primaria',
      is_published: true,
      public_slug: 'catalogo-' + Date.now().toString(36)
    });
    await syncWorkspaceIntoAppState();
    cat = getActiveCatalog(getCurrentAgency(), created.id);
  }
  const prod = prodId ? cat.products.find(p => p.id === prodId) : null;

  const brandSel = document.getElementById('be-prod-brand-select');
  if (brandSel) {
    const brands = getAgencyAllBrands(ag);
    brandSel.innerHTML = `<option value="">-- Seleziona o digita marchio --</option>` +
      brands.map(b => `<option value="${b.id}" ${prod && prod.brandId === b.id ? 'selected' : ''}>${b.name}</option>`).join('');
  }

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

  const isPubEl = document.getElementById('be-prod-is-public');
  if (isPubEl) isPubEl.checked = prod ? prod.isPublic !== false : true;

  const allowPubCopiesEl = document.getElementById('be-prod-allow-public-copies');
  if (allowPubCopiesEl) allowPubCopiesEl.checked = prod ? Boolean(prod.allowPublicCopies) : false;

  editorProductCovers = prod && Array.isArray(prod.covers) ? [...prod.covers] : [];
  editorCarouselIndex = 0;
  renderEditorCarousel();

  document.getElementById('modal-be-product').classList.remove('hidden');
  if (window.lucide?.createIcons) window.lucide.createIcons();
}

function handleProdDropzoneDragOver(e) {
  e.preventDefault();
  document.getElementById('prod-dropzone').classList.add('drag-over-active');
}

function handleProdDropzoneDragLeave(e) {
  e.preventDefault();
  document.getElementById('prod-dropzone').classList.remove('drag-over-active');
}

function handleProdDropzoneDrop(e) {
  e.preventDefault();
  document.getElementById('prod-dropzone').classList.remove('drag-over-active');
  if (e.dataTransfer && e.dataTransfer.files) {
    processProductImageFiles(e.dataTransfer.files);
  }
}

function handleProdFileInputChange(e) {
  if (e.target && e.target.files) {
    processProductImageFiles(e.target.files);
    e.target.value = '';
  }
}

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

function stepEditorCarousel(delta) {
  if (editorProductCovers.length <= 1) return;
  editorCarouselIndex = (editorCarouselIndex + delta + editorProductCovers.length) % editorProductCovers.length;
  renderEditorCarousel();
}

function setPrincipalCover(idx) {
  if (idx <= 0 || idx >= editorProductCovers.length) return;
  const [selected] = editorProductCovers.splice(idx, 1);
  editorProductCovers.unshift(selected);
  editorCarouselIndex = 0;
  renderEditorCarousel();
  showToast('Copertina impostata come principale');
}

function moveEditorCover(idx, delta) {
  const target = idx + delta;
  if (target < 0 || target >= editorProductCovers.length) return;
  const [item] = editorProductCovers.splice(idx, 1);
  editorProductCovers.splice(target, 0, item);
  editorCarouselIndex = target;
  renderEditorCarousel();
}

function removeEditorCover(idx) {
  editorProductCovers.splice(idx, 1);
  if (editorCarouselIndex >= editorProductCovers.length) {
    editorCarouselIndex = Math.max(0, editorProductCovers.length - 1);
  }
  renderEditorCarousel();
}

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
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
  const ag = getCurrentAgency();
  const cat = getActiveCatalog(ag);
  if (!cat) return;

  const id = document.getElementById('be-prod-id').value || null;
  const isbn = document.getElementById('be-prod-isbn').value.trim();
  const brandSel = document.getElementById('be-prod-brand-select');
  const brandTextInput = document.getElementById('be-prod-brand');

  let brandId = brandSel ? (brandSel.value || null) : null;
  let brandName = brandTextInput ? brandTextInput.value.trim() : '';

  if (brandId) {
    const foundBrand = (ag.brands || []).find(b => b.id === brandId);
    if (foundBrand) brandName = foundBrand.name;
  } else if (brandName) {
    const existingBrand = (ag.brands || []).find(b => b.name.toLowerCase() === brandName.toLowerCase());
    if (existingBrand) {
      brandId = existingBrand.id;
      brandName = existingBrand.name;
    } else {
      const createdBrand = await createAgencyBrandRecord({ name: brandName });
      brandId = createdBrand.id;
      brandName = createdBrand.name;
    }
  }

  const title = document.getElementById('be-prod-title').value.trim();
  const sectorCategory = document.getElementById('be-prod-sector').value;
  const productType = document.getElementById('be-prod-type').value;
  const classes = document.getElementById('be-prod-classes').value.trim();
  const authors = document.getElementById('be-prod-authors').value.trim();
  const description = document.getElementById('be-prod-desc').value.trim();
  const isPublic = document.getElementById('be-prod-is-public')?.checked ?? true;
  const allowPublicCopies = document.getElementById('be-prod-allow-public-copies')?.checked ?? false;

  const covers = editorProductCovers.length
    ? [...editorProductCovers]
    : [`https://placehold.co/320x440/007AFF/FFFFFF?text=${encodeURIComponent(title.slice(0, 18))}`];

  try {
    await saveProductRecord({
      catalog_id: cat.id,
      brand_id: brandId,
      title,
      description,
      product_type: productType,
      images_json: covers,
      specs: { isbn, brand: brandName, sectorCategory, classes, authors },
      order_enabled: isProductTypeOrderable(ag, productType) || allowPublicCopies,
      allow_public_copies: allowPublicCopies,
      is_public: isPublic
    }, id);

    await syncWorkspaceIntoAppState();
    closeModal('modal-be-product');
    renderBackendCatalogTab();
    showToast('Prodotto salvato su Supabase');
  } catch (err) {
    showToast(err.message || 'Errore salvataggio prodotto');
  }
}

async function deleteBackendProduct(prodId) {
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
  try {
    await deleteProductRecord(prodId);
    await syncWorkspaceIntoAppState();
    renderBackendCatalogTab();
    showToast('Prodotto eliminato');
  } catch (err) {
    showToast(err.message || 'Errore eliminazione prodotto');
  }
}

// ============================================================================
// 6. CRUD AGENTI (LINK, CREA, MODIFICA, ATTIVA/DISATTIVA, CANCELLA + PERIMETRO)
// ============================================================================
function renderCheckboxGroup(containerId, options, selectedValues = [], emptyLabel = 'Nessuna opzione disponibile') {
  const el = document.getElementById(containerId);
  if (!el) return;
  if (!options.length) {
    el.innerHTML = `<div class="text-[11px] text-ios-muted">${emptyLabel}</div>`;
    return;
  }
  const selectedSet = new Set((selectedValues || []).map(v => String(v).trim().toLowerCase()));
  el.innerHTML = options.map(opt => {
    const val = typeof opt === 'string' ? opt : opt.value;
    const label = typeof opt === 'string' ? opt : opt.label;
    const checked = selectedSet.has(String(val).trim().toLowerCase()) ? 'checked' : '';
    return `
      <label class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white border border-ios-hairline text-[11px] font-bold text-ios-ink cursor-pointer">
        <input type="checkbox" data-group="${containerId}" value="${val}" ${checked} class="w-3.5 h-3.5 rounded accent-ios-blue" />
        <span>${label}</span>
      </label>
    `;
  }).join('');
}

function getCheckedValues(containerId) {
  return Array.from(document.querySelectorAll(`#${containerId} input[type="checkbox"]:checked`)).map(i => i.value);
}

function handleAgentAvatarChange(e) {
  const file = e.target?.files?.[0];
  if (!file || !file.type.startsWith('image/')) return;
  const reader = new FileReader();
  reader.onload = ev => {
    pendingAgentAvatarDataUrl = ev.target.result || '';
    const urlInput = document.getElementById('be-agent-avatar-url');
    if (urlInput) urlInput.value = pendingAgentAvatarDataUrl;
    updateAgentAvatarPreview();
  };
  reader.readAsDataURL(file);
}

function handleAgentAvatarUrlInput(val) {
  pendingAgentAvatarDataUrl = String(val || '').trim();
  updateAgentAvatarPreview();
}

function clearAgentAvatar() {
  pendingAgentAvatarDataUrl = '';
  const inp = document.getElementById('be-agent-avatar-input');
  if (inp) inp.value = '';
  const urlInp = document.getElementById('be-agent-avatar-url');
  if (urlInp) urlInp.value = '';
  updateAgentAvatarPreview();
}

function updateAgentAvatarPreview() {
  const img = document.getElementById('be-agent-avatar-preview');
  const placeholder = document.getElementById('be-agent-avatar-placeholder');
  if (!img || !placeholder) return;
  if (pendingAgentAvatarDataUrl) {
    img.src = pendingAgentAvatarDataUrl;
    img.classList.remove('hidden');
    placeholder.classList.add('hidden');
  } else {
    img.src = '';
    img.classList.add('hidden');
    placeholder.classList.remove('hidden');
  }
}

function buildAgentShareUrl(ag, agent) {
  const url = new URL(`${window.location.origin}${window.location.pathname}`);
  const firstCatId = (agent.assignedCatalogIds && agent.assignedCatalogIds[0]) || ag.activeCatalogId || ag.catalogs?.[0]?.id || '';
  if (firstCatId) url.searchParams.set('c', firstCatId);
  if (agent.id) url.searchParams.set('a', agent.id);
  return url.toString();
}

function copyAgentPersonalLink(agentId) {
  const ag = getCurrentAgency();
  const agent = (ag.agents || []).find(a => a.id === agentId);
  if (!agent) return;
  const url = buildAgentShareUrl(ag, agent);
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(url).catch(() => {});
  }
  showToast('Link personale agente copiato');
}

function renderBackendAgentsTab() {
  const ag = getCurrentAgency();
  const container = document.getElementById('be-agents-list');
  if (!ag.agents.length) {
    container.innerHTML = '<div class="text-center py-6 text-xs text-ios-muted">Nessun agente collegato all’agenzia su Supabase.</div>';
    return;
  }
  const catNameById = new Map((ag.catalogs || []).map(c => [c.id, c.name]));

  container.innerHTML = ag.agents.map(a => {
    const linkedCatalogNames = (a.assignedCatalogIds || []).map(id => catNameById.get(id)).filter(Boolean);
    const avatarSrc = a.avatar_url || '';
    const initials = (a.name || 'AG').split(' ').map(s => s[0]).slice(0, 2).join('').toUpperCase();
    return `
    <div class="p-3 rounded-2xl bg-ios-bg border border-ios-sep flex flex-wrap items-center justify-between gap-3">
      <div class="flex items-center gap-3 min-w-0">
        ${avatarSrc
          ? `<img src="${avatarSrc}" alt="${a.name}" class="w-11 h-11 rounded-2xl object-cover border border-ios-hairline shrink-0" />`
          : `<div class="w-11 h-11 rounded-2xl bg-blue-50 text-ios-blue font-black text-xs flex items-center justify-center border border-blue-200 shrink-0">${initials}</div>`}
        <div class="min-w-0 space-y-0.5">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="text-xs font-black text-ios-ink">${a.name}</span>
            <span class="text-[10px] font-extrabold px-2 py-0.5 rounded-full ${a.isActive ? 'bg-emerald-50 text-ios-greenDark' : 'bg-red-50 text-ios-red'}">
              ${a.isActive ? 'Attivo' : 'Disattivato'}
            </span>
          </div>
          <div class="text-[11px] text-ios-muted truncate">${a.email}</div>
          <div class="text-[10px] text-ios-muted truncate">
            Cataloghi: <strong>${linkedCatalogNames.length ? linkedCatalogNames.join(', ') : 'Nessuno'}</strong>
            ${(a.brands || []).length ? ` • Marche: <strong>${a.brands.join(', ')}</strong>` : ''}
            ${(a.categories || []).length ? ` • Settori: <strong>${a.categories.join(', ')}</strong>` : ''}
            ${(a.categoryKeys || []).length ? ` • Tipologie: <strong>${a.categoryKeys.join(', ')}</strong>` : ''}
          </div>
        </div>
      </div>
      <div class="flex items-center gap-1.5 shrink-0">
        <button type="button" onclick="copyAgentPersonalLink('${a.id}')" class="px-2.5 py-2 rounded-xl bg-white border border-ios-hairline text-ios-blue text-[11px] font-bold flex items-center gap-1" title="Copia link personale agente">
          <i data-lucide="link-2" class="w-3.5 h-3.5"></i>
          <span>Link</span>
        </button>
        <button type="button" onclick="openBackendAgentModal('${a.id}')" class="p-2 rounded-xl bg-white border border-ios-hairline text-ios-blue" title="Modifica Agente">
          <i data-lucide="pencil" class="w-3.5 h-3.5"></i>
        </button>
        <button type="button" onclick="toggleBackendAgentActive('${a.id}')" class="p-2 rounded-xl bg-white border border-ios-hairline ${a.isActive ? 'text-ios-orange' : 'text-ios-greenDark'}" title="${a.isActive ? 'Disattiva Agente' : 'Attiva Agente'}">
          <i data-lucide="${a.isActive ? 'user-x' : 'user-check'}" class="w-3.5 h-3.5"></i>
        </button>
        <button type="button" onclick="deleteBackendAgent('${a.id}')" class="p-2 rounded-xl bg-white border border-ios-hairline text-ios-red" title="Cancella Agente">
          <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
        </button>
      </div>
    </div>
  `;
  }).join('');
  if (window.lucide?.createIcons) window.lucide.createIcons();
}

function openBackendAgentModal(agentId) {
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
  const ag = getCurrentAgency();
  const agent = agentId ? ag.agents.find(a => a.id === agentId) : null;

  document.getElementById('modal-be-agent-title').textContent = agent ? 'Modifica Agente' : 'Nuovo Agente';
  document.getElementById('be-agent-id').value = agent ? agent.id : '';
  document.getElementById('be-agent-name').value = agent ? agent.name : '';
  const pwdEl = document.getElementById('be-agent-password');
  if (pwdEl) {
    pwdEl.value = agent ? '' : 'agente123';
    pwdEl.required = !agent;
  }
  document.getElementById('be-agent-email').value = agent ? agent.email : '';
  document.getElementById('be-agent-email').disabled = Boolean(agent);

  const activeEl = document.getElementById('be-agent-is-active');
  if (activeEl) activeEl.checked = agent ? agent.isActive !== false : true;

  const currentAvatar = agent?.avatar_url || '';
  pendingAgentAvatarDataUrl = currentAvatar;
  const avatarInp = document.getElementById('be-agent-avatar-input');
  if (avatarInp) avatarInp.value = '';
  const avatarUrlInp = document.getElementById('be-agent-avatar-url');
  if (avatarUrlInp) avatarUrlInp.value = currentAvatar;
  updateAgentAvatarPreview();

  const catalogOpts = (ag.catalogs || []).map(c => ({ value: c.id, label: c.name }));
  renderCheckboxGroup('be-agent-catalogs-group', catalogOpts, agent?.assignedCatalogIds || [], 'Crea prima un catalogo');

  const brandOpts = getAgencyAllBrands(ag).map(b => ({ value: b.id, label: b.name }));
  renderCheckboxGroup('be-agent-brands-group', brandOpts, agent?.assignedBrandIds || [], 'Nessun marchio disponibile');

  const allSectors = ag.sectorCategories || DEFAULT_SECTORS;
  renderCheckboxGroup('be-agent-sectors-group', allSectors, agent?.categories || [], 'Nessun settore disponibile');

  const allTypes = (ag.productTypes || DEFAULT_TYPES).map(t => t.name);
  const typesContainer = document.getElementById('be-agent-types-group');
  if (typesContainer) {
    renderCheckboxGroup('be-agent-types-group', allTypes, agent?.categoryKeys || [], 'Nessuna tipologia disponibile');
  } else {
    const catKeysVal = agent?.categoryKeys && agent.categoryKeys.length
      ? agent.categoryKeys.join(', ')
      : (agent?.assignedSectors?.[0]?.category_key || '');
    const catKeyInp = document.getElementById('be-agent-category-key');
    if (catKeyInp) catKeyInp.value = catKeysVal;
  }

  const zoneInp = document.getElementById('be-agent-zones');
  if (zoneInp) zoneInp.value = agent && agent.zones ? agent.zones.join(', ') : '';

  document.getElementById('modal-be-agent').classList.remove('hidden');
  if (window.lucide?.createIcons) window.lucide.createIcons();
}

async function saveBackendAgent(e) {
  e.preventDefault();
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
  const ag = getCurrentAgency();
  const id = document.getElementById('be-agent-id').value || null;
  const fullName = document.getElementById('be-agent-name').value.trim();
  const email = document.getElementById('be-agent-email').value.trim().toLowerCase();
  const password = document.getElementById('be-agent-password')?.value || '';
  const isActive = document.getElementById('be-agent-is-active')?.checked ?? true;

  const urlInputVal = document.getElementById('be-agent-avatar-url')?.value.trim() || '';
  const finalAvatarUrl = (urlInputVal || pendingAgentAvatarDataUrl || '').trim() || null;

  const catalogIds = getCheckedValues('be-agent-catalogs-group');
  const brandIds = getCheckedValues('be-agent-brands-group');
  const selectedSectors = getCheckedValues('be-agent-sectors-group');

  const typesContainer = document.getElementById('be-agent-types-group');
  const selectedTypes = typesContainer
    ? getCheckedValues('be-agent-types-group')
    : (document.getElementById('be-agent-category-key')?.value || '')
        .split(',')
        .map(v => v.trim())
        .filter(Boolean);

  const zonesRaw = (document.getElementById('be-agent-zones')?.value || '')
    .split(',')
    .map(z => z.trim())
    .filter(Boolean);
  const zoneStr = zonesRaw.length ? zonesRaw.join(', ') : null;

  const sectorsPayload = [];
  if (selectedSectors.length && selectedTypes.length) {
    selectedSectors.forEach(sector_key => {
      selectedTypes.forEach(category_key => {
        sectorsPayload.push({ sector_key, category_key, zone: zoneStr });
      });
    });
  } else if (selectedSectors.length) {
    selectedSectors.forEach(sector_key => {
      sectorsPayload.push({ sector_key, category_key: '', zone: zoneStr });
    });
  } else if (selectedTypes.length) {
    selectedTypes.forEach(category_key => {
      sectorsPayload.push({ sector_key: '*', category_key, zone: zoneStr });
    });
  }

  try {
    await invokeCreateStaffUserEdgeFunction({
      id,
      agency_id: ag.id,
      full_name: fullName,
      email,
      password: password || undefined,
      role: 'agent',
      is_active: isActive,
      avatar_url: finalAvatarUrl,
      catalog_ids: catalogIds,
      brand_ids: brandIds,
      sectors: sectorsPayload
    });

    await syncWorkspaceIntoAppState();
    closeModal('modal-be-agent');
    renderBackendAgentsTab();
    showToast(id ? 'Agente e perimetro aggiornati su Supabase' : 'Nuovo agente creato su Supabase');
  } catch (err) {
    showToast(err.message || 'Errore salvataggio agente');
  }
}

async function toggleBackendAgentActive(agentId) {
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
  const ag = getCurrentAgency();
  const agent = (ag.agents || []).find(a => a.id === agentId);
  if (!agent) return;
  try {
    await updateTeamMemberProfile(agent.id, { is_active: !agent.isActive });
    await syncWorkspaceIntoAppState();
    renderBackendAgentsTab();
    showToast(`Agente ${!agent.isActive ? 'attivato' : 'disattivato'}`);
  } catch (err) {
    showToast(err.message || 'Errore aggiornamento stato agente');
  }
}

async function deleteBackendAgent(agentId) {
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
  const ag = getCurrentAgency();
  const agent = (ag.agents || []).find(a => a.id === agentId);
  if (!agent) return;

  const ok = confirm(`Sei sicuro di voler cancellare l'agente "${agent.name}" (${agent.email})?`);
  if (!ok) return;

  try {
    if (window.sbClient && ag.id) {
      await Promise.all([
        window.sbClient.from('agent_catalogs').delete().eq('agent_id', agent.id).eq('agency_id', ag.id),
        window.sbClient.from('agent_brands').delete().eq('agent_id', agent.id).eq('agency_id', ag.id),
        window.sbClient.from('agent_sectors').delete().eq('agent_id', agent.id).eq('agency_id', ag.id)
      ]);

      const { error } = await window.sbClient
        .from('profiles')
        .delete()
        .eq('id', agent.id)
        .eq('agency_id', ag.id);

      if (error) {
        await updateTeamMemberProfile(agent.id, { is_active: false });
        await syncWorkspaceIntoAppState();
        renderBackendAgentsTab();
        showToast('Perimetro agente rimosso e account disattivato');
        return;
      }
    }

    await syncWorkspaceIntoAppState();
    renderBackendAgentsTab();
    showToast('Agente cancellato');
  } catch (err) {
    showToast(err.message || 'Errore cancellazione agente');
  }
}

// ============================================================================
// 7. IMPORT / EXPORT CSV
// ============================================================================
function openBackendCsvModal(mode) {
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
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
    document.getElementById('modal-csv-hint').textContent = 'Colonne: Nome;Email;Marchi;Settori;Tipologie;Zone';
    const lines = ['Nome;Email;Marchi;Settori;Tipologie;Zone'];
    (ag.agents || []).forEach(a => {
      lines.push(`${a.name};${a.email};${(a.brands || []).join(',')};${(a.categories || []).join(',')};${(a.categoryKeys || []).join(',')};${(a.zones || []).join(',')}`);
    });
    document.getElementById('modal-csv-textarea').value = lines.join('\n');
  }
  document.getElementById('modal-be-csv').classList.remove('hidden');
  if (window.lucide?.createIcons) window.lucide.createIcons();
}

function handleCsvDropzoneDragOver(e) {
  e.preventDefault();
  document.getElementById('csv-file-dropzone').classList.add('drag-over-active');
}

function handleCsvDropzoneDragLeave(e) {
  e.preventDefault();
  document.getElementById('csv-file-dropzone').classList.remove('drag-over-active');
}

function handleCsvDropzoneDrop(e) {
  e.preventDefault();
  document.getElementById('csv-file-dropzone').classList.remove('drag-over-active');
  const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
  if (file) readCsvFileIntoTextarea(file);
}

function handleCsvFileUpload(e) {
  const file = e.target && e.target.files && e.target.files[0];
  if (file) readCsvFileIntoTextarea(file);
}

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
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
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
        is_published: true,
        public_slug: 'csv-' + Date.now().toString(36)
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

      let brandId = existing?.brandId || null;
      if (brand) {
        const foundB = (ag.brands || []).find(b => b.name.toLowerCase() === brand.toLowerCase());
        if (foundB) {
          brandId = foundB.id;
        } else {
          const createdB = await createAgencyBrandRecord({ name: brand });
          brandId = createdB.id;
        }
      }

      await saveProductRecord({
        catalog_id: cat.id,
        brand_id: brandId,
        title,
        description: existing ? existing.description : '',
        product_type: productType,
        images_json: existing ? existing.covers : [`https://placehold.co/320x440/007AFF/FFFFFF?text=${encodeURIComponent(title.slice(0, 16))}`],
        specs: { isbn: isbn || '', brand: brand || 'Editore', sectorCategory, classes: classes || '', authors: authors || '' },
        order_enabled: isProductTypeOrderable(ag, productType),
        allow_public_copies: existing ? existing.allowPublicCopies : false,
        is_public: existing ? existing.isPublic : true
      }, existing ? existing.id : null);
      imported++;
    }

    await syncWorkspaceIntoAppState();
    closeModal('modal-be-csv');
    renderBackendCatalogTab();
    showToast(`${imported} prodotti importati su Supabase`);
  }
}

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

// ============================================================================
// 8. ANALISI & ORDINI / RICHIESTE COPIE
// ============================================================================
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
  if (!appState.session || appState.session.role === 'agent') return;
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
      <div class="text-[10px] font-bold text-ios-muted uppercase">Richieste / Ordini</div>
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
    ordersList.innerHTML = '<div class="text-center py-6 text-xs text-ios-muted">Nessun ordine o richiesta copie trovato per i filtri selezionati.</div>';
  } else {
    ordersList.innerHTML = orders.map(o => {
      const currentStatus = ORDER_STATUSES.includes(o.status) ? o.status : 'Nuovo';
      const badgeCls = getOrderStatusBadgeClass(currentStatus);
      const sourceLabel = o.source === 'public_copy_request' ? 'Richiesta Pubblica' : 'Ordine';
      return `
      <div class="p-3 rounded-2xl bg-ios-bg border border-ios-sep flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-3 min-w-0 flex-1">
          <img src="${o.photo || o.cover}" alt="Copertina" class="w-12 h-16 object-cover rounded-xl border border-ios-hairline shrink-0" />
          <div class="min-w-0 space-y-0.5">
            <div class="flex flex-wrap items-center gap-1.5 text-[10px] font-bold text-ios-muted">
              <span>${o.createdAt}</span>
              <span>• ${sourceLabel}</span>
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
            <input type="number" min="1" value="${o.qty}" onchange="updateOrderQuantity('${o.id}', this.value, '${o.source}')" class="w-12 text-center font-extrabold text-ios-ink bg-transparent focus:outline-none" />
          </label>
          <select onchange="handleBackendOrderStatusChange('${o.id}', this.value, '${o.source}')" class="text-[11px] font-extrabold rounded-xl px-2.5 py-1.5 border ${badgeCls} focus:outline-none">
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

async function updateOrderQuantity(orderId, rawQty, source = 'order') {
  if (!window.sbClient) return;
  const qty = Math.max(1, parseInt(rawQty, 10) || 1);
  const tableName = source === 'public_copy_request' ? 'public_copy_requests' : 'orders';
  const { error } = await window.sbClient.from(tableName).update({ quantity: qty }).eq('id', orderId);
  if (error) {
    showToast(mapSupabaseErrorToItalian(error));
    return;
  }
  await syncWorkspaceIntoAppState();
  renderBackendAnalytics();
  showToast(`Quantità aggiornata a ${qty} copie`);
}

async function handleBackendOrderStatusChange(orderId, newStatus, source = 'order') {
  const dbStatus = UI_TO_DB_STATUS[newStatus] || 'new';
  try {
    await updateOrderStatus(orderId, dbStatus, null, source);
    await syncWorkspaceIntoAppState();
    renderBackendAnalytics();
    showToast(`Stato aggiornato a "${newStatus}" su Supabase`);
  } catch (err) {
    showToast(err.message || 'Errore aggiornamento stato');
  }
}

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

function printAllOrdersReport() {
  window.print();
}

function exportOrdersCsv() {
  const ag = getCurrentAgency();
  const filtered = getFilteredAgencyOrders(ag);
  const rows = ['Data_Ora;Tipo;Stato;ISBN;Titolo;Copie;Insegnante;Scuola;Comune;Agente'];
  filtered.forEach(o => {
    const tipo = o.source === 'public_copy_request' ? 'Richiesta Pubblica' : 'Ordine';
    rows.push(`${o.createdAt};${tipo};${o.status || 'Nuovo'};${o.isbn};${o.title};${o.qty};${o.teacher};${o.school};${o.comune};${o.agentName}`);
  });
  const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'ordini_agenzia.csv';
  a.click();
  URL.revokeObjectURL(url);
}

// ============================================================================
// 9. IMPOSTAZIONI AGENZIA & ACCOUNT MAGAZZINO
// ============================================================================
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
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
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

async function saveWarehouseAccount(e) {
  e.preventDefault();
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
  const ag = getCurrentAgency();
  const fullName = document.getElementById('wh-fullname').value.trim();
  const email = document.getElementById('wh-email').value.trim().toLowerCase();
  const pwd = document.getElementById('wh-password').value;
  const pwdConf = document.getElementById('wh-password-confirm').value;

  if (pwd && pwd.length < 8) {
    showToast('La password magazzino deve avere almeno 8 caratteri');
    return;
  }
  if (pwd && pwd !== pwdConf) {
    showToast('Le password magazzino non coincidono');
    return;
  }

  try {
    await invokeCreateStaffUserEdgeFunction({
      id: ag.warehouseAccount?.id || null,
      agency_id: ag.id,
      full_name: fullName,
      email,
      password: pwd || undefined,
      role: 'warehouse',
      is_active: true
    });
    await syncWorkspaceIntoAppState();
    renderBackendSettings();
    showToast('Account magazzino salvato su Supabase');
  } catch (err) {
    showToast(err.message || 'Errore salvataggio account magazzino');
  }
}

async function deleteWarehouseAccount() {
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
  const ag = getCurrentAgency();
  if (!ag.warehouseAccount?.id) return;
  try {
    await updateTeamMemberProfile(ag.warehouseAccount.id, { is_active: false });
    await syncWorkspaceIntoAppState();
    renderBackendSettings();
    showToast('Account magazzino disattivato');
  } catch (err) {
    showToast(err.message || 'Errore disattivazione account magazzino');
  }
}

// ============================================================================
// ESPOSIZIONI GLOBALI
// ============================================================================
window.loadAgencyWorkspaceData = loadAgencyWorkspaceData;
window.updateAgencySettings = updateAgencySettings;
window.createAgencyBrandRecord = createAgencyBrandRecord;
window.updateAgencyBrandRecord = updateAgencyBrandRecord;
window.deleteAgencyBrandRecord = deleteAgencyBrandRecord;
window.saveCatalogRecord = saveCatalogRecord;
window.deleteCatalogRecord = deleteCatalogRecord;
window.saveProductRecord = saveProductRecord;
window.deleteProductRecord = deleteProductRecord;
window.invokeCreateStaffUserEdgeFunction = invokeCreateStaffUserEdgeFunction;
window.updateTeamMemberProfile = updateTeamMemberProfile;
window.updateOrderStatus = updateOrderStatus;
window.getAgencyAllBrands = getAgencyAllBrands;
window.addAgencyBrand = addAgencyBrand;
window.renameAgencyBrandUi = renameAgencyBrandUi;
window.removeAgencyBrandUi = removeAgencyBrandUi;
window.openBackendScreen = openBackendScreen;
window.switchBackendTab = switchBackendTab;
window.renderBackendCatalogTab = renderBackendCatalogTab;
window.openCatalogModal = openCatalogModal;
window.saveAgencyCatalogModal = saveAgencyCatalogModal;
window.switchAgencyActiveCatalog = switchAgencyActiveCatalog;
window.openDeleteCatalogConfirmModal = openDeleteCatalogConfirmModal;
window.confirmDeleteCurrentCatalog = confirmDeleteCurrentCatalog;
window.renderBackendCatalogList = renderBackendCatalogList;
window.moveBackendProduct = moveBackendProduct;
window.handleProductTouchStart = handleProductTouchStart;
window.handleProductTouchMove = handleProductTouchMove;
window.handleProductTouchEnd = handleProductTouchEnd;
window.addAgencySectorCategory = addAgencySectorCategory;
window.editSectorCategory = editSectorCategory;
window.deleteSectorCategory = deleteSectorCategory;
window.addAgencyProductType = addAgencyProductType;
window.toggleProductTypeOrderable = toggleProductTypeOrderable;
window.editProductType = editProductType;
window.deleteProductType = deleteProductType;
window.openBackendProductModal = openBackendProductModal;
window.handleProdDropzoneDragOver = handleProdDropzoneDragOver;
window.handleProdDropzoneDragLeave = handleProdDropzoneDragLeave;
window.handleProdDropzoneDrop = handleProdDropzoneDrop;
window.handleProdFileInputChange = handleProdFileInputChange;
window.addProductCoverFromUrl = addProductCoverFromUrl;
window.stepEditorCarousel = stepEditorCarousel;
window.setPrincipalCover = setPrincipalCover;
window.moveEditorCover = moveEditorCover;
window.removeEditorCover = removeEditorCover;
window.saveBackendProduct = saveBackendProduct;
window.deleteBackendProduct = deleteBackendProduct;
window.handleAgentAvatarChange = handleAgentAvatarChange;
window.handleAgentAvatarUrlInput = handleAgentAvatarUrlInput;
window.clearAgentAvatar = clearAgentAvatar;
window.copyAgentPersonalLink = copyAgentPersonalLink;
window.openBackendAgentModal = openBackendAgentModal;
window.saveBackendAgent = saveBackendAgent;
window.toggleBackendAgentActive = toggleBackendAgentActive;
window.deleteBackendAgent = deleteBackendAgent;
window.openBackendCsvModal = openBackendCsvModal;
window.handleCsvDropzoneDragOver = handleCsvDropzoneDragOver;
window.handleCsvDropzoneDragLeave = handleCsvDropzoneDragLeave;
window.handleCsvDropzoneDrop = handleCsvDropzoneDrop;
window.handleCsvFileUpload = handleCsvFileUpload;
window.importCurrentCsvModal = importCurrentCsvModal;
window.exportCurrentCsvModal = exportCurrentCsvModal;
window.clearOrdersDateFilter = clearOrdersDateFilter;
window.renderBackendAnalytics = renderBackendAnalytics;
window.updateOrderQuantity = updateOrderQuantity;
window.handleBackendOrderStatusChange = handleBackendOrderStatusChange;
window.printSingleOrder = printSingleOrder;
window.printAllOrdersReport = printAllOrdersReport;
window.exportOrdersCsv = exportOrdersCsv;
window.saveAgencySettings = saveAgencySettings;
window.saveWarehouseAccount = saveWarehouseAccount;
window.deleteWarehouseAccount = deleteWarehouseAccount;
