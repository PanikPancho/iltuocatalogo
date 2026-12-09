// ============================================================================
// TRACCIAMENTO EVENTI (CONDIVISIONI & CONTATTI TELEFONICI)
// ============================================================================
const TRACKING_COOLDOWN_MS = 10000;
const recentTrackedEvents = new Map();

function canRegisterTrackingEvent(dedupKey) {
  const now = Date.now();
  const lastTimestamp = recentTrackedEvents.get(dedupKey) || 0;
  if (now - lastTimestamp < TRACKING_COOLDOWN_MS) return false;
  recentTrackedEvents.set(dedupKey, now);
  return true;
}

async function trackPlatformEvent({
  eventType,
  agencyId,
  catalogId = null,
  productId = null,
  agentId = null
}) {
  let sb = null;
  try {
    sb = typeof window.getSupabaseClient === 'function' ? window.getSupabaseClient() : window.sbClient;
  } catch (_) {
    sb = window.sbClient || null;
  }
  if (!sb || !agencyId || !eventType) return;

  const dedupKey = `${eventType}:${agencyId}:${catalogId || ''}:${productId || ''}`;
  if (!canRegisterTrackingEvent(dedupKey)) return;

  let currentUserId = null;
  try {
    const { data } = await sb.auth.getUser();
    currentUserId = data?.user?.id || null;
  } catch (_) {
    currentUserId = null;
  }

  // La policy system_logs_insert_policy sul DB consente INSERT solo agli utenti authenticated
  if (!currentUserId) return;

  const payload = {
    agency_id: agencyId,
    user_id: currentUserId,
    level: 'info',
    event_type: eventType,
    message: JSON.stringify({
      catalog_id: catalogId,
      product_id: productId,
      agent_id: agentId
    }),
    resolved: true
  };

  try {
    const { error } = await sb.from('system_logs').insert(payload);
    if (error) {
      console.warn('[Tracking] Evento non registrato su system_logs:', error.message);
    }
  } catch (err) {
    console.warn('[Tracking] Errore di rete:', err);
  }
}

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
