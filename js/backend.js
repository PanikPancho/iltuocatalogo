// ============================================================================
// BLOCCO 3 – BACKEND AGENZIA & MAGAZZINO (CATALOGHI, PRODOTTI, TEAM, ORDINI)
// Allineato allo schema reale di public.agencies, public.catalogs,
// public.products, public.profiles e public.orders
// ============================================================================

window.agencyWorkspaceState = {
  agency: null,
  catalogs: [],
  products: [],
  teamProfiles: [],
  orders: []
};

function getBackendSb() {
  if (typeof window.getSupabaseClient === 'function') {
    return window.getSupabaseClient();
  }
  if (window.sbClient) return window.sbClient;
  throw new Error('Client Supabase non inizializzato.');
}

function getCurrentAgencyIdOrThrow() {
  const agencyId = window.currentAuthContext?.profile?.agency_id;
  if (!agencyId) {
    throw new Error('Nessuna agenzia associata alla sessione corrente.');
  }
  return agencyId;
}

async function loadAgencyWorkspaceData() {
  const sb = getBackendSb();
  const agencyId = getCurrentAgencyIdOrThrow();

  const [resAgency, resCatalogs, resProducts, resTeam, resOrders] = await Promise.all([
    sb.from('agencies').select('*').eq('id', agencyId).single(),
    sb.from('catalogs').select('*').eq('agency_id', agencyId).order('created_at', { ascending: false }),
    sb.from('products').select('*').eq('agency_id', agencyId).order('sort_order', { ascending: true }),
    sb.from('profiles').select('*').eq('agency_id', agencyId).order('created_at', { ascending: false }),
    sb.from('orders').select('*').eq('agency_id', agencyId).order('created_at', { ascending: false })
  ]);

  const firstErr = resAgency.error || resCatalogs.error || resProducts.error || resTeam.error || resOrders.error;
  if (firstErr) {
    throw new Error(mapSupabaseErrorToItalian(firstErr));
  }

  window.agencyWorkspaceState = {
    agency: resAgency.data || null,
    catalogs: resCatalogs.data || [],
    products: resProducts.data || [],
    teamProfiles: resTeam.data || [],
    orders: resOrders.data || []
  };

  if (window.currentAuthContext && resAgency.data) {
    window.currentAuthContext.agency = resAgency.data;
  }

  return window.agencyWorkspaceState;
}

// ============================================================================
// 1. AGGIORNAMENTO IMPOSTAZIONI AGENZIA (public.agencies)
// ============================================================================
async function updateAgencySettings(patch) {
  const sb = getBackendSb();
  const agencyId = getCurrentAgencyIdOrThrow();

  const allowedPatch = {};
  if (typeof patch.name === 'string' && patch.name.trim()) allowedPatch.name = patch.name.trim();
  if (typeof patch.vat_number === 'string') allowedPatch.vat_number = patch.vat_number.trim().toUpperCase() || null;
  if (typeof patch.contact_email === 'string' && patch.contact_email.trim()) allowedPatch.contact_email = patch.contact_email.trim().toLowerCase();
  if (typeof patch.address === 'string') allowedPatch.address = patch.address.trim() || null;
  if (typeof patch.phone === 'string') allowedPatch.phone = patch.phone.trim() || null;

  const { data, error } = await sb
    .from('agencies')
    .update(allowedPatch)
    .eq('id', agencyId)
    .select('*')
    .single();

  if (error) throw new Error(mapSupabaseErrorToItalian(error));

  window.agencyWorkspaceState.agency = data;
  if (window.currentAuthContext) window.currentAuthContext.agency = data;
  return data;
}

