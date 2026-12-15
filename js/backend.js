// ============================================================================
// BACK-END AGENZIA & MAGAZZINO (CRUD SUPABASE + EDGE FUNCTION create-staff-user)
// Dipendenze: js/supabase-client.js, js/auth.js
// ============================================================================

var DEFAULT_SECTORS = ['Primaria', 'SS1', 'SS2', 'Università'];
var DEFAULT_TYPES = [
  { name: 'Scolastica', orderable: true },
  { name: 'Parascolastica', orderable: true },
  { name: 'Vacanze', orderable: false },
  { name: 'INVALSI', orderable: true }
];

var ORDER_STATUSES = ['Nuovo', 'In preparazione', 'Completato', 'Annullato'];
var UI_TO_DB_STATUS = {
  'Nuovo': 'new',
  'In preparazione': 'in_progress',
  'Completato': 'completed',
  'Annullato': 'cancelled'
};

var activeCsvMode = 'products';
var editorProductCovers = [];
var editorCarouselIndex = 0;
var touchDragProductId = null;
var pendingAgentAvatarDataUrl = '';
var pendingGenericDeleteCallback = null;

function isBackendAuthorized() {
  var ctx = window.currentAuthContext;
  if (!ctx || !ctx.user || !ctx.profile) return false;
  if (ctx.profile.is_active === false) return false;
  return ctx.profile.role === 'agency_admin' || ctx.profile.role === 'warehouse';
}

function assertBackendAuthorized() {
  if (!isBackendAuthorized()) {
    throw new Error('Permessi insufficienti per modificare i dati del Back-End.');
  }
}

function getRequiredAgencyId() {
  var agencyId = (window.currentAuthContext && window.currentAuthContext.profile && window.currentAuthContext.profile.agency_id)
    ? window.currentAuthContext.profile.agency_id
    : null;
  if (!agencyId) {
    throw new Error('Nessuna agenzia associata al profilo corrente.');
  }
  return agencyId;
}

function normalizeBrandKey(name) {
  return String(name || '').trim().toLowerCase();
}

function deduplicateBrandsList(brands) {
  var seen = new Set();
  var out = [];
  (brands || []).forEach(function (b) {
    if (!b) return;
    var cleanName = String(b.name || '').trim();
    var key = normalizeBrandKey(cleanName);
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push({
      id: b.id,
      agency_id: b.agency_id,
      name: cleanName
    });
  });
  return out;
}

// ============================================================================
// 1. LETTURA WORKSPACE AGENZIA
// ============================================================================
async function loadAgencyWorkspaceData() {
  assertBackendAuthorized();
  if (!window.sbClient) throw new Error('Client Supabase non inizializzato.');

  var agencyId = getRequiredAgencyId();

  var [
    agencyRes,
    profilesRes,
    brandsRes,
    catalogsRes,
    productsRes,
    agentCatalogsRes,
    agentBrandsRes,
    agentSectorsRes,
    ordersRes,
    publicCopyReqRes
  ] = await Promise.all([
    window.sbClient.from('agencies').select('*').eq('id', agencyId).single(),
    window.sbClient.from('profiles').select('*').eq('agency_id', agencyId).order('created_at', { ascending: true }),
    window.sbClient.from('agency_brands').select('*').eq('agency_id', agencyId).order('name', { ascending: true }),
    window.sbClient.from('catalogs').select('*').eq('agency_id', agencyId).order('created_at', { ascending: true }),
    window.sbClient.from('products').select('id, catalog_id, agency_id, brand_id, title, description, product_type, images_json, order_enabled, allow_public_copies, is_public, sort_order, created_at').eq('agency_id', agencyId).order('sort_order', { ascending: true }).order('created_at', { ascending: true }),
    window.sbClient.from('agent_catalogs').select('*').eq('agency_id', agencyId),
    window.sbClient.from('agent_brands').select('*').eq('agency_id', agencyId),
    window.sbClient.from('agent_sectors').select('*').eq('agency_id', agencyId),
    window.sbClient.from('orders').select('*').eq('agency_id', agencyId).order('created_at', { ascending: false }),
    window.sbClient.from('public_copy_requests').select('*').eq('agency_id', agencyId).order('created_at', { ascending: false })
  ]);

  if (agencyRes.error) throw new Error(mapSupabaseErrorToItalian(agencyRes.error));
  if (profilesRes.error) throw new Error(mapSupabaseErrorToItalian(profilesRes.error));
  if (brandsRes.error) throw new Error(mapSupabaseErrorToItalian(brandsRes.error));
  if (catalogsRes.error) throw new Error(mapSupabaseErrorToItalian(catalogsRes.error));
  if (productsRes.error) throw new Error(mapSupabaseErrorToItalian(productsRes.error));
  if (agentCatalogsRes.error) throw new Error(mapSupabaseErrorToItalian(agentCatalogsRes.error));
  if (agentBrandsRes.error) throw new Error(mapSupabaseErrorToItalian(agentBrandsRes.error));
  if (agentSectorsRes.error) throw new Error(mapSupabaseErrorToItalian(agentSectorsRes.error));
  if (ordersRes.error) throw new Error(mapSupabaseErrorToItalian(ordersRes.error));
  if (publicCopyReqRes.error) throw new Error(mapSupabaseErrorToItalian(publicCopyReqRes.error));

  var dedupedBrands = deduplicateBrandsList(brandsRes.data || []);

  var workspace = {
    agency: agencyRes.data,
    profiles: profilesRes.data || [],
    brands: dedupedBrands,
    catalogs: catalogsRes.data || [],
    products: productsRes.data || [],
    agentCatalogs: agentCatalogsRes.data || [],
    agentBrands: agentBrandsRes.data || [],
    agentSectors: agentSectorsRes.data || [],
    orders: ordersRes.data || [],
    publicCopyRequests: publicCopyReqRes.data || []
  };

  window.currentWorkspaceData = workspace;
  return workspace;
}

// ============================================================================
// 2. IMPOSTAZIONI AGENZIA & MARCHI (agency_brands)
// ============================================================================
async function updateAgencySettings(fields) {
  assertBackendAuthorized();
  if (!window.sbClient) throw new Error('Client Supabase non inizializzato.');

  var agencyId = getRequiredAgencyId();
  var payload = {};
  if (typeof fields.name === 'string') payload.name = fields.name.trim();
  if (typeof fields.vat_number === 'string') payload.vat_number = fields.vat_number.trim().toUpperCase();
  if (typeof fields.contact_email === 'string') payload.contact_email = fields.contact_email.trim();
  if ('phone' in fields) {
    payload.phone = fields.phone ? String(fields.phone).trim() : null;
  }

  var res = await window.sbClient
    .from('agencies')
    .update(payload)
    .eq('id', agencyId)
    .select('*')
    .single();

  if (res.error) throw new Error(mapSupabaseErrorToItalian(res.error));
  return res.data;
}

async function createAgencyBrandRecord(input) {
  assertBackendAuthorized();
  if (!window.sbClient) throw new Error('Client Supabase non inizializzato.');

  var agencyId = getRequiredAgencyId();
  var cleanName = String((input && input.name) || '').trim();
  if (!cleanName) throw new Error('Inserisci il nome del marchio.');

  var ag = getCurrentAgency();
  var existingLocal = getAgencyAllBrands(ag).find(function (b) {
    return normalizeBrandKey(b.name) === normalizeBrandKey(cleanName);
  });
  if (existingLocal) {
    throw new Error('Esiste già un marchio "' + existingLocal.name + '" (confronto senza distinzione maiuscole/minuscole).');
  }

  var res = await window.sbClient
    .from('agency_brands')
    .insert({ agency_id: agencyId, name: cleanName })
    .select('*')
    .single();

  if (res.error) {
    var rawMsg = String(res.error.message || '');
    if (res.error.code === '23505' || rawMsg.indexOf('uq_agency_brands_agency_lower_name') !== -1) {
      throw new Error('Marchio già presente in archivio (es. "' + cleanName + '" esiste già con maiuscole/minuscole diverse).');
    }
    throw new Error(mapSupabaseErrorToItalian(res.error));
  }
  return res.data;
}

async function updateAgencyBrandRecord(brandId, name) {
  assertBackendAuthorized();
  if (!window.sbClient) throw new Error('Client Supabase non inizializzato.');

  var agencyId = getRequiredAgencyId();
  var cleanName = String(name || '').trim();
  if (!cleanName) throw new Error('Il nome del marchio non può essere vuoto.');

  var ag = getCurrentAgency();
  var duplicate = getAgencyAllBrands(ag).find(function (b) {
    return b.id !== brandId && normalizeBrandKey(b.name) === normalizeBrandKey(cleanName);
  });
  if (duplicate) {
    throw new Error('Esiste già un marchio "' + duplicate.name + '" con lo stesso nome.');
  }

  var res = await window.sbClient
    .from('agency_brands')
    .update({ name: cleanName })
    .eq('id', brandId)
    .eq('agency_id', agencyId)
    .select('*')
    .single();

  if (res.error) {
    var rawMsg = String(res.error.message || '');
    if (res.error.code === '23505' || rawMsg.indexOf('uq_agency_brands_agency_lower_name') !== -1) {
      throw new Error('Esiste già un marchio con questo nome (confronto maiuscole/minuscole).');
    }
    throw new Error(mapSupabaseErrorToItalian(res.error));
  }
  return res.data;
}

async function deleteAgencyBrandRecord(brandId) {
  assertBackendAuthorized();
  if (!window.sbClient) throw new Error('Client Supabase non inizializzato.');

  var agencyId = getRequiredAgencyId();
  var res = await window.sbClient
    .from('agency_brands')
    .delete()
    .eq('id', brandId)
    .eq('agency_id', agencyId);

  if (res.error) throw new Error(mapSupabaseErrorToItalian(res.error));
  return true;
}

// ============================================================================
// 3. CATALOGHI & PRODOTTI (colonna description + images_json preservato)
// ============================================================================
async function saveCatalogRecord(catalogInput, catalogId) {
  assertBackendAuthorized();
  if (!window.sbClient) throw new Error('Client Supabase non inizializzato.');

  var agencyId = getRequiredAgencyId();
  var payload = {
    agency_id: agencyId,
    title: String(catalogInput.title || '').trim(),
    sector_category: String(catalogInput.sector_category || '').trim() || null,
    is_published: catalogInput.is_published !== false,
    public_slug: catalogInput.public_slug ? String(catalogInput.public_slug).trim() : null
  };

  if (!payload.title) throw new Error('Il titolo del catalogo è obbligatorio.');

  var query = catalogId
    ? window.sbClient.from('catalogs').update(payload).eq('id', catalogId).eq('agency_id', agencyId).select('*').single()
    : window.sbClient.from('catalogs').insert(payload).select('*').single();

  var res = await query;
  if (res.error) throw new Error(mapSupabaseErrorToItalian(res.error));
  return res.data;
}

async function deleteCatalogRecord(catalogId) {
  assertBackendAuthorized();
  if (!window.sbClient) throw new Error('Client Supabase non inizializzato.');

  var agencyId = getRequiredAgencyId();
  var res = await window.sbClient
    .from('catalogs')
    .delete()
    .eq('id', catalogId)
    .eq('agency_id', agencyId);

  if (res.error) throw new Error(mapSupabaseErrorToItalian(res.error));
  return true;
}

