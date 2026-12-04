// ============================================================================
// TRACCIAMENTO EVENTI (CONDIVISIONI ANONIME/PUBBLICHE & CONTATTI TELEFONICI)
// ============================================================================
const TRACKING_COOLDOWN_MS = 10000; // Anti-spam: 10 secondi per la stessa risorsa
const recentTrackedEvents = new Map();

function canRegisterTrackingEvent(dedupKey) {
  const now = Date.now();
  const lastTimestamp = recentTrackedEvents.get(dedupKey) || 0;
  if (now - lastTimestamp < TRACKING_COOLDOWN_MS) return false;
  recentTrackedEvents.set(dedupKey, now);
  return true;
}

/**
 * Salva un evento in public.system_logs (supporta sia utenti loggati sia visitatori anonimi).
 * @param {Object} params
 * @param {'catalog_shared'|'product_shared'|'phone_contact'} params.eventType
 * @param {string} params.agencyId
 * @param {string|null} [params.catalogId]
 * @param {string|null} [params.productId]
 * @param {string|null} [params.agentId]
 */
async function trackPlatformEvent({
  eventType,
  agencyId,
  catalogId = null,
  productId = null,
  agentId = null
}) {
  if (!window.sbClient || !agencyId || !eventType) return;

  const dedupKey = `${eventType}:${agencyId}:${catalogId || ''}:${productId || ''}`;
  if (!canRegisterTrackingEvent(dedupKey)) return;

  let currentUserId = null;
  try {
    const { data } = await window.sbClient.auth.getUser();
    currentUserId = data?.user?.id || null;
  } catch (_) {
    currentUserId = null;
  }

  const payload = {
    agency_id: agencyId,
    user_id: currentUserId,
    level: 'info',
    event_type: eventType,
    message: JSON.stringify({
      catalog_id: catalogId,
      product_id: productId,
      agent_id: agentId,
      anonymous: !currentUserId
    }),
    resolved: true
  };

  try {
    const { error } = await window.sbClient.from('system_logs').insert(payload);
    if (error) {
      console.warn('[Tracking] Evento non registrato su system_logs:', error.message);
    }
  } catch (err) {
    console.warn('[Tracking] Errore di rete:', err);
  }
}

/**
 * Helper rapido per condividere un catalogo e tracciare l'evento (anche da link pubblico/anonimo).
 */
async function shareAndTrackCatalog({ agencyId, catalogId, agentId = null, title = 'Catalogo', url = window.location.href }) {
  trackPlatformEvent({
    eventType: 'catalog_shared',
    agencyId,
    catalogId,
    agentId
  });

  if (navigator.share) {
    try {
      await navigator.share({ title, text: title, url });
      return;
    } catch (_) {}
  }

  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(url).catch(() => {});
  }
  if (typeof showToast === 'function') {
    showToast('Link catalogo copiato per la condivisione');
  }
}

/**
 * Helper rapido per condividere un singolo prodotto e tracciare l'evento.
 */
async function shareAndTrackProduct({ agencyId, catalogId = null, productId, agentId = null, title = 'Scheda Prodotto', url = window.location.href }) {
  trackPlatformEvent({
    eventType: 'product_shared',
    agencyId,
    catalogId,
    productId,
    agentId
  });

  if (navigator.share) {
    try {
      await navigator.share({ title, text: title, url });
      return;
    } catch (_) {}
  }

  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(url).catch(() => {});
  }
  if (typeof showToast === 'function') {
    showToast('Link prodotto copiato per la condivisione');
  }
}

/**
 * Helper rapido per tracciare un contatto telefonico lato agenzia prima di aprire tel:.
 */
function trackAgencyPhoneContact({ agencyId, agentId = null, phoneNumber = '' }) {
  trackPlatformEvent({
    eventType: 'phone_contact',
    agencyId,
    agentId
  });

  if (phoneNumber) {
    window.location.href = `tel:${phoneNumber.replace(/\s+/g, '')}`;
  }
}
