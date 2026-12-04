// ============================================================================
// BLOCCO 4 – CATALOGO PUBBLICO / AGENTE & INVIO ORDINI (public.orders)
// Dipendenze: js/supabase-client.js, js/tracking.js, js/auth.js
// ============================================================================

window.publicCatalogState = {
  agency: null,
  catalog: null,
  products: []
};

/**
 * Legge eventuali parametri dall'URL (es. ?catalog=ID_O_SLUG oppure ?agency=ID).
 */
function getCatalogRouteParamsFromUrl() {
  const params = new URLSearchParams(window.location.search);
  return {
    catalogParam: params.get('catalog') || params.get('c') || null,
    agencyParam: params.get('agency') || params.get('a') || null,
    agentParam: params.get('agent') || null
  };
}

/**
 * Carica un catalogo pubblicato (per id o public_slug) e tutti i suoi prodotti,
 * funzionando sia per gli agenti autenticati sia per i visitatori pubblici.
 */
async function loadPublicOrAgentCatalogView(catalogIdOrSlug) {
  if (!window.sbClient) throw new Error('Client Supabase non inizializzato.');
  const target = String(catalogIdOrSlug || '').trim();
  if (!target) throw new Error('Identificativo catalogo mancante.');

  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(target);
  const query = window.sbClient
    .from('catalogs')
    .select('*')
    .eq('is_published', true);

  const { data: catalog, error: catError } = isUuid
    ? await query.eq('id', target).single()
    : await query.eq('public_slug', target).single();

  if (catError || !catalog) {
    throw new Error('Catalogo non trovato o non ancora pubblicato.');
  }

  const [resAgency, resProducts] = await Promise.all([
    window.sbClient
      .from('agencies')
      .select('id, name, contact_email, status, can_order_default')
      .eq('id', catalog.agency_id)
      .single(),
    window.sbClient
      .from('products')
      .select('*')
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
 * Invia un ordine / richiesta copie su public.orders (sia da agente loggato sia da cliente pubblico).
 * @param {Object} orderInput
 * @param {string} orderInput.agencyId
 * @param {string} orderInput.productId
 * @param {number} orderInput.quantity
 * @param {string} orderInput.customerName
 * @param {string} [orderInput.customerContact]
 * @param {string} [orderInput.notes]
 */
async function submitProductCopyOrder({
  agencyId,
  productId,
  quantity,
  customerName,
  customerContact = '',
  notes = ''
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

  const payload = {
    agency_id: agencyId,
    product_id: productId,
    agent_id: authProfile?.role === 'agent' ? authUser.id : null,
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
