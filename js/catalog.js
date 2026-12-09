// ============================================================================
// BLOCCO 4 – CATALOGO PUBBLICO / AGENTE & INVIO ORDINI (public.orders)
// Allineato allo schema reale di public.catalogs, public.products e public.orders
// ============================================================================

window.publicCatalogState = {
  agency: null,
  catalog: null,
  products: []
};

function getCatalogSb() {
  if (typeof window.getSupabaseClient === 'function') {
    return window.getSupabaseClient();
  }
  if (window.sbClient) return window.sbClient;
  throw new Error('Client Supabase non inizializzato.');
}

function getCatalogRouteParamsFromUrl() {
  const params = new URLSearchParams(window.location.search);
  return {
    catalogParam: params.get('catalog') || params.get('c') || null,
    agencyParam: params.get('agency') || params.get('a') || null,
    agentParam: params.get('agent') || null
  };
}

async function loadPublicOrAgentCatalogView(catalogId) {
  const sb = getCatalogSb();
  const target = String(catalogId || '').trim();
  if (!target) throw new Error('Identificativo catalogo mancante.');

  const { data: catalog, error: catError } = await sb
    .from('catalogs')
    .select('id, agency_id, title, sector_category, is_published, created_at')
    .eq('is_published', true)
    .eq('id', target)
    .single();

  if (catError || !catalog) {
    throw new Error('Catalogo non trovato o non ancora pubblicato.');
  }

  const [resAgency, resProducts] = await Promise.all([
    sb
      .from('agencies')
      .select('id, name, contact_email, status, can_order_default')
      .eq('id', catalog.agency_id)
      .single(),
    sb
      .from('products')
      .select('id, agency_id, catalog_id, title, product_type, order_enabled, images_json, sort_order, created_at')
      .eq('catalog_id', catalog.id)
      .order('sort_order', { ascending: true })
  ]);

  if (resAgency.error || !resAgency.data) {
    throw new Error('Dati agenzia non disponibili.');
  }
  if (resAgency.data.status === 'suspended') {
    throw new Error('Questo catalogo non è al momento disponibile.');
  }
  if (resProducts.error) {
    throw new Error(mapSupabaseErrorToItalian(resProducts.error));
  }

  window.publicCatalogState = {
    agency: resAgency.data,
    catalog,
    products: resProducts.data || []
  };

  return window.publicCatalogState;
}

/**
 * Invia un ordine / richiesta copie su public.orders
 * Colonne reali: agency_id, agent_id, product_id, quantity, status, notes
 */
async function submitProductCopyOrder({
  agencyId,
  productId,
  quantity,
  customerName,
  customerContact = '',
  notes = ''
}) {
  const sb = getCatalogSb();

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

  let extraObj = {};
  if (typeof notes === 'string' && notes.trim().startsWith('{')) {
    try {
      extraObj = JSON.parse(notes);
    } catch (_) {
      extraObj = { rawNotes: notes.trim() };
    }
  } else if (notes) {
    extraObj = { rawNotes: String(notes).trim() };
  }

  const serializedNotes = JSON.stringify({
    teacher: cleanCustomer,
    contact: String(customerContact || '').trim(),
    school: extraObj.school || String(customerContact || '').trim(),
    comune: extraObj.comune || '',
    photo: extraObj.photo || ''
  });

  const payload = {
    agency_id: agencyId,
    product_id: productId,
    agent_id: authProfile?.role === 'agent' ? authUser.id : null,
    quantity: Math.floor(cleanQty),
    notes: serializedNotes,
    status: 'new'
  };

  const { data, error } = await sb
    .from('orders')
    .insert(payload)
    .select('id, agency_id, product_id, quantity, status, created_at')
    .single();

  if (error) {
    throw new Error(mapSupabaseErrorToItalian(error));
  }

  return data;
}