async function saveProductRecord(productInput, productId) {
  assertBackendAuthorized();
  if (!window.sbClient) throw new Error('Client Supabase non inizializzato.');

  var agencyId = getRequiredAgencyId();
  var rawImages = Array.isArray(productInput.images_json) ? productInput.images_json : [];
  var existingMeta = (productInput.existing_images_json && typeof productInput.existing_images_json === 'object' && !Array.isArray(productInput.existing_images_json) && productInput.existing_images_json.meta)
    ? productInput.existing_images_json.meta
    : {};

  var mergedMeta = Object.assign({}, existingMeta, productInput.specs || {}, productInput.links || {});
  var imagesPayload = {
    covers: rawImages,
    meta: mergedMeta
  };

  var cleanDescription = String(productInput.description || '').trim();

  var payload = {
    agency_id: agencyId,
    catalog_id: productInput.catalog_id,
    brand_id: productInput.brand_id || null,
    title: String(productInput.title || '').trim(),
    description: cleanDescription,
    product_type: String(productInput.product_type || '').trim() || 'Scolastica',
    images_json: imagesPayload,
    order_enabled: Boolean(productInput.order_enabled),
    allow_public_copies: Boolean(productInput.allow_public_copies),
    is_public: productInput.is_public !== false
  };

  if (!payload.catalog_id) throw new Error('Seleziona un catalogo valido per il prodotto.');
  if (!payload.title) throw new Error('Il titolo del prodotto è obbligatorio.');

  var query = productId
    ? window.sbClient.from('products').update(payload).eq('id', productId).eq('agency_id', agencyId).select('*').single()
    : window.sbClient.from('products').insert(payload).select('*').single();

  var res = await query;
  if (res.error) throw new Error(mapSupabaseErrorToItalian(res.error));
  return res.data;
}

async function deleteProductRecord(productId) {
  assertBackendAuthorized();
  if (!window.sbClient) throw new Error('Client Supabase non inizializzato.');

  var agencyId = getRequiredAgencyId();
  var res = await window.sbClient
    .from('products')
    .delete()
    .eq('id', productId)
    .eq('agency_id', agencyId);

  if (res.error) throw new Error(mapSupabaseErrorToItalian(res.error));
  return true;
}

// ============================================================================
// 4. EDGE FUNCTION create-staff-user & PROFILI TEAM
// ============================================================================
async function invokeCreateStaffUserEdgeFunction(staffInput) {
  assertBackendAuthorized();
  if (!window.sbClient) throw new Error('Client Supabase non inizializzato.');

  var agencyId = getRequiredAgencyId();
  var sessionRes = await window.sbClient.auth.getSession();
  var session = sessionRes && sessionRes.data ? sessionRes.data.session : null;
  if (!session || !session.access_token) {
    throw new Error('Sessione scaduta: effettua nuovamente l’accesso.');
  }

  var role = staffInput.role === 'warehouse' ? 'warehouse' : 'agent';
  var body = {
    agency_id: staffInput.agency_id || agencyId,
    role: role,
    full_name: String(staffInput.full_name || '').trim(),
    email: String(staffInput.email || '').trim().toLowerCase(),
    is_active: staffInput.is_active !== false,
    avatar_url: staffInput.avatar_url ? String(staffInput.avatar_url).trim() : null,
    phone: staffInput.phone ? String(staffInput.phone).trim() : null,
    whatsapp: staffInput.whatsapp ? String(staffInput.whatsapp).trim() : null,
    catalog_ids: Array.isArray(staffInput.catalog_ids) ? staffInput.catalog_ids : [],
    brand_ids: Array.isArray(staffInput.brand_ids) ? staffInput.brand_ids : [],
    sectors: Array.isArray(staffInput.sectors) ? staffInput.sectors : []
  };

  if (staffInput.id) {
    body.id = staffInput.id;
    body.mode = 'update';
  }
  if (staffInput.password && String(staffInput.password).trim().length >= 6) {
    body.password = String(staffInput.password).trim();
  }

  var invokeRes = await window.sbClient.functions.invoke('create-staff-user', {
    body: body,
    headers: {
      Authorization: 'Bearer ' + session.access_token
    }
  });

  var data = invokeRes.data;
  var error = invokeRes.error;

  if (data && typeof data === 'object' && data.error) {
    throw new Error(String(data.error));
  }

  if (error) {
    var extractedError = '';
    try {
      if (error.context && typeof error.context.json === 'function') {
        var errJson = await error.context.json();
        if (errJson && errJson.error) extractedError = String(errJson.error);
      } else if (error.context && typeof error.context.text === 'function') {
        var errText = await error.context.text();
        try {
          var parsed = JSON.parse(errText);
          if (parsed && parsed.error) extractedError = String(parsed.error);
        } catch (_) {
          if (errText) extractedError = errText;
        }
      }
    } catch (_) {}

    if (extractedError) {
      throw new Error(extractedError);
    }
    throw new Error(mapSupabaseErrorToItalian(error));
  }

  return data;
}

async function updateTeamMemberProfile(profileId, updates) {
  assertBackendAuthorized();
  if (!window.sbClient) throw new Error('Client Supabase non inizializzato.');

  var agencyId = getRequiredAgencyId();
  var payload = {};
  if (typeof updates.full_name === 'string') payload.full_name = updates.full_name.trim();
  if (typeof updates.is_active === 'boolean') payload.is_active = updates.is_active;
  if ('avatar_url' in updates) payload.avatar_url = updates.avatar_url ? String(updates.avatar_url).trim() : null;
  if ('phone' in updates) payload.phone = updates.phone ? String(updates.phone).trim() : null;
  if ('whatsapp' in updates) payload.whatsapp = updates.whatsapp ? String(updates.whatsapp).trim() : null;

  var res = await window.sbClient
    .from('profiles')
    .update(payload)
    .eq('id', profileId)
    .eq('agency_id', agencyId)
    .select('*')
    .single();

  if (res.error) throw new Error(mapSupabaseErrorToItalian(res.error));
  return res.data;
}

async function updateOrderStatus(orderId, status, assignedAgentId, source) {
  assertBackendAuthorized();
  if (!window.sbClient) throw new Error('Client Supabase non inizializzato.');

  var agencyId = getRequiredAgencyId();
  var tableName = source === 'public_copy_request' ? 'public_copy_requests' : 'orders';
  var payload = { status: status };
  if (typeof assignedAgentId !== 'undefined') {
    payload.agent_id = assignedAgentId || null;
  }

  var res = await window.sbClient
    .from(tableName)
    .update(payload)
    .eq('id', orderId)
    .eq('agency_id', agencyId)
    .select('*')
    .single();

  if (res.error) throw new Error(mapSupabaseErrorToItalian(res.error));
  return res.data;
}

// ============================================================================
// 5. MODALE GENERICA CONFERMA CANCELLAZIONE
// ============================================================================
function openGenericDeleteModal(message, onConfirm) {
  var msgEl = document.getElementById('modal-confirm-delete-message');
  var yesBtn = document.getElementById('modal-confirm-delete-yes-btn');
  var modalEl = document.getElementById('modal-confirm-delete');
  if (!modalEl || !yesBtn) return;

  if (msgEl) msgEl.textContent = message || 'Conferma per procedere con la cancellazione.';
  pendingGenericDeleteCallback = typeof onConfirm === 'function' ? onConfirm : null;

  yesBtn.onclick = async function () {
    var cb = pendingGenericDeleteCallback;
    closeGenericDeleteModal();
    if (cb) await cb();
  };

  modalEl.classList.remove('hidden');
  if (window.lucide && typeof window.lucide.createIcons === 'function') window.lucide.createIcons();
}

function closeGenericDeleteModal() {
  pendingGenericDeleteCallback = null;
  var modalEl = document.getElementById('modal-confirm-delete');
  if (modalEl) modalEl.classList.add('hidden');
}

// ============================================================================
// 6. UI BACK-END: NAVIGAZIONE, MARCHI, CATALOGHI E PRODOTTI
// ============================================================================
function getAgencyAllBrands(ag) {
  var fromDb = (ag && ag.agencyBrands && ag.agencyBrands.length) ? ag.agencyBrands : [];
  var fallback = [];
  if (!fromDb.length) {
    (ag.catalogs || []).forEach(function (c) {
      (c.products || []).forEach(function (p) {
        if (p.brand) fallback.push({ id: p.brandId || p.brand, name: p.brand });
      });
    });
  }
  return deduplicateBrandsList(fromDb.length ? fromDb : fallback);
}

