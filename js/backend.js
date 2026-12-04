// ============================================================================
// BLOCCO 3 – BACKEND AGENZIA & MAGAZZINO (CATALOGHI, PRODOTTI, TEAM, ORDINI)
// Dipendenze: js/supabase-client.js, js/auth.js (window.currentAuthContext)
// ============================================================================

window.agencyWorkspaceState = {
  agency: null,
  catalogs: [],
  products: [],
  teamProfiles: [],
  orders: []
};

/**
 * Helper interno per recuperare l'agency_id corrente in sicurezza.
 */
function getCurrentAgencyIdOrThrow() {
  const agencyId = window.currentAuthContext?.profile?.agency_id;
  if (!agencyId) {
    throw new Error('Nessuna agenzia associata alla sessione corrente.');
  }
  return agencyId;
}

/**
 * Carica in parallelo tutti i dati operativi dell'agenzia corrente
 * (agenzia, cataloghi, prodotti, profili team e ordini).
 */
async function loadAgencyWorkspaceData() {
  if (!window.sbClient) throw new Error('Client Supabase non inizializzato.');
  const agencyId = getCurrentAgencyIdOrThrow();

  const [resAgency, resCatalogs, resProducts, resTeam, resOrders] = await Promise.all([
    window.sbClient.from('agencies').select('*').eq('id', agencyId).single(),
    window.sbClient.from('catalogs').select('*').eq('agency_id', agencyId).order('created_at', { ascending: false }),
    window.sbClient.from('products').select('*').eq('agency_id', agencyId).order('sort_order', { ascending: true }),
    window.sbClient.from('profiles').select('*').eq('agency_id', agencyId).order('created_at', { ascending: false }),
    window.sbClient.from('orders').select('*').eq('agency_id', agencyId).order('created_at', { ascending: false })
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
// 1. AGGIORNAMENTO IMPOSTAZIONI AGENZIA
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

// ============================================================================
// 2. CRUD CATALOGHI (public.catalogs)
// ============================================================================
async function saveCatalogRecord(catalogPayload, catalogId = null) {
  if (!window.sbClient) throw new Error('Client Supabase non inizializzato.');
  const agencyId = getCurrentAgencyIdOrThrow();

  const cleanPayload = {
    agency_id: agencyId,
    title: String(catalogPayload.title || '').trim(),
    description: catalogPayload.description ?? null,
    sector_category: String(catalogPayload.sector_category || '').trim() || null,
    cover_image_url: catalogPayload.cover_image_url ?? null,
    is_published: Boolean(catalogPayload.is_published ?? true),
    public_slug: catalogPayload.public_slug ?? null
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

  // Controllo limite massimo cataloghi configurato sull'agenzia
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

  const cleanPayload = {
    agency_id: agencyId,
    catalog_id: productPayload.catalog_id,
    title: String(productPayload.title || '').trim(),
    subtitle: productPayload.subtitle ?? null,
    description: productPayload.description ?? null,
    product_type: String(productPayload.product_type || '').trim() || null,
    price_label: productPayload.price_label ?? null,
    images: Array.isArray(productPayload.images) ? productPayload.images : [],
    specs: productPayload.specs && typeof productPayload.specs === 'object' ? productPayload.specs : {},
    sort_order: Number(productPayload.sort_order ?? 0),
    order_enabled: Boolean(productPayload.order_enabled ?? true)
  };

  if (!cleanPayload.catalog_id) {
    throw new Error('Seleziona un catalogo di destinazione per il prodotto.');
  }
  if (!cleanPayload.title) {
    throw new Error('Il titolo del prodotto è obbligatorio.');
  }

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
// 4. GESTIONE TEAM AGENZIA (AGENTI & MAGAZZINO SU public.profiles)
// ============================================================================
async function updateTeamMemberProfile(profileId, patch) {
  if (!window.sbClient) throw new Error('Client Supabase non inizializzato.');
  const agencyId = getCurrentAgencyIdOrThrow();

  const allowedPatch = {};
  if (typeof patch.full_name === 'string') allowedPatch.full_name = patch.full_name.trim();
  if (typeof patch.is_active === 'boolean') allowedPatch.is_active = patch.is_active;
  if (patch.role === 'agent' || patch.role === 'warehouse') allowedPatch.role = patch.role;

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

// ============================================================================
// 5. GESTIONE ORDINI / RICHIESTE COPIE LATO AGENZIA & MAGAZZINO (public.orders)
// ============================================================================
async function updateOrderStatus(orderId, nextStatus, warehouseNotes = null) {
  if (!window.sbClient) throw new Error('Client Supabase non inizializzato.');
  const agencyId = getCurrentAgencyIdOrThrow();

  const patch = { status: nextStatus };
  if (warehouseNotes !== null) {
    patch.notes = String(warehouseNotes).trim();
  }

  const { data, error } = await window.sbClient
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
