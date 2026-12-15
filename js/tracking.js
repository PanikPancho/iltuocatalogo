// ============================================================================
// TRACCIAMENTO EVENTI (CONDIVISIONI ANONIME/PUBBLICHE & CONTATTI TELEFONICI)
// Dipendenze: js/supabase-client.js
// ============================================================================
(function () {
  var TRACKING_COOLDOWN_MS = 10000;
  var recentTrackedEvents = new Map();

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
    var now = Date.now();
    var lastTimestamp = recentTrackedEvents.get(dedupKey) || 0;
    if (now - lastTimestamp < TRACKING_COOLDOWN_MS) return false;
    recentTrackedEvents.set(dedupKey, now);
    return true;
  }

  async function resolveCurrentUserId(sb) {
    if (window.currentAuthContext && window.currentAuthContext.user && window.currentAuthContext.user.id) {
      return window.currentAuthContext.user.id;
    }
    if (!sb || !sb.auth || typeof sb.auth.getSession !== 'function') return null;
    try {
      var res = await sb.auth.getSession();
      return (res && res.data && res.data.session && res.data.session.user && res.data.session.user.id) || null;
    } catch (_) {
      return null;
    }
  }

  function sanitizeTelHref(phoneNumber) {
    var raw = String(phoneNumber || '').trim();
    if (!raw) return '';
    var hasPlus = raw.indexOf('+') === 0;
    var digits = raw.replace(/[^\d]/g, '');
    if (!digits) return '';
    return 'tel:' + (hasPlus ? '+' : '') + digits;
  }

  /**
   * Salva un evento in public.system_logs (supporta sia utenti loggati sia visitatori anonimi).
   */
  async function trackPlatformEvent(params) {
    var opts = params || {};
    var eventType = opts.eventType;
    var agencyId = opts.agencyId;
    var catalogId = opts.catalogId || null;
    var productId = opts.productId || null;
    var agentId = opts.agentId || null;

    var sb = resolveSupabaseClient();
    if (!sb || !agencyId || !eventType) return;

    var dedupKey = [eventType, agencyId, catalogId || '', productId || '', agentId || ''].join(':');
    if (!canRegisterTrackingEvent(dedupKey)) return;

    var currentUserId = await resolveCurrentUserId(sb);

    var payload = {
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
      var res = await sb.from('system_logs').insert(payload);
      if (res && res.error) {
        console.warn('[Tracking] Evento non registrato su system_logs:', res.error.message);
      }
    } catch (err) {
      console.warn('[Tracking] Errore di rete:', err);
    }
  }

  async function shareAndTrackCatalog(params) {
    var opts = params || {};
    var agencyId = opts.agencyId;
    var catalogId = opts.catalogId || null;
    var agentId = opts.agentId || null;
    var title = opts.title || 'Catalogo';
    var url = opts.url || window.location.href;

    trackPlatformEvent({
      eventType: 'catalog_shared',
      agencyId: agencyId,
      catalogId: catalogId,
      agentId: agentId
    });

    if (navigator.share) {
      try {
        await navigator.share({ title: title, text: title, url: url });
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }

    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(url).catch(function () {});
    }
    if (typeof window.showToast === 'function') {
      window.showToast('Link catalogo copiato per la condivisione');
    }
  }

  async function shareAndTrackProduct(params) {
    var opts = params || {};
    var agencyId = opts.agencyId;
    var catalogId = opts.catalogId || null;
    var productId = opts.productId;
    var agentId = opts.agentId || null;
    var title = opts.title || 'Scheda Prodotto';
    var url = opts.url || window.location.href;

    trackPlatformEvent({
      eventType: 'product_shared',
      agencyId: agencyId,
      catalogId: catalogId,
      productId: productId,
      agentId: agentId
    });

    if (navigator.share) {
      try {
        await navigator.share({ title: title, text: title, url: url });
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }

    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(url).catch(function () {});
    }
    if (typeof window.showToast === 'function') {
      window.showToast('Link prodotto copiato per la condivisione');
    }
  }

  async function trackAgencyPhoneContact(params) {
    var opts = params || {};
    var agencyId = opts.agencyId;
    var agentId = opts.agentId || null;
    var phoneNumber = opts.phoneNumber || '';
    var telHref = sanitizeTelHref(phoneNumber);

    var logPromise = trackPlatformEvent({
      eventType: 'phone_contact',
      agencyId: agencyId,
      agentId: agentId
    });

    if (telHref) {
      await Promise.race([
        logPromise,
        new Promise(function (resolve) { setTimeout(resolve, 400); })
      ]);
      window.location.href = telHref;
    }
  }

  window.trackingModule = {
    trackPlatformEvent: trackPlatformEvent,
    shareAndTrackCatalog: shareAndTrackCatalog,
    shareAndTrackProduct: shareAndTrackProduct,
    trackAgencyPhoneContact: trackAgencyPhoneContact
  };

  window.trackPlatformEvent = trackPlatformEvent;
  window.shareAndTrackCatalog = shareAndTrackCatalog;
  window.shareAndTrackProduct = shareAndTrackProduct;
  window.trackAgencyPhoneContact = trackAgencyPhoneContact;
})();