function renderBackendBrandsList() {
  var ag = getCurrentAgency();
  var container = document.getElementById('be-brands-list');
  if (!container) return;
  var brands = getAgencyAllBrands(ag);

  if (!brands.length) {
    container.innerHTML = '<div class="text-[11px] text-ios-muted">Nessun marchio registrato. Crea il primo marchio qui sopra.</div>';
    return;
  }

  container.innerHTML = brands.map(function (b) {
    var safeId = String(b.id || '').replace(/'/g, "\\'");
    var safeName = String(b.name || '').replace(/'/g, "\\'");
    return (
      '<span class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-ios-bg border border-ios-sep text-xs font-bold text-ios-ink">' +
        '<span>' + b.name + '</span>' +
        '<button type="button" onclick="renameAgencyBrandUi(\'' + safeId + '\', \'' + safeName + '\')" class="text-ios-blue hover:opacity-80" title="Rinomina marchio">' +
          '<i data-lucide="pencil" class="w-3 h-3"></i>' +
        '</button>' +
        '<button type="button" onclick="removeAgencyBrandUi(\'' + safeId + '\', \'' + safeName + '\')" class="text-ios-red hover:opacity-80" title="Elimina marchio">' +
          '<i data-lucide="x" class="w-3 h-3"></i>' +
        '</button>' +
      '</span>'
    );
  }).join('');
  if (window.lucide && typeof window.lucide.createIcons === 'function') window.lucide.createIcons();
}

async function addAgencyBrand(e) {
  e.preventDefault();
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
  var input = document.getElementById('be-new-brand-input');
  var val = (input.value || '').trim();
  if (!val) return;
  try {
    await createAgencyBrandRecord({ name: val });
    input.value = '';
    await syncWorkspaceIntoAppState();
    renderBackendBrandsList();
    showToast('Marchio "' + val + '" creato su Supabase');
  } catch (err) {
    showToast(err.message || 'Errore creazione marchio');
  }
}

async function quickCreateBrandFromProductModal() {
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
  var raw = prompt('Nuovo marchio editoriale (es. Mondadori Scuola):');
  if (!raw || !raw.trim()) return;
  var clean = raw.trim();
  try {
    var created = await createAgencyBrandRecord({ name: clean });
    await syncWorkspaceIntoAppState();
    renderBackendBrandsList();

    var ag = getCurrentAgency();
    var brands = getAgencyAllBrands(ag);
    var brandSel = document.getElementById('be-prod-brand-select');
    if (brandSel) {
      brandSel.innerHTML = '<option value="">-- Seleziona marchio --</option>' +
        brands.map(function (b) {
          var sel = b.id === created.id ? ' selected' : '';
          return '<option value="' + b.id + '"' + sel + '>' + b.name + '</option>';
        }).join('');
    }
    showToast('Marchio "' + created.name + '" creato e selezionato');
  } catch (err) {
    showToast(err.message || 'Errore creazione marchio');
  }
}

async function renameAgencyBrandUi(brandId, currentName) {
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
  var updated = prompt('Rinomina marchio:', currentName);
  if (!updated || !updated.trim() || updated.trim() === currentName) return;
  try {
    await updateAgencyBrandRecord(brandId, updated.trim());
    await syncWorkspaceIntoAppState();
    renderBackendCatalogTab();
    showToast('Marchio aggiornato');
  } catch (err) {
    showToast(err.message || 'Errore aggiornamento marchio');
  }
}

function removeAgencyBrandUi(brandId, brandName) {
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
  openGenericDeleteModal(
    'Sei sicuro di voler cancellare il marchio "' + (brandName || '') + '"?',
    async function () {
      try {
        await deleteAgencyBrandRecord(brandId);
        await syncWorkspaceIntoAppState();
        renderBackendCatalogTab();
        showToast('Marchio eliminato');
      } catch (err) {
        showToast(err.message || 'Errore eliminazione marchio');
      }
    }
  );
}

function openBackendScreen() {
  if (!appState.session || appState.session.role === 'agent') return;
  var ag = getCurrentAgency();
  var isWarehouse = appState.session.role === 'warehouse';

  document.getElementById('view-auth').classList.add('hidden');
  document.getElementById('view-catalog').classList.add('hidden');
  document.getElementById('view-public-welcome').classList.add('hidden');
  document.getElementById('view-backend').classList.remove('hidden');

  document.getElementById('be-role-badge').textContent = isWarehouse ? 'Back-End Magazzino (Ordini)' : 'Back-End Agenzia';
  document.getElementById('be-agency-title').textContent = ag.name;
  document.getElementById('be-agency-subtitle').textContent = isWarehouse
    ? 'Accesso Magazzino • Preparazione e stampa ordini'
    : 'P.IVA ' + ag.piva + ' • ' + (ag.adminEmail || '');

  var navTabs = document.getElementById('be-nav-tabs');
  var previewBtn = document.getElementById('be-preview-catalog-btn');
  if (isWarehouse) {
    navTabs.classList.add('hidden');
    previewBtn.classList.add('hidden');
    switchBackendTab('analytics');
  } else {
    navTabs.classList.remove('hidden');
    previewBtn.classList.remove('hidden');
    switchBackendTab('catalog');
  }
  if (window.lucide && typeof window.lucide.createIcons === 'function') window.lucide.createIcons();
}

function switchBackendTab(tab) {
  if (!appState.session || appState.session.role === 'agent') return;
  if (appState.session.role === 'warehouse' && tab !== 'analytics') {
    tab = 'analytics';
  }
  ['catalog', 'agents', 'analytics', 'settings'].forEach(function (t) {
    var isActive = t === tab;
    document.getElementById('be-panel-' + t).classList.toggle('hidden', !isActive);
    var btn = document.getElementById('be-tab-' + t);
    btn.className = isActive
      ? 'py-2 px-2 rounded-xl text-[11px] sm:text-xs font-extrabold transition bg-white text-ios-ink shadow-2xs truncate'
      : 'py-2 px-2 rounded-xl text-[11px] sm:text-xs font-extrabold transition text-ios-muted hover:text-ios-ink truncate';
  });

  if (tab === 'catalog') renderBackendCatalogTab();
  if (tab === 'agents') renderBackendAgentsTab();
  if (tab === 'analytics') renderBackendAnalytics();
  if (tab === 'settings') renderBackendSettings();
}

function renderBackendCatalogTab() {
  var ag = getCurrentAgency();
  var select = document.getElementById('be-catalog-select');
  if (!ag.catalogs.length) {
    select.innerHTML = '<option value="">Nessun catalogo presente</option>';
  } else {
    if (!getActiveCatalog(ag)) ag.activeCatalogId = ag.catalogs[0].id;
    select.innerHTML = ag.catalogs.map(function (c) {
      var sel = c.id === ag.activeCatalogId ? ' selected' : '';
      return '<option value="' + c.id + '"' + sel + '>' + c.name + ' (' + c.products.length + ')</option>';
    }).join('');
  }
  renderBackendCatalogList();
  renderBackendSectorsAndTypes();
  renderBackendBrandsList();
}

function openCatalogModal(mode) {
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
  var ag = getCurrentAgency();
  var cat = getActiveCatalog(ag);
  if (mode === 'rename' && !cat) {
    showToast('Nessun catalogo selezionato da rinominare');
    return;
  }
  document.getElementById('modal-catalog-mode').value = mode;
  document.getElementById('modal-catalog-heading').textContent = mode === 'rename' ? 'Rinomina Catalogo' : 'Nuovo Catalogo';
  document.getElementById('modal-catalog-title-input').value = mode === 'rename' && cat ? cat.name : '';
  document.getElementById('modal-catalog-form').classList.remove('hidden');
}

async function saveAgencyCatalogModal(e) {
  e.preventDefault();
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
  var ag = getCurrentAgency();
  var mode = document.getElementById('modal-catalog-mode').value;
  var title = document.getElementById('modal-catalog-title-input').value.trim();
  if (!title) return;

  try {
    if (mode === 'rename') {
      var cat = getActiveCatalog(ag);
      if (cat) {
        await saveCatalogRecord({
          title: title,
          sector_category: cat.sectorCategory || ag.sectorCategories[0] || 'Primaria',
          is_published: true,
          public_slug: cat.publicSlug || null
        }, cat.id);
        await syncWorkspaceIntoAppState();
        showToast('Catalogo rinominato');
      }
    } else {
      var slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') + '-' + Date.now().toString(36);
      var created = await saveCatalogRecord({
        title: title,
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
  var ag = getCurrentAgency();
  ag.activeCatalogId = catId;
  renderBackendCatalogList();
}

function openDeleteCatalogConfirmModal() {
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
  var ag = getCurrentAgency();
  var cat = getActiveCatalog(ag);
  if (!cat) {
    showToast('Nessun catalogo da eliminare');
    return;
  }
  document.getElementById('delete-catalog-target-name').textContent =
    'Stai per eliminare il catalogo "' + cat.name + '" (' + cat.products.length + ' prodotti).';
  document.getElementById('modal-catalog-delete-confirm').classList.remove('hidden');
  if (window.lucide && typeof window.lucide.createIcons === 'function') window.lucide.createIcons();
}

async function confirmDeleteCurrentCatalog() {
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
  var ag = getCurrentAgency();
  var cat = getActiveCatalog(ag);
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
  var ag = getCurrentAgency();
  var cat = getActiveCatalog(ag);
  var container = document.getElementById('be-products-list');
  var query = (document.getElementById('be-product-search')?.value || '').trim().toLowerCase();

  if (!cat) {
    container.innerHTML =
      '<div class="text-center py-6 bg-ios-bg rounded-2xl border border-dashed border-ios-hairline space-y-2">' +
        '<p class="text-xs font-bold text-ios-ink">Nessun catalogo presente</p>' +
        '<p class="text-[11px] text-ios-muted">Crea il tuo primo catalogo per iniziare a caricare prodotti o file CSV.</p>' +
        '<button type="button" onclick="openCatalogModal(\'create\')" class="bg-ios-blue text-white font-bold text-xs px-4 py-2 rounded-xl">+ Crea Primo Catalogo</button>' +
      '</div>';
    return;
  }

  var list = cat.products.filter(function (p) {
    return !query ||
      p.title.toLowerCase().indexOf(query) !== -1 ||
      p.isbn.toLowerCase().indexOf(query) !== -1 ||
      p.brand.toLowerCase().indexOf(query) !== -1 ||
      (p.sectorCategory || '').toLowerCase().indexOf(query) !== -1 ||
      (p.productType || '').toLowerCase().indexOf(query) !== -1;
  });

  if (!list.length) {
    container.innerHTML = '<div class="text-center py-6 text-xs text-ios-muted">Nessun prodotto in "' + cat.name + '". Usa "+ Nuovo Prodotto" o "CSV 1 Prodotti".</div>';
    return;
  }

  container.innerHTML = list.map(function (p, idx) {
    var orderable = isProductTypeOrderable(ag, p.productType) || p.allowPublicCopies;
    var coverSrc = (p.covers && p.covers[0]) || 'https://placehold.co/120x160/E5E5EA/636366?text=Libro';
    var typeBadgeCls = orderable ? 'bg-amber-100 text-amber-900' : 'bg-slate-200 text-ios-muted';
    var photosHint = (p.covers && p.covers.length > 1) ? (' • ' + p.covers.length + ' foto') : '';
    return (
      '<div data-prod-id="' + p.id + '" ontouchstart="handleProductTouchStart(event, \'' + p.id + '\')" ontouchmove="handleProductTouchMove(event)" ontouchend="handleProductTouchEnd()" class="be-prod-row flex items-center justify-between gap-2.5 p-3 rounded-2xl bg-ios-bg border border-ios-sep transition">' +
        '<div class="flex items-center gap-2.5 min-w-0">' +
          '<div class="flex flex-col items-center gap-1 shrink-0">' +
            '<button type="button" onclick="moveBackendProduct(\'' + p.id + '\', -1)" ' + (idx === 0 ? 'disabled' : '') + ' class="w-6 h-6 rounded-lg bg-white border border-ios-hairline flex items-center justify-center text-ios-ink disabled:opacity-30" title="Sposta su">' +
              '<i data-lucide="chevron-up" class="w-3.5 h-3.5"></i>' +
            '</button>' +
            '<button type="button" onclick="moveBackendProduct(\'' + p.id + '\', 1)" ' + (idx === list.length - 1 ? 'disabled' : '') + ' class="w-6 h-6 rounded-lg bg-white border border-ios-hairline flex items-center justify-center text-ios-ink disabled:opacity-30" title="Sposta giù">' +
              '<i data-lucide="chevron-down" class="w-3.5 h-3.5"></i>' +
            '</button>' +
          '</div>' +
          '<img src="' + coverSrc + '" alt="" class="w-10 h-14 object-cover rounded-lg border border-ios-hairline shrink-0" />' +
          '<div class="min-w-0">' +
            '<div class="flex flex-wrap items-center gap-1">' +
              '<span class="text-[10px] font-extrabold text-ios-blue bg-blue-50 px-2 py-0.5 rounded-full">' + (p.brand || 'Editore') + '</span>' +
              '<span class="text-[10px] font-bold text-ios-ink bg-white px-2 py-0.5 rounded-full border border-ios-hairline">' + (p.sectorCategory || 'Primaria') + '</span>' +
              '<span class="text-[10px] font-bold px-2 py-0.5 rounded-full ' + typeBadgeCls + '">' + (p.productType || 'Scolastica') + '</span>' +
            '</div>' +
            '<div class="text-xs font-black text-ios-ink truncate mt-0.5">' + p.title + '</div>' +
            '<div class="text-[11px] font-mono text-ios-muted">ISBN: ' + (p.isbn || '—') + photosHint + '</div>' +
          '</div>' +
        '</div>' +
        '<div class="flex items-center gap-1.5 shrink-0">' +
          '<button type="button" onclick="openBackendProductModal(\'' + p.id + '\')" class="p-2 rounded-xl bg-white border border-ios-hairline text-ios-blue" title="Modifica">' +
            '<i data-lucide="pencil" class="w-3.5 h-3.5"></i>' +
          '</button>' +
          '<button type="button" onclick="deleteBackendProduct(\'' + p.id + '\')" class="p-2 rounded-xl bg-white border border-ios-hairline text-ios-red" title="Elimina">' +
            '<i data-lucide="trash-2" class="w-3.5 h-3.5"></i>' +
          '</button>' +
        '</div>' +
      '</div>'
    );
  }).join('');
  if (window.lucide && typeof window.lucide.createIcons === 'function') window.lucide.createIcons();
}

async function persistProductsSortOrder(cat) {
  if (!window.sbClient || !cat) return;
  await Promise.all(
    cat.products.map(function (p, i) {
      return window.sbClient.from('products').update({ sort_order: i }).eq('id', p.id);
    })
  );
}

async function moveBackendProduct(prodId, delta) {
  var ag = getCurrentAgency();
  var cat = getActiveCatalog(ag);
  if (!cat) return;
  var idx = cat.products.findIndex(function (p) { return p.id === prodId; });
  var targetIdx = idx + delta;
  if (idx < 0 || targetIdx < 0 || targetIdx >= cat.products.length) return;
  var item = cat.products.splice(idx, 1)[0];
  cat.products.splice(targetIdx, 0, item);
  renderBackendCatalogList();
  await persistProductsSortOrder(cat);
}

function handleProductTouchStart(e, prodId) {
  touchDragProductId = prodId;
}

function handleProductTouchMove(e) {
  if (!touchDragProductId || !e.touches || !e.touches.length) return;
  var touch = e.touches[0];
  var el = document.elementFromPoint(touch.clientX, touch.clientY);
  var row = el ? el.closest('.be-prod-row') : null;
  if (!row) return;
  var overId = row.getAttribute('data-prod-id');
  if (!overId || overId === touchDragProductId) return;

  var ag = getCurrentAgency();
  var cat = getActiveCatalog(ag);
  if (!cat) return;
  var fromIdx = cat.products.findIndex(function (p) { return p.id === touchDragProductId; });
  var toIdx = cat.products.findIndex(function (p) { return p.id === overId; });
  if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;

  var moved = cat.products.splice(fromIdx, 1)[0];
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
  var ag = getCurrentAgency();
  var emailEl = document.getElementById('be-cat-orders-email');
  if (emailEl) emailEl.textContent = ag.ordersEmail || ag.adminEmail;

  var secContainer = document.getElementById('be-sector-categories-list');
  secContainer.innerHTML = (ag.sectorCategories || []).map(function (sec, idx) {
    return (
      '<div class="flex items-center justify-between gap-2 p-2 rounded-xl bg-ios-bg border border-ios-sep">' +
        '<span class="text-xs font-extrabold text-ios-ink truncate">' + sec + '</span>' +
        '<div class="flex items-center gap-1 shrink-0">' +
          '<button type="button" onclick="editSectorCategory(' + idx + ')" class="p-1.5 rounded-lg bg-white border border-ios-hairline text-ios-blue" title="Modifica">' +
            '<i data-lucide="pencil" class="w-3 h-3"></i>' +
          '</button>' +
          '<button type="button" onclick="deleteSectorCategory(' + idx + ')" class="p-1.5 rounded-lg bg-white border border-ios-hairline text-ios-red" title="Elimina">' +
            '<i data-lucide="trash-2" class="w-3 h-3"></i>' +
          '</button>' +
        '</div>' +
      '</div>'
    );
  }).join('');

  var typeContainer = document.getElementById('be-product-types-list');
  typeContainer.innerHTML = (ag.productTypes || []).map(function (pt, idx) {
    var pillCls = pt.orderable ? 'bg-amber-100 text-amber-900' : 'bg-white text-ios-muted border border-ios-hairline';
    var btnCls = pt.orderable ? 'bg-amber-50 border-ios-orange text-amber-900' : 'bg-white border-ios-hairline text-ios-ink';
    return (
      '<div class="flex flex-wrap items-center justify-between gap-1.5 p-2 rounded-xl bg-ios-bg border border-ios-sep">' +
        '<div class="flex items-center gap-1.5 min-w-0">' +
          '<span class="text-xs font-extrabold text-ios-ink truncate">' + pt.name + '</span>' +
          '<span class="text-[9px] font-extrabold px-1.5 py-0.5 rounded-full ' + pillCls + '">' +
            (pt.orderable ? 'Ordina visibile' : 'Ordina nascosto') +
          '</span>' +
        '</div>' +
        '<div class="flex items-center gap-1 shrink-0">' +
          '<button type="button" onclick="toggleProductTypeOrderable(' + idx + ')" class="px-2 py-1 rounded-lg text-[10px] font-extrabold border transition ' + btnCls + '">' +
            (pt.orderable ? 'Disattiva Ordini' : 'Abilita Ordini') +
          '</button>' +
          '<button type="button" onclick="editProductType(' + idx + ')" class="p-1.5 rounded-lg bg-white border border-ios-hairline text-ios-blue" title="Modifica">' +
            '<i data-lucide="pencil" class="w-3 h-3"></i>' +
          '</button>' +
          '<button type="button" onclick="deleteProductType(' + idx + ')" class="p-1.5 rounded-lg bg-white border border-ios-hairline text-ios-red" title="Elimina">' +
            '<i data-lucide="trash-2" class="w-3 h-3"></i>' +
          '</button>' +
        '</div>' +
      '</div>'
    );
  }).join('');
  if (window.lucide && typeof window.lucide.createIcons === 'function') window.lucide.createIcons();
}

function addAgencySectorCategory(e) {
  e.preventDefault();
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
  var ag = getCurrentAgency();
  var input = document.getElementById('be-new-sector-input');
  var val = (input.value || '').trim();
  if (!val) return;
  if (ag.sectorCategories.some(function (s) { return s.toLowerCase() === val.toLowerCase(); })) {
    showToast('Settore già presente');
    return;
  }
  ag.sectorCategories.push(val);
  input.value = '';
  renderBackendSectorsAndTypes();
  showToast('Settore "' + val + '" aggiunto');
}

function editSectorCategory(idx) {
  var ag = getCurrentAgency();
  var oldName = ag.sectorCategories[idx];
  if (!oldName) return;
  var updated = prompt('Modifica categoria di settore:', oldName);
  if (!updated || !updated.trim() || updated.trim() === oldName) return;
  ag.sectorCategories[idx] = updated.trim();
  renderBackendCatalogTab();
}

function deleteSectorCategory(idx) {
  var ag = getCurrentAgency();
  if (ag.sectorCategories.length <= 1) return;
  ag.sectorCategories.splice(idx, 1);
  renderBackendSectorsAndTypes();
}

function addAgencyProductType(e) {
  e.preventDefault();
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
  var ag = getCurrentAgency();
  var input = document.getElementById('be-new-type-input');
  var val = (input.value || '').trim();
  if (!val) return;
  if (ag.productTypes.some(function (t) { return t.name.toLowerCase() === val.toLowerCase(); })) {
    showToast('Tipologia già presente');
    return;
  }
  ag.productTypes.push({ name: val, orderable: true });
  input.value = '';
  renderBackendSectorsAndTypes();
  showToast('Tipologia "' + val + '" aggiunta');
}

async function toggleProductTypeOrderable(idx) {
  var ag = getCurrentAgency();
  var item = ag.productTypes[idx];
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
  showToast(item.name + ': pulsante Ordina ' + (item.orderable ? 'attivato' : 'nascosto nel Front-End'));
}

function editProductType(idx) {
  var ag = getCurrentAgency();
  var item = ag.productTypes[idx];
  if (!item) return;
  var updated = prompt('Modifica tipologia di prodotto:', item.name);
  if (!updated || !updated.trim() || updated.trim() === item.name) return;
  item.name = updated.trim();
  renderBackendCatalogTab();
}

function deleteProductType(idx) {
  var ag = getCurrentAgency();
  if (ag.productTypes.length <= 1) return;
  ag.productTypes.splice(idx, 1);
  renderBackendSectorsAndTypes();
}

async function openBackendProductModal(prodId) {
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
  var ag = getCurrentAgency();
  var cat = getActiveCatalog(ag);
  if (!cat) {
    var created = await saveCatalogRecord({
      title: 'Catalogo Generale 2026',
      sector_category: ag.sectorCategories[0] || 'Primaria',
      is_published: true,
      public_slug: 'catalogo-' + Date.now().toString(36)
    });
    await syncWorkspaceIntoAppState();
    cat = getActiveCatalog(getCurrentAgency(), created.id);
  }
  var prod = prodId ? cat.products.find(function (p) { return p.id === prodId; }) : null;
  var brands = getAgencyAllBrands(ag);

  var brandSel = document.getElementById('be-prod-brand-select');
  if (brandSel) {
    var matchedBrand = prod
      ? (brands.find(function (b) { return b.id === prod.brandId; }) || brands.find(function (b) { return normalizeBrandKey(b.name) === normalizeBrandKey(prod.brand); }))
      : null;
    brandSel.innerHTML = '<option value="">-- Seleziona marchio --</option>' +
      brands.map(function (b) {
        var sel = (matchedBrand && matchedBrand.id === b.id) ? ' selected' : '';
        return '<option value="' + b.id + '"' + sel + '>' + b.name + '</option>';
      }).join('');
  }

  var sectorSel = document.getElementById('be-prod-sector');
  sectorSel.innerHTML = (ag.sectorCategories || DEFAULT_SECTORS).map(function (s) {
    return '<option value="' + s + '">' + s + '</option>';
  }).join('');

  var typeSel = document.getElementById('be-prod-type');
  typeSel.innerHTML = (ag.productTypes || DEFAULT_TYPES).map(function (t) {
    return '<option value="' + t.name + '">' + t.name + ' (' + (t.orderable ? 'Ordina attivo' : 'Solo catalogo') + ')</option>';
  }).join('');

  document.getElementById('modal-be-product-title').textContent = prod ? 'Modifica Prodotto' : 'Nuovo Prodotto';
  document.getElementById('be-prod-id').value = prod ? prod.id : '';
  document.getElementById('be-prod-isbn').value = prod ? prod.isbn : '';
  document.getElementById('be-prod-title').value = prod ? prod.title : '';
  sectorSel.value = prod && prod.sectorCategory ? prod.sectorCategory : (ag.sectorCategories[0] || 'Primaria');
  typeSel.value = prod && prod.productType ? prod.productType : ((ag.productTypes[0] && ag.productTypes[0].name) || 'Scolastica');
  document.getElementById('be-prod-classes').value = prod ? prod.classes : '';
  document.getElementById('be-prod-authors').value = prod ? prod.authors : '';
  document.getElementById('be-prod-desc').value = prod ? (prod.description || '') : '';
  document.getElementById('be-prod-url-add').value = '';

  var extLinks = (prod && prod.externalLinks) ? prod.externalLinks : {};
  document.getElementById('be-prod-ext1-label').value = extLinks.link1Label || '';
  document.getElementById('be-prod-ext1-url').value = extLinks.link1Url || '';
  document.getElementById('be-prod-ext2-label').value = extLinks.link2Label || '';
  document.getElementById('be-prod-ext2-url').value = extLinks.link2Url || '';

  var isPubEl = document.getElementById('be-prod-is-public');
  if (isPubEl) isPubEl.checked = prod ? prod.isPublic !== false : true;

  var allowPubCopiesEl = document.getElementById('be-prod-allow-public-copies');
  if (allowPubCopiesEl) allowPubCopiesEl.checked = prod ? Boolean(prod.allowPublicCopies) : false;

  editorProductCovers = (prod && Array.isArray(prod.covers)) ? prod.covers.slice() : [];
  editorCarouselIndex = 0;
  renderEditorCarousel();

  document.getElementById('modal-be-product').classList.remove('hidden');
  if (window.lucide && typeof window.lucide.createIcons === 'function') window.lucide.createIcons();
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
  var files = Array.from(fileList).filter(function (f) { return f.type.indexOf('image/') === 0; });
  if (!files.length) {
    showToast('Seleziona uno o più file immagine validi');
    return;
  }
  files.forEach(function (file) {
    var reader = new FileReader();
    reader.onload = function (ev) {
      editorProductCovers.push(ev.target.result);
      editorCarouselIndex = editorProductCovers.length - 1;
      renderEditorCarousel();
    };
    reader.readAsDataURL(file);
  });
  showToast(files.length + ' immagine/i aggiunta/e al carosello');
}

function addProductCoverFromUrl() {
  var input = document.getElementById('be-prod-url-add');
  var url = (input.value || '').trim();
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
  var selected = editorProductCovers.splice(idx, 1)[0];
  editorProductCovers.unshift(selected);
  editorCarouselIndex = 0;
  renderEditorCarousel();
  showToast('Copertina impostata come principale');
}

function moveEditorCover(idx, delta) {
  var target = idx + delta;
  if (target < 0 || target >= editorProductCovers.length) return;
  var item = editorProductCovers.splice(idx, 1)[0];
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
  var box = document.getElementById('be-prod-carousel-editor');
  if (!editorProductCovers.length) {
    box.classList.add('hidden');
    return;
  }
  box.classList.remove('hidden');
  var preview = document.getElementById('editor-carousel-preview-img');
  preview.src = editorProductCovers[editorCarouselIndex] || editorProductCovers[0];

  var thumbs = document.getElementById('editor-carousel-thumbs');
  thumbs.innerHTML = editorProductCovers.map(function (src, idx) {
    var borderCls = idx === editorCarouselIndex ? 'border-ios-blue ring-1 ring-ios-blue' : 'border-ios-sep';
    var badgeHtml = idx === 0
      ? '<span class="absolute top-1 left-1 text-[9px] font-black bg-ios-blue text-white px-1.5 py-0.5 rounded-full">★ Principale</span>'
      : '<span class="absolute top-1 left-1 text-[9px] font-bold bg-black/60 text-white px-1.5 py-0.5 rounded-full">#' + (idx + 1) + '</span>';
    var principalAction = idx !== 0
      ? '<button type="button" onclick="setPrincipalCover(' + idx + ')" class="text-[9px] font-extrabold text-ios-blue bg-blue-50 px-1.5 py-0.5 rounded">Principale</button>'
      : '<span class="text-[9px] font-bold text-ios-greenDark">Copertina 1</span>';

    return (
      '<div class="bg-white rounded-xl border ' + borderCls + ' p-2 space-y-1.5">' +
        '<div class="relative cursor-pointer" onclick="editorCarouselIndex=' + idx + ';renderEditorCarousel()">' +
          '<img src="' + src + '" alt="Slide ' + (idx + 1) + '" class="w-full h-20 object-contain rounded-lg bg-ios-bg" />' +
          badgeHtml +
        '</div>' +
        '<div class="flex items-center justify-between gap-1">' +
          '<div class="flex items-center gap-0.5">' +
            '<button type="button" onclick="moveEditorCover(' + idx + ', -1)" ' + (idx === 0 ? 'disabled' : '') + ' class="p-1 rounded bg-ios-bg text-ios-ink disabled:opacity-30" title="Sposta indietro">' +
              '<i data-lucide="arrow-left" class="w-3 h-3"></i>' +
            '</button>' +
            '<button type="button" onclick="moveEditorCover(' + idx + ', 1)" ' + (idx === editorProductCovers.length - 1 ? 'disabled' : '') + ' class="p-1 rounded bg-ios-bg text-ios-ink disabled:opacity-30" title="Sposta avanti">' +
              '<i data-lucide="arrow-right" class="w-3 h-3"></i>' +
            '</button>' +
          '</div>' +
          principalAction +
          '<button type="button" onclick="removeEditorCover(' + idx + ')" class="p-1 rounded bg-red-50 text-ios-red" title="Rimuovi">' +
            '<i data-lucide="x" class="w-3 h-3"></i>' +
          '</button>' +
        '</div>' +
      '</div>'
    );
  }).join('');
  if (window.lucide && typeof window.lucide.createIcons === 'function') window.lucide.createIcons();
}

async function saveBackendProduct(e) {
  e.preventDefault();
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
  var ag = getCurrentAgency();
  var cat = getActiveCatalog(ag);
  if (!cat) return;

  var id = document.getElementById('be-prod-id').value || null;
  var existingProd = id ? cat.products.find(function (p) { return p.id === id; }) : null;
  var isbn = document.getElementById('be-prod-isbn').value.trim();
  var brandSel = document.getElementById('be-prod-brand-select');
  var selectedBrandId = brandSel ? String(brandSel.value || '').trim() : '';
  var selectedBrand = getAgencyAllBrands(ag).find(function (b) { return b.id === selectedBrandId; }) || null;

  if (!selectedBrand) {
    showToast('Seleziona un marchio dall’archivio (oppure creane uno nuovo)');
    return;
  }

  var title = document.getElementById('be-prod-title').value.trim();
  var sectorCategory = document.getElementById('be-prod-sector').value;
  var productType = document.getElementById('be-prod-type').value;
  var classes = document.getElementById('be-prod-classes').value.trim();
  var authors = document.getElementById('be-prod-authors').value.trim();
  var description = document.getElementById('be-prod-desc').value.trim();
  var isPubEl = document.getElementById('be-prod-is-public');
  var allowPubEl = document.getElementById('be-prod-allow-public-copies');
  var isPublic = isPubEl ? isPubEl.checked : true;
  var allowPublicCopies = allowPubEl ? allowPubEl.checked : false;

  var links = {
    link1Label: String((document.getElementById('be-prod-ext1-label') && document.getElementById('be-prod-ext1-label').value) || '').trim(),
    link1Url: String((document.getElementById('be-prod-ext1-url') && document.getElementById('be-prod-ext1-url').value) || '').trim(),
    link2Label: String((document.getElementById('be-prod-ext2-label') && document.getElementById('be-prod-ext2-label').value) || '').trim(),
    link2Url: String((document.getElementById('be-prod-ext2-url') && document.getElementById('be-prod-ext2-url').value) || '').trim()
  };

  var covers = editorProductCovers.length
    ? editorProductCovers.slice()
    : ['https://placehold.co/320x440/007AFF/FFFFFF?text=' + encodeURIComponent(title.slice(0, 18))];

  try {
    await saveProductRecord({
      catalog_id: cat.id,
      brand_id: selectedBrand.id,
      title: title,
      description: description,
      product_type: productType,
      images_json: covers,
      existing_images_json: existingProd ? existingProd.rawImagesJson : null,
      specs: { isbn: isbn, brand: selectedBrand.name, sectorCategory: sectorCategory, classes: classes, authors: authors },
      links: links,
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

function deleteBackendProduct(prodId) {
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
  var ag = getCurrentAgency();
  var cat = getActiveCatalog(ag);
  var prod = (cat && cat.products) ? cat.products.find(function (p) { return p.id === prodId; }) : null;

  openGenericDeleteModal(
    'Sei sicuro di voler cancellare il prodotto "' + ((prod && prod.title) || 'selezionato') + '"?',
    async function () {
      try {
        await deleteProductRecord(prodId);
        await syncWorkspaceIntoAppState();
        renderBackendCatalogTab();
        showToast('Prodotto eliminato');
      } catch (err) {
        showToast(err.message || 'Errore eliminazione prodotto');
      }
    }
  );
}

// ============================================================================
// 7. CRUD AGENTI (LINK, CREA, MODIFICA, ATTIVA/DISATTIVA, CANCELLA + PERIMETRO)
// ============================================================================
function renderCheckboxGroup(containerId, options, selectedValues, emptyLabel) {
  var el = document.getElementById(containerId);
  if (!el) return;
  if (!options.length) {
    el.innerHTML = '<div class="text-[11px] text-ios-muted">' + (emptyLabel || 'Nessuna opzione disponibile') + '</div>';
    return;
  }
  var selectedSet = new Set((selectedValues || []).map(function (v) { return String(v).trim().toLowerCase(); }));
  el.innerHTML = options.map(function (opt) {
    var val = typeof opt === 'string' ? opt : opt.value;
    var label = typeof opt === 'string' ? opt : opt.label;
    var checked = selectedSet.has(String(val).trim().toLowerCase()) ? ' checked' : '';
    return (
      '<label class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white border border-ios-hairline text-[11px] font-bold text-ios-ink cursor-pointer">' +
        '<input type="checkbox" data-group="' + containerId + '" value="' + val + '"' + checked + ' class="w-3.5 h-3.5 rounded accent-ios-blue" />' +
        '<span>' + label + '</span>' +
      '</label>'
    );
  }).join('');
}

function getCheckedValues(containerId) {
  return Array.from(document.querySelectorAll('#' + containerId + ' input[type="checkbox"]:checked')).map(function (i) { return i.value; });
}

function handleAgentAvatarChange(e) {
  var file = e.target && e.target.files && e.target.files[0];
  if (!file || file.type.indexOf('image/') !== 0) return;
  var reader = new FileReader();
  reader.onload = function (ev) {
    pendingAgentAvatarDataUrl = ev.target.result || '';
    var urlInput = document.getElementById('be-agent-avatar-url');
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
  var inp = document.getElementById('be-agent-avatar-input');
  if (inp) inp.value = '';
  var urlInp = document.getElementById('be-agent-avatar-url');
  if (urlInp) urlInp.value = '';
  updateAgentAvatarPreview();
}

function updateAgentAvatarPreview() {
  var img = document.getElementById('be-agent-avatar-preview');
  var placeholder = document.getElementById('be-agent-avatar-placeholder');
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
  var url = new URL(window.location.origin + window.location.pathname);
  var firstCatId = (agent.assignedCatalogIds && agent.assignedCatalogIds[0]) || ag.activeCatalogId || (ag.catalogs && ag.catalogs[0] && ag.catalogs[0].id) || '';
  if (firstCatId) url.searchParams.set('c', firstCatId);
  if (agent.id) url.searchParams.set('a', agent.id);
  return url.toString();
}

function copyAgentPersonalLink(agentId) {
  var ag = getCurrentAgency();
  var agent = (ag.agents || []).find(function (a) { return a.id === agentId; });
  if (!agent) return;
  var url = buildAgentShareUrl(ag, agent);
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    navigator.clipboard.writeText(url).catch(function () {});
  }
  showToast('Link personale agente copiato');
}

function renderBackendAgentsTab() {
  var ag = getCurrentAgency();
  var container = document.getElementById('be-agents-list');
  if (!ag.agents.length) {
    container.innerHTML = '<div class="text-center py-6 text-xs text-ios-muted">Nessun agente collegato all’agenzia su Supabase.</div>';
    return;
  }
  var catNameById = new Map((ag.catalogs || []).map(function (c) { return [c.id, c.name]; }));

  container.innerHTML = ag.agents.map(function (a) {
    var linkedCatalogNames = (a.assignedCatalogIds || []).map(function (id) { return catNameById.get(id); }).filter(Boolean);
    var avatarSrc = a.avatar_url || '';
    var initials = (a.name || 'AG').split(' ').filter(Boolean).map(function (s) { return s[0]; }).slice(0, 2).join('').toUpperCase();
    var contactsLine = [
      a.email || '',
      a.phone ? ('Tel: ' + a.phone) : '',
      a.whatsapp ? ('WA: ' + a.whatsapp) : ''
    ].filter(Boolean).join(' • ');

    var avatarHtml = avatarSrc
      ? '<img src="' + avatarSrc + '" alt="' + a.name + '" class="w-11 h-11 rounded-2xl object-cover border border-ios-hairline shrink-0" />'
      : '<div class="w-11 h-11 rounded-2xl bg-blue-50 text-ios-blue font-black text-xs flex items-center justify-center border border-blue-200 shrink-0">' + initials + '</div>';

    var statusCls = a.isActive ? 'bg-emerald-50 text-ios-greenDark' : 'bg-red-50 text-ios-red';
    var toggleCls = a.isActive ? 'text-ios-orange' : 'text-ios-greenDark';
    var toggleIcon = a.isActive ? 'user-x' : 'user-check';
    var toggleTitle = a.isActive ? 'Disattiva Agente' : 'Attiva Agente';

    var perimParts = ['Cataloghi: <strong>' + (linkedCatalogNames.length ? linkedCatalogNames.join(', ') : 'Nessuno') + '</strong>'];
    if ((a.brands || []).length) perimParts.push('Marche: <strong>' + a.brands.join(', ') + '</strong>');
    if ((a.categories || []).length) perimParts.push('Settori: <strong>' + a.categories.join(', ') + '</strong>');
    if ((a.categoryKeys || []).length) perimParts.push('Tipologie: <strong>' + a.categoryKeys.join(', ') + '</strong>');

    return (
      '<div class="p-3 rounded-2xl bg-ios-bg border border-ios-sep flex flex-wrap items-center justify-between gap-3">' +
        '<div class="flex items-center gap-3 min-w-0">' +
          avatarHtml +
          '<div class="min-w-0 space-y-0.5">' +
            '<div class="flex flex-wrap items-center gap-1.5">' +
              '<span class="text-xs font-black text-ios-ink">' + a.name + '</span>' +
              '<span class="text-[10px] font-extrabold px-2 py-0.5 rounded-full ' + statusCls + '">' + (a.isActive ? 'Attivo' : 'Disattivato') + '</span>' +
            '</div>' +
            '<div class="text-[11px] text-ios-muted truncate">' + contactsLine + '</div>' +
            '<div class="text-[10px] text-ios-muted truncate">' + perimParts.join(' • ') + '</div>' +
          '</div>' +
        '</div>' +
        '<div class="flex items-center gap-1.5 shrink-0">' +
          '<button type="button" onclick="copyAgentPersonalLink(\'' + a.id + '\')" class="px-2.5 py-2 rounded-xl bg-white border border-ios-hairline text-ios-blue text-[11px] font-bold flex items-center gap-1" title="Copia link personale agente">' +
            '<i data-lucide="link-2" class="w-3.5 h-3.5"></i>' +
            '<span>Link</span>' +
          '</button>' +
          '<button type="button" onclick="openBackendAgentModal(\'' + a.id + '\')" class="p-2 rounded-xl bg-white border border-ios-hairline text-ios-blue" title="Modifica Agente">' +
            '<i data-lucide="pencil" class="w-3.5 h-3.5"></i>' +
          '</button>' +
          '<button type="button" onclick="toggleBackendAgentActive(\'' + a.id + '\')" class="p-2 rounded-xl bg-white border border-ios-hairline ' + toggleCls + '" title="' + toggleTitle + '">' +
            '<i data-lucide="' + toggleIcon + '" class="w-3.5 h-3.5"></i>' +
          '</button>' +
          '<button type="button" onclick="deleteBackendAgent(\'' + a.id + '\')" class="p-2 rounded-xl bg-white border border-ios-hairline text-ios-red" title="Cancella Agente">' +
            '<i data-lucide="trash-2" class="w-3.5 h-3.5"></i>' +
          '</button>' +
        '</div>' +
      '</div>'
    );
  }).join('');
  if (window.lucide && typeof window.lucide.createIcons === 'function') window.lucide.createIcons();
}

function openBackendAgentModal(agentId) {
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
  var ag = getCurrentAgency();
  var agent = agentId ? ag.agents.find(function (a) { return a.id === agentId; }) : null;

  document.getElementById('modal-be-agent-title').textContent = agent ? 'Modifica Agente' : 'Nuovo Agente';
  document.getElementById('be-agent-id').value = agent ? agent.id : '';
  document.getElementById('be-agent-name').value = agent ? agent.name : '';
  document.getElementById('be-agent-email').value = agent ? agent.email : '';
  document.getElementById('be-agent-email').disabled = Boolean(agent);

  var phoneEl = document.getElementById('be-agent-phone');
  if (phoneEl) phoneEl.value = agent ? (agent.phone || '') : '';

  var waEl = document.getElementById('be-agent-whatsapp');
  if (waEl) waEl.value = agent ? (agent.whatsapp || '') : '';

  var pwdEl = document.getElementById('be-agent-password');
  if (pwdEl) {
    pwdEl.value = '';
    pwdEl.required = !agent;
  }

  var activeEl = document.getElementById('be-agent-is-active');
  if (activeEl) activeEl.checked = agent ? agent.isActive !== false : true;

  var currentAvatar = (agent && agent.avatar_url) ? agent.avatar_url : '';
  pendingAgentAvatarDataUrl = currentAvatar;
  var avatarInp = document.getElementById('be-agent-avatar-input');
  if (avatarInp) avatarInp.value = '';
  var avatarUrlInp = document.getElementById('be-agent-avatar-url');
  if (avatarUrlInp) avatarUrlInp.value = currentAvatar;
  updateAgentAvatarPreview();

  var catalogOpts = (ag.catalogs || []).map(function (c) { return { value: c.id, label: c.name }; });
  renderCheckboxGroup('be-agent-catalogs-group', catalogOpts, (agent && agent.assignedCatalogIds) || [], 'Crea prima un catalogo');

  var brandOpts = getAgencyAllBrands(ag).map(function (b) { return { value: b.id, label: b.name }; });
  renderCheckboxGroup('be-agent-brands-group', brandOpts, (agent && agent.assignedBrandIds) || [], 'Nessun marchio disponibile');

  var allSectors = ag.sectorCategories || DEFAULT_SECTORS;
  renderCheckboxGroup('be-agent-sectors-group', allSectors, (agent && agent.categories) || [], 'Nessun settore disponibile');

  var allTypes = (ag.productTypes || DEFAULT_TYPES).map(function (t) { return t.name; });
  renderCheckboxGroup('be-agent-types-group', allTypes, (agent && agent.categoryKeys) || [], 'Nessuna tipologia disponibile');

  var zoneInp = document.getElementById('be-agent-zones');
  if (zoneInp) zoneInp.value = (agent && agent.zones) ? agent.zones.join(', ') : '';

  document.getElementById('modal-be-agent').classList.remove('hidden');
  if (window.lucide && typeof window.lucide.createIcons === 'function') window.lucide.createIcons();
}

async function saveBackendAgent(e) {
  e.preventDefault();
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
  var ag = getCurrentAgency();
  var id = document.getElementById('be-agent-id').value || null;
  var fullName = document.getElementById('be-agent-name').value.trim();
  var email = document.getElementById('be-agent-email').value.trim().toLowerCase();
  var phoneEl = document.getElementById('be-agent-phone');
  var waEl = document.getElementById('be-agent-whatsapp');
  var pwdEl = document.getElementById('be-agent-password');
  var activeEl = document.getElementById('be-agent-is-active');
  var urlInputEl = document.getElementById('be-agent-avatar-url');

  var phone = (phoneEl && phoneEl.value) ? phoneEl.value.trim() : null;
  var whatsapp = (waEl && waEl.value) ? waEl.value.trim() : null;
  var password = (pwdEl && pwdEl.value) ? pwdEl.value : '';
  var isActive = activeEl ? activeEl.checked : true;

  var urlInputVal = (urlInputEl && urlInputEl.value) ? urlInputEl.value.trim() : '';
  var finalAvatarUrl = (urlInputVal || pendingAgentAvatarDataUrl || '').trim() || null;

  var catalogIds = getCheckedValues('be-agent-catalogs-group');
  var brandIds = getCheckedValues('be-agent-brands-group');
  var selectedSectors = getCheckedValues('be-agent-sectors-group');
  var selectedTypes = getCheckedValues('be-agent-types-group');

  var zonesRaw = ((document.getElementById('be-agent-zones') && document.getElementById('be-agent-zones').value) || '')
    .split(',')
    .map(function (z) { return z.trim(); })
    .filter(Boolean);
  var zoneStr = zonesRaw.length ? zonesRaw.join(', ') : null;

  var sectorsPayload = [];
  if (selectedSectors.length && selectedTypes.length) {
    selectedSectors.forEach(function (sector_key) {
      selectedTypes.forEach(function (category_key) {
        sectorsPayload.push({ sector_key: sector_key, category_key: category_key, zone: zoneStr });
      });
    });
  } else if (selectedSectors.length) {
    selectedSectors.forEach(function (sector_key) {
      sectorsPayload.push({ sector_key: sector_key, category_key: '', zone: zoneStr });
    });
  } else if (selectedTypes.length) {
    selectedTypes.forEach(function (category_key) {
      sectorsPayload.push({ sector_key: '*', category_key: category_key, zone: zoneStr });
    });
  }

  var reqPayload = {
    agency_id: ag.id,
    role: 'agent',
    full_name: fullName,
    email: email,
    is_active: isActive,
    avatar_url: finalAvatarUrl,
    phone: phone,
    whatsapp: whatsapp,
    catalog_ids: catalogIds,
    brand_ids: brandIds,
    sectors: sectorsPayload
  };

  if (id) {
    reqPayload.id = id;
    reqPayload.mode = 'update';
  }
  if (password && password.trim().length >= 6) {
    reqPayload.password = password.trim();
  }

  try {
    await invokeCreateStaffUserEdgeFunction(reqPayload);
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
  var ag = getCurrentAgency();
  var agent = (ag.agents || []).find(function (a) { return a.id === agentId; });
  if (!agent) return;
  try {
    await updateTeamMemberProfile(agent.id, { is_active: !agent.isActive });
    await syncWorkspaceIntoAppState();
    renderBackendAgentsTab();
    showToast('Agente ' + (!agent.isActive ? 'attivato' : 'disattivato'));
  } catch (err) {
    showToast(err.message || 'Errore aggiornamento stato agente');
  }
}

function deleteBackendAgent(agentId) {
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
  var ag = getCurrentAgency();
  var agent = (ag.agents || []).find(function (a) { return a.id === agentId; });
  if (!agent) return;

  openGenericDeleteModal(
    'Sei sicuro di voler cancellare l\'agente "' + agent.name + '" (' + agent.email + ')?',
    async function () {
      try {
        if (window.sbClient && ag.id) {
          await Promise.all([
            window.sbClient.from('agent_catalogs').delete().eq('agent_id', agent.id).eq('agency_id', ag.id),
            window.sbClient.from('agent_brands').delete().eq('agent_id', agent.id).eq('agency_id', ag.id),
            window.sbClient.from('agent_sectors').delete().eq('agent_id', agent.id).eq('agency_id', ag.id)
          ]);

          var delRes = await window.sbClient
            .from('profiles')
            .delete()
            .eq('id', agent.id)
            .eq('agency_id', ag.id);

          if (delRes.error) {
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
  );
}

// ============================================================================
// 8. IMPORT / EXPORT CSV
// ============================================================================
function openBackendCsvModal(mode) {
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
  activeCsvMode = mode;
  var ag = getCurrentAgency();
  document.getElementById('modal-csv-filename').textContent = 'Nessun file selezionato • Puoi anche incollare o modificare il testo qui sotto';
  var fileInput = document.getElementById('modal-csv-file-input');
  if (fileInput) fileInput.value = '';

  if (mode === 'products') {
    document.getElementById('modal-csv-title').textContent = 'CSV 1 Prodotti (Importa / Esporta)';
    document.getElementById('modal-csv-hint').textContent = 'Colonne: ISBN;Marchio;Titolo;Settore(Primaria/SS1/SS2/Università);Tipologia(Scolastica/Parascolastica/Vacanze/INVALSI);Classi;Autori';
    var cat = getActiveCatalog(ag);
    var lines = ['ISBN;Marchio;Titolo;Settore;Tipologia;Classi;Autori'];
    (cat ? cat.products : []).forEach(function (p) {
      lines.push([p.isbn, p.brand, p.title, p.sectorCategory, p.productType, p.classes, p.authors].join(';'));
    });
    document.getElementById('modal-csv-textarea').value = lines.join('\n');
  } else {
    document.getElementById('modal-csv-title').textContent = 'CSV 2 Zone & Agenti (Esporta)';
    document.getElementById('modal-csv-hint').textContent = 'Colonne: Nome;Email;Telefono;WhatsApp;Marchi;Settori;Tipologie;Zone';
    var aLines = ['Nome;Email;Telefono;WhatsApp;Marchi;Settori;Tipologie;Zone'];
    (ag.agents || []).forEach(function (a) {
      aLines.push([
        a.name,
        a.email,
        a.phone || '',
        a.whatsapp || '',
        (a.brands || []).join(','),
        (a.categories || []).join(','),
        (a.categoryKeys || []).join(','),
        (a.zones || []).join(',')
      ].join(';'));
    });
    document.getElementById('modal-csv-textarea').value = aLines.join('\n');
  }
  document.getElementById('modal-be-csv').classList.remove('hidden');
  if (window.lucide && typeof window.lucide.createIcons === 'function') window.lucide.createIcons();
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
  var file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
  if (file) readCsvFileIntoTextarea(file);
}

function handleCsvFileUpload(e) {
  var file = e.target && e.target.files && e.target.files[0];
  if (file) readCsvFileIntoTextarea(file);
}

function readCsvFileIntoTextarea(file) {
  var reader = new FileReader();
  reader.onload = function (ev) {
    document.getElementById('modal-csv-textarea').value = ev.target.result || '';
    document.getElementById('modal-csv-filename').textContent = 'File caricato: ' + file.name;
    showToast('File "' + file.name + '" caricato. Premi "Importa Dati" per confermare.');
  };
  reader.readAsText(file, 'UTF-8');
}

async function importCurrentCsvModal() {
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
  var ag = getCurrentAgency();
  var raw = document.getElementById('modal-csv-textarea').value.trim();
  if (!raw) return;
  var lines = raw.split(/\r?\n/).filter(Boolean);
  var dataLines = lines.slice(1);

  if (activeCsvMode === 'products') {
    var cat = getActiveCatalog(ag);
    if (!cat) {
      var created = await saveCatalogRecord({
        title: 'Catalogo Importato CSV',
        sector_category: ag.sectorCategories[0] || 'Primaria',
        is_published: true,
        public_slug: 'csv-' + Date.now().toString(36)
      });
      await syncWorkspaceIntoAppState();
      cat = getActiveCatalog(getCurrentAgency(), created.id);
    }

    var imported = 0;
    for (var i = 0; i < dataLines.length; i++) {
      var cols = dataLines[i].split(';').map(function (s) { return (s || '').trim(); });
      var isbn = cols[0] || '';
      var brand = cols[1] || '';
      var title = cols[2] || '';
      var sector = cols[3] || '';
      var type = cols[4] || '';
      var classes = cols[5] || '';
      var authors = cols[6] || '';
      if (!title) continue;

      var sectorCategory = sector || ag.sectorCategories[0] || 'Primaria';
      var productType = type || (ag.productTypes[0] && ag.productTypes[0].name) || 'Scolastica';
      var existing = cat.products.find(function (p) { return isbn && p.isbn === isbn; });

      var brandId = existing ? existing.brandId : null;
      var normalizedBrandName = brand || 'Editore';
      if (brand) {
        var currentBrands = getAgencyAllBrands(getCurrentAgency());
        var foundB = currentBrands.find(function (b) { return normalizeBrandKey(b.name) === normalizeBrandKey(brand); });
        if (foundB) {
          brandId = foundB.id;
          normalizedBrandName = foundB.name;
        } else {
          var createdB = await createAgencyBrandRecord({ name: brand });
          brandId = createdB.id;
          normalizedBrandName = createdB.name;
        }
      }

      await saveProductRecord({
        catalog_id: cat.id,
        brand_id: brandId,
        title: title,
        description: existing ? existing.description : '',
        product_type: productType,
        images_json: existing ? existing.covers : ['https://placehold.co/320x440/007AFF/FFFFFF?text=' + encodeURIComponent(title.slice(0, 16))],
        existing_images_json: existing ? existing.rawImagesJson : null,
        specs: { isbn: isbn, brand: normalizedBrandName, sectorCategory: sectorCategory, classes: classes, authors: authors },
        links: (existing && existing.externalLinks) || {},
        order_enabled: isProductTypeOrderable(ag, productType),
        allow_public_copies: existing ? existing.allowPublicCopies : false,
        is_public: existing ? existing.isPublic : true
      }, existing ? existing.id : null);
      imported++;
    }

    await syncWorkspaceIntoAppState();
    closeModal('modal-be-csv');
    renderBackendCatalogTab();
    showToast(imported + ' prodotti importati su Supabase');
  }
}

function exportCurrentCsvModal() {
  var content = document.getElementById('modal-csv-textarea').value;
  var blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  var url = URL.createObjectURL(blob);
  var a = document.createElement('a');
  a.href = url;
  a.download = activeCsvMode === 'products' ? 'catalogo_prodotti.csv' : 'zone_agenti.csv';
  a.click();
  URL.revokeObjectURL(url);
}

// ============================================================================
// 9. ANALISI & ORDINI / RICHIESTE COPIE
// ============================================================================
function normalizeOrderIsoDate(o) {
  if (o.isoDate) return o.isoDate;
  var m = String(o.createdAt || '').match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  return m ? (m[3] + '-' + m[2] + '-' + m[1]) : '';
}

function clearOrdersDateFilter() {
  var input = document.getElementById('be-orders-date-filter');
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
  var filterSel = document.getElementById('be-orders-agent-filter');
  var selectedAgent = filterSel ? (filterSel.value || 'ALL') : 'ALL';
  var dateInput = document.getElementById('be-orders-date-filter');
  var selectedDate = dateInput ? (dateInput.value || '') : '';
  return (ag.orders || []).filter(function (o) {
    if (selectedAgent !== 'ALL' && o.agentName !== selectedAgent) return false;
    if (selectedDate && normalizeOrderIsoDate(o) !== selectedDate) return false;
    return true;
  });
}

function renderBackendAnalytics() {
  if (!appState.session || appState.session.role === 'agent') return;
  var ag = getCurrentAgency();
  var filterSel = document.getElementById('be-orders-agent-filter');
  var selectedAgent = filterSel.value || 'ALL';
  filterSel.innerHTML = '<option value="ALL">Tutti gli agenti</option>' +
    ag.agents.map(function (a) {
      var sel = a.name === selectedAgent ? ' selected' : '';
      return '<option value="' + a.name + '"' + sel + '>' + a.name + '</option>';
    }).join('');

  var dateInput = document.getElementById('be-orders-date-filter');
  var clearDateBtn = document.getElementById('be-orders-date-clear');
  if (clearDateBtn) clearDateBtn.classList.toggle('hidden', !(dateInput && dateInput.value));

  var orders = getFilteredAgencyOrders(ag);
  var totalCopies = orders.reduce(function (acc, o) { return acc + Number(o.qty || 0); }, 0);

  document.getElementById('be-kpi-grid').innerHTML =
    '<div class="bg-white rounded-2xl border border-ios-sep p-3">' +
      '<div class="text-[10px] font-bold text-ios-muted uppercase">Richieste / Ordini</div>' +
      '<div class="text-xl font-black text-ios-ink tabular-nums mt-0.5">' + orders.length + '</div>' +
    '</div>' +
    '<div class="bg-white rounded-2xl border border-ios-sep p-3">' +
      '<div class="text-[10px] font-bold text-ios-muted uppercase">Copie Totali</div>' +
      '<div class="text-xl font-black text-ios-blue tabular-nums mt-0.5">' + totalCopies + '</div>' +
    '</div>' +
    '<div class="bg-white rounded-2xl border border-ios-sep p-3">' +
      '<div class="text-[10px] font-bold text-ios-muted uppercase">Cataloghi</div>' +
      '<div class="text-xl font-black text-ios-orange tabular-nums mt-0.5">' + ag.catalogs.length + '</div>' +
    '</div>' +
    '<div class="bg-white rounded-2xl border border-ios-sep p-3">' +
      '<div class="text-[10px] font-bold text-ios-muted uppercase">Agenti Attivi</div>' +
      '<div class="text-xl font-black text-ios-greenDark tabular-nums mt-0.5">' + ag.agents.length + '</div>' +
    '</div>';

  var ordersList = document.getElementById('be-orders-list');
  if (!orders.length) {
    ordersList.innerHTML = '<div class="text-center py-6 text-xs text-ios-muted">Nessun ordine o richiesta copie trovato per i filtri selezionati.</div>';
  } else {
    ordersList.innerHTML = orders.map(function (o) {
      var currentStatus = ORDER_STATUSES.indexOf(o.status) !== -1 ? o.status : 'Nuovo';
      var badgeCls = getOrderStatusBadgeClass(currentStatus);
      var sourceLabel = o.source === 'public_copy_request' ? 'Richiesta Pubblica' : 'Ordine';
      var comunePart = o.comune ? (' • <strong>' + o.comune + '</strong>') : '';
      var optsHtml = ORDER_STATUSES.map(function (st) {
        var sel = st === currentStatus ? ' selected' : '';
        return '<option value="' + st + '"' + sel + '>' + st + '</option>';
      }).join('');

      return (
        '<div class="p-3 rounded-2xl bg-ios-bg border border-ios-sep flex flex-wrap items-center justify-between gap-3">' +
          '<div class="flex items-center gap-3 min-w-0 flex-1">' +
            '<img src="' + (o.photo || o.cover) + '" alt="Copertina" class="w-12 h-16 object-cover rounded-xl border border-ios-hairline shrink-0" />' +
            '<div class="min-w-0 space-y-0.5">' +
              '<div class="flex flex-wrap items-center gap-1.5 text-[10px] font-bold text-ios-muted">' +
                '<span>' + o.createdAt + '</span>' +
                '<span>• ' + sourceLabel + '</span>' +
                '<span>• Agente: <strong class="text-ios-ink">' + o.agentName + '</strong></span>' +
                '<span class="px-2 py-0.5 rounded-full border text-[10px] font-extrabold ' + badgeCls + '">' + currentStatus + '</span>' +
              '</div>' +
              '<div class="text-xs font-black text-ios-ink truncate">' + o.title + '</div>' +
              '<div class="text-[11px] text-ios-ink">' + o.teacher + ' • ' + o.school + comunePart + '</div>' +
            '</div>' +
          '</div>' +
          '<div class="flex flex-wrap items-center gap-2 shrink-0">' +
            '<label class="flex items-center gap-1 bg-white border border-ios-hairline rounded-xl px-2 py-1 text-[11px] font-bold text-ios-ink">' +
              '<span class="text-ios-muted">Copie:</span>' +
              '<input type="number" min="1" value="' + o.qty + '" onchange="updateOrderQuantity(\'' + o.id + '\', this.value, \'' + o.source + '\')" class="w-12 text-center font-extrabold text-ios-ink bg-transparent focus:outline-none" />' +
            '</label>' +
            '<select onchange="handleBackendOrderStatusChange(\'' + o.id + '\', this.value, \'' + o.source + '\')" class="text-[11px] font-extrabold rounded-xl px-2.5 py-1.5 border ' + badgeCls + ' focus:outline-none">' +
              optsHtml +
            '</select>' +
            '<button type="button" onclick="printSingleOrder(\'' + o.id + '\')" class="bg-white border border-ios-hairline text-ios-ink font-bold text-[11px] px-2.5 py-1.5 rounded-xl flex items-center gap-1">' +
              '<i data-lucide="printer" class="w-3.5 h-3.5"></i>' +
              '<span>Stampa</span>' +
            '</button>' +
          '</div>' +
        '</div>'
      );
    }).join('');
  }

  var ratingsList = document.getElementById('be-ratings-list');
  ratingsList.innerHTML = '<div class="text-xs text-ios-muted">Sincronizzato con Supabase.</div>';
  if (window.lucide && typeof window.lucide.createIcons === 'function') window.lucide.createIcons();
}

async function updateOrderQuantity(orderId, rawQty, source) {
  if (!window.sbClient) return;
  var qty = Math.max(1, parseInt(rawQty, 10) || 1);
  var tableName = (source || 'order') === 'public_copy_request' ? 'public_copy_requests' : 'orders';
  var res = await window.sbClient.from(tableName).update({ quantity: qty }).eq('id', orderId);
  if (res.error) {
    showToast(mapSupabaseErrorToItalian(res.error));
    return;
  }
  await syncWorkspaceIntoAppState();
  renderBackendAnalytics();
  showToast('Quantità aggiornata a ' + qty + ' copie');
}

async function handleBackendOrderStatusChange(orderId, newStatus, source) {
  var dbStatus = UI_TO_DB_STATUS[newStatus] || 'new';
  try {
    await updateOrderStatus(orderId, dbStatus, null, source || 'order');
    await syncWorkspaceIntoAppState();
    renderBackendAnalytics();
    showToast('Stato aggiornato a "' + newStatus + '" su Supabase');
  } catch (err) {
    showToast(err.message || 'Errore aggiornamento stato');
  }
}

function printSingleOrder(orderId) {
  var ag = getCurrentAgency();
  var o = ag.orders.find(function (x) { return x.id === orderId; });
  if (!o) return;
  var w = window.open('', '_blank', 'width=720,height=840');
  if (!w) return;
  w.document.write(
    '<html><head><title>Ordine ' + o.isbn + '</title></head>' +
    '<body style="font-family:sans-serif;padding:24px;color:#1C1C1E;">' +
      '<h2>' + ag.name + ' – Scheda Richiesta Copie</h2>' +
      '<p><strong>Stato Ordine:</strong> ' + (o.status || 'Nuovo') + '</p>' +
      '<p><strong>Data e Ora:</strong> ' + o.createdAt + '</p>' +
      '<p><strong>Titolo:</strong> ' + o.title + ' (ISBN: ' + o.isbn + ')</p>' +
      '<p><strong>Quantità:</strong> ' + o.qty + ' copie</p>' +
      '<p><strong>Insegnante:</strong> ' + o.teacher + '</p>' +
      '<p><strong>Scuola / Plesso:</strong> ' + o.school + '</p>' +
      '<p><strong>Comune:</strong> ' + o.comune + '</p>' +
      '<p><strong>Agente di riferimento:</strong> ' + o.agentName + '</p>' +
      '<img src="' + (o.photo || o.cover) + '" style="max-height:240px;border-radius:12px;margin-top:12px;" />' +
      '<script>window.onload=function(){window.print();}<\/script>' +
    '</body></html>'
  );
  w.document.close();
}

function printAllOrdersReport() {
  window.print();
}

function exportOrdersCsv() {
  var ag = getCurrentAgency();
  var filtered = getFilteredAgencyOrders(ag);
  var rows = ['Data_Ora;Tipo;Stato;ISBN;Titolo;Copie;Insegnante;Scuola;Comune;Agente'];
  filtered.forEach(function (o) {
    var tipo = o.source === 'public_copy_request' ? 'Richiesta Pubblica' : 'Ordine';
    rows.push([o.createdAt, tipo, o.status || 'Nuovo', o.isbn, o.title, o.qty, o.teacher, o.school, o.comune, o.agentName].join(';'));
  });
  var blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
  var url = URL.createObjectURL(blob);
  var a = document.createElement('a');
  a.href = url;
  a.download = 'ordini_agenzia.csv';
  a.click();
  URL.revokeObjectURL(url);
}

// ============================================================================
// 10. IMPOSTAZIONI AGENZIA & ACCOUNT MAGAZZINO
// ============================================================================
function renderBackendSettings() {
  var ag = getCurrentAgency();
  document.getElementById('set-agency-name').value = ag.name || '';
  document.getElementById('set-agency-piva').value = ag.piva || '';
  var agPhoneEl = document.getElementById('set-agency-phone');
  if (agPhoneEl) agPhoneEl.value = ag.phone || '';
  var admPhoneEl = document.getElementById('set-admin-phone');
  if (admPhoneEl) admPhoneEl.value = ag.adminPhone || '';
  document.getElementById('set-admin-name').value = ag.adminName || '';
  document.getElementById('set-admin-email').value = ag.adminEmail || '';
  document.getElementById('set-orders-email').value = ag.ordersEmail || ag.adminEmail || '';

  var wh = ag.warehouseAccount;
  document.getElementById('wh-fullname').value = wh ? wh.name : '';
  document.getElementById('wh-email').value = wh ? wh.email : '';
  var whPhoneEl = document.getElementById('wh-phone');
  if (whPhoneEl) whPhoneEl.value = wh ? (wh.phone || '') : '';
  var whWaEl = document.getElementById('wh-whatsapp');
  if (whWaEl) whWaEl.value = wh ? (wh.whatsapp || '') : '';
  document.getElementById('wh-password').value = '';
  document.getElementById('wh-password-confirm').value = '';
  document.getElementById('wh-delete-btn').classList.toggle('hidden', !wh);

  var agentsPwdContainer = document.getElementById('set-agents-passwords-list');
  if (!ag.agents.length) {
    agentsPwdContainer.innerHTML = '<div class="text-xs text-ios-muted">Nessun agente registrato.</div>';
  } else {
    agentsPwdContainer.innerHTML = ag.agents.map(function (a) {
      var details = [a.email, a.phone ? ('Tel: ' + a.phone) : '', a.whatsapp ? ('WA: ' + a.whatsapp) : ''].filter(Boolean).join(' • ');
      var statusCls = a.isActive ? 'text-ios-greenDark' : 'text-ios-red';
      return (
        '<div class="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-2xl bg-ios-bg border border-ios-sep">' +
          '<div class="min-w-0">' +
            '<div class="text-xs font-black text-ios-ink truncate">' + a.name + '</div>' +
            '<div class="text-[11px] text-ios-muted truncate">' + details + '</div>' +
          '</div>' +
          '<span class="text-[11px] font-bold ' + statusCls + '">' + (a.isActive ? 'Attivo' : 'Bloccato') + '</span>' +
        '</div>'
      );
    }).join('');
  }
}

async function saveAgencySettings(e) {
  e.preventDefault();
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
  var ag = getCurrentAgency();
  var agPhoneEl = document.getElementById('set-agency-phone');
  var admPhoneEl = document.getElementById('set-admin-phone');
  var admNameEl = document.getElementById('set-admin-name');

  var agencyPhone = (agPhoneEl && agPhoneEl.value) ? agPhoneEl.value.trim() : null;
  var adminPhone = (admPhoneEl && admPhoneEl.value) ? admPhoneEl.value.trim() : null;
  var adminName = (admNameEl && admNameEl.value) ? admNameEl.value.trim() : '';

  try {
    await updateAgencySettings({
      name: document.getElementById('set-agency-name').value.trim(),
      vat_number: document.getElementById('set-agency-piva').value.trim().toUpperCase(),
      contact_email: document.getElementById('set-orders-email').value.trim(),
      phone: agencyPhone
    });

    var adminProfileId = (window.currentAuthContext && window.currentAuthContext.profile) ? window.currentAuthContext.profile.id : null;
    if (adminProfileId) {
      await updateTeamMemberProfile(adminProfileId, {
        full_name: adminName || ag.adminName,
        phone: adminPhone
      });
    }

    await syncWorkspaceIntoAppState();
    openBackendScreen();
    showToast('Dati agenzia e recapiti aggiornati su Supabase');
  } catch (err) {
    showToast(err.message || 'Errore aggiornamento dati agenzia');
  }
}

async function saveWarehouseAccount(e) {
  e.preventDefault();
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
  var ag = getCurrentAgency();
  var fullName = document.getElementById('wh-fullname').value.trim();
  var email = document.getElementById('wh-email').value.trim().toLowerCase();
  var whPhoneEl = document.getElementById('wh-phone');
  var whWaEl = document.getElementById('wh-whatsapp');
  var phone = (whPhoneEl && whPhoneEl.value) ? whPhoneEl.value.trim() : null;
  var whatsapp = (whWaEl && whWaEl.value) ? whWaEl.value.trim() : null;
  var pwd = document.getElementById('wh-password').value;
  var pwdConf = document.getElementById('wh-password-confirm').value;

  if (pwd && pwd.length < 6) {
    showToast('La password magazzino deve avere almeno 6 caratteri');
    return;
  }
  if (pwd && pwd !== pwdConf) {
    showToast('Le password magazzino non coincidono');
    return;
  }

  var whPayload = {
    agency_id: ag.id,
    role: 'warehouse',
    full_name: fullName,
    email: email,
    phone: phone,
    whatsapp: whatsapp,
    avatar_url: (ag.warehouseAccount && ag.warehouseAccount.avatar_url) || null,
    is_active: true
  };
  if (ag.warehouseAccount && ag.warehouseAccount.id) {
    whPayload.id = ag.warehouseAccount.id;
    whPayload.mode = 'update';
  }
  if (pwd && pwd.trim().length >= 6) {
    whPayload.password = pwd.trim();
  }

  try {
    await invokeCreateStaffUserEdgeFunction(whPayload);
    await syncWorkspaceIntoAppState();
    renderBackendSettings();
    showToast('Account magazzino salvato su Supabase');
  } catch (err) {
    showToast(err.message || 'Errore salvataggio account magazzino');
  }
}

function confirmDeleteWarehouseAccount() {
  try { assertBackendAuthorized(); } catch (err) { showToast(err.message); return; }
  var ag = getCurrentAgency();
  if (!ag.warehouseAccount || !ag.warehouseAccount.id) return;
  openGenericDeleteModal(
    'Sei sicuro di voler disattivare l\'account magazzino "' + ag.warehouseAccount.name + '"?',
    async function () {
      try {
        await updateTeamMemberProfile(ag.warehouseAccount.id, { is_active: false });
        await syncWorkspaceIntoAppState();
        renderBackendSettings();
        showToast('Account magazzino disattivato');
      } catch (err) {
        showToast(err.message || 'Errore disattivazione account magazzino');
      }
    }
  );
}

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
window.quickCreateBrandFromProductModal = quickCreateBrandFromProductModal;
window.renameAgencyBrandUi = renameAgencyBrandUi;
window.removeAgencyBrandUi = removeAgencyBrandUi;
window.openGenericDeleteModal = openGenericDeleteModal;
window.closeGenericDeleteModal = closeGenericDeleteModal;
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
window.confirmDeleteWarehouseAccount = confirmDeleteWarehouseAccount;
