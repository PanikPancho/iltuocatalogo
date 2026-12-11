// ============================================================================
// TRACCIAMENTO EVENTI (CONDIVISIONI ANONIME/PUBBLICHE & CONTATTI TELEFONICI)
// Dipendenze: js/supabase-client.js
// ============================================================================
(function () {
  const TRACKING_COOLDOWN_MS = 10000; // Anti-spam: 10 secondi per la stessa risorsa
  const recentTrackedEvents = new Map();

  function resolveSupabaseClient() {
    if (window.sbClient) return window.sbClient;
    if (typeof window.getSupabaseClient === 'function') {
      try {
        return window.getSupabaseClient();
      } catch (_) {
        return null;
      }
    }
    return null;
  }

  function canRegisterTrackingEvent(dedupKey) {
    const now = Date.now();
    const lastTimestamp = recentTrackedEvents.get(dedupKey) || 0;
    if (now - lastTimestamp < TRACKING_COOLDOWN_MS) return false;
    recentTrackedEvents.set(dedupKey, now);
    return true;
  }

  async function resolveCurrentUserId(sb) {
    if (window.currentAuthContext?.user?.id) {
      return window.currentAuthContext.user.id;
    }
    if (!sb?.auth?.getSession) return null;
    try {
      const { data } = await sb.auth.getSession();
      return data?.session?.user?.id || null;
    } catch (_) {
      return null;
    }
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
    const sb = resolveSupabaseClient();
    if (!sb || !agencyId || !eventType) return;

    const dedupKey = `${eventType}:${agencyId}:${catalogId || ''}:${productId || ''}:${agentId || ''}`;
    if (!canRegisterTrackingEvent(dedupKey)) return;

    const currentUserId = await resolveCurrentUserId(sb);

    const payload = {
      agency_id: agencyId,
      user_id: currentUserId,
      level: 'info',
      event_type: eventType,
      message: JSON.stringify({
        catalog_id: catalogId || null,
        product_id: productId || null,
        agent_id: agentId || null,
        anonymous: !currentUserId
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

  /**
   * Condivide un catalogo e registra l'evento (anche da link pubblico/anonimo).
   */
  async function shareAndTrackCatalog({
    agencyId,
    catalogId = null,
    agentId = null,
    title = 'Catalogo',
    url = window.location.href
  }) {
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
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }

    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(url).catch(() => {});
    }
    if (typeof window.showToast === 'function') {
      window.showToast('Link catalogo copiato per la condivisione');
    }
  }

  /**
   * Condivide una singola scheda prodotto e registra l'evento.
   */
  async function shareAndTrackProduct({
    agencyId,
    catalogId = null,
    productId,
    agentId = null,
    title = 'Scheda Prodotto',
    url = window.location.href
  }) {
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
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }

    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(url).catch(() => {});
    }
    if (typeof window.showToast === 'function') {
      window.showToast('Link prodotto copiato per la condivisione');
    }
  }

  /**
   * Registra un contatto telefonico lato agenzia/agente prima di aprire tel:.
   */
  function trackAgencyPhoneContact({ agencyId, agentId = null, phoneNumber = '' }) {
    trackPlatformEvent({
      eventType: 'phone_contact',
      agencyId,
      agentId
    });

    if (phoneNumber) {
      window.location.href = `tel:${String(phoneNumber).replace(/\s+/g, '')}`;
    }
  }

  window.trackingModule = {
    trackPlatformEvent,
    shareAndTrackCatalog,
    shareAndTrackProduct,
    trackAgencyPhoneContact
  };

  window.trackPlatformEvent = trackPlatformEvent;
  window.shareAndTrackCatalog = shareAndTrackCatalog;
  window.shareAndTrackProduct = shareAndTrackProduct;
  window.trackAgencyPhoneContact = trackAgencyPhoneContact;
})();