// ============================================================================
// 2. CRUD CATALOGHI (public.catalogs: id, agency_id, title, sector_category, is_published)
// ============================================================================
async function saveCatalogRecord(catalogPayload, catalogId = null) {
  const sb = getBackendSb();
  const agencyId = getCurrentAgencyIdOrThrow();

  const cleanPayload = {
    agency_id: agencyId,
    title: String(catalogPayload.title || '').trim(),
    sector_category: String(catalogPayload.sector_category || 'Primaria').trim(),
    is_published: Boolean(catalogPayload.is_published ?? true)
  };

  if (!cleanPayload.title) {
    throw new Error('Il titolo del catalogo è obbligatorio.');
  }

  if (catalogId) {
    const { data, error } = await sb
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

  const { data, error } = await sb
    .from('catalogs')
    .insert(cleanPayload)
    .select('*')
    .single();

  if (error) throw new Error(mapSupabaseErrorToItalian(error));
  await loadAgencyWorkspaceData();
  return data;
}

async function deleteCatalogRecord(catalogId) {
  const sb = getBackendSb();
  const agencyId = getCurrentAgencyIdOrThrow();

  const { error } = await sb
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
  const sb = getBackendSb();
  const agencyId = getCurrentAgencyIdOrThrow();

  const covers = Array.isArray(productPayload.images)
    ? productPayload.images
    : Array.isArray(productPayload.covers)
    ? productPayload.covers
    : [];

  const meta = {
    isbn: productPayload.isbn || productPayload.specs?.isbn || '',
    brand: productPayload.brand || productPayload.specs?.brand || '',
    sectorCategory: productPayload.sectorCategory || productPayload.specs?.sectorCategory || 'Primaria',
    classes: productPayload.classes || productPayload.specs?.classes || '',
    authors: productPayload.authors || productPayload.specs?.authors || productPayload.subtitle || '',
    description: productPayload.description || ''
  };

  const cleanPayload = {
    agency_id: agencyId,
    catalog_id: productPayload.catalog_id,
    title: String(productPayload.title || '').trim(),
    product_type: String(productPayload.product_type || 'Scolastica').trim(),
    order_enabled: Boolean(productPayload.order_enabled ?? false),
    is_public: productPayload.is_public !== false,
    allow_public_copies: Boolean(productPayload.allow_public_copies ?? false),
    images_json: { covers, meta },
    sort_order: Number(productPayload.sort_order ?? 0)
  };

  if (!cleanPayload.catalog_id) {
    throw new Error('Seleziona un catalogo di destinazione per il prodotto.');
  }
  if (!cleanPayload.title) {
    throw new Error('Il titolo del prodotto è obbligatorio.');
  }

  if (productId) {
    const { data, error } = await sb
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

  const { data, error } = await sb
    .from('products')
    .insert(cleanPayload)
    .select('*')
    .single();

  if (error) throw new Error(mapSupabaseErrorToItalian(error));
  await loadAgencyWorkspaceData();
  return data;
}

async function deleteProductRecord(productId) {
  const sb = getBackendSb();
  const agencyId = getCurrentAgencyIdOrThrow();

  const { error } = await sb
    .from('products')
    .delete()
    .eq('id', productId)
    .eq('agency_id', agencyId);

  if (error) throw new Error(mapSupabaseErrorToItalian(error));
  await loadAgencyWorkspaceData();
  return true;
}

// ============================================================================
// 4. GESTIONE TEAM AGENZIA (public.profiles)
// ============================================================================
async function updateTeamMemberProfile(profileId, patch) {
  const sb = getBackendSb();
  const agencyId = getCurrentAgencyIdOrThrow();

  const allowedPatch = {};
  if (typeof patch.full_name === 'string' && patch.full_name.trim()) allowedPatch.full_name = patch.full_name.trim();
  if (typeof patch.is_active === 'boolean') allowedPatch.is_active = patch.is_active;
  if (patch.role === 'agent' || patch.role === 'warehouse') allowedPatch.role = patch.role;

  const { data, error } = await sb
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

// ============================================================================
// 5. GESTIONE ORDINI / RICHIESTE COPIE (public.orders)
// ============================================================================
async function updateOrderStatus(orderId, nextStatus, warehouseNotes = null) {
  const sb = getBackendSb();
  const agencyId = getCurrentAgencyIdOrThrow();

  const patch = { status: nextStatus };
  if (warehouseNotes !== null) {
    patch.notes = String(warehouseNotes).trim();
  }

  const { data, error } = await sb
    .from('orders')
    .update(patch)
    .eq('id', orderId)
    .eq('agency_id', agencyId)
    .select('*')
    .single();

  if (error) throw new Error(mapSupabaseErrorToItalian(error));
  await loadAgencyWorkspaceData();
  return data;
}
