// ============================================================================
// MODULO GESTIONE ACCOUNT STAFF (AGENTI & MAGAZZINO) – EDUCALOGO B2B 2026
// Dipendenze: js/supabase-client.js, js/auth.js, js/backend.js
// ============================================================================
(function () {
  function resolveSupabaseClient() {
    if (typeof window.getSupabaseClient === 'function') {
      const client = window.getSupabaseClient();
      if (client) return client;
    }
    if (window.sbClient) {
      return window.sbClient;
    }
    throw new Error('Client Supabase non inizializzato.');
  }

  function formatStaffError(err) {
    if (!err) return 'Errore sconosciuto durante la gestione dell’account staff.';
    if (typeof window.mapSupabaseErrorToItalian === 'function') {
      return window.mapSupabaseErrorToItalian(err);
    }
    return err.message || String(err);
  }

  function normalizeSectorsPayload(rawSectors = []) {
    if (!Array.isArray(rawSectors)) return [];
    const seen = new Set();
    const result = [];

    rawSectors.forEach(item => {
      if (!item || typeof item !== 'object') return;
      const sectorKey = String(item.sector_key || '').trim();
      if (!sectorKey) return;
      const categoryKey = String(item.category_key || '').trim();
      const zone = item.zone !== undefined && item.zone !== null && String(item.zone).trim()
        ? String(item.zone).trim()
        : null;

      const dedupKey = `${sectorKey.toLowerCase()}::${categoryKey.toLowerCase()}`;
      if (seen.has(dedupKey)) return;
      seen.add(dedupKey);

      result.push({
        sector_key: sectorKey,
        category_key: categoryKey,
        zone
      });
    });

    return result;
  }

  /**
   * Crea o aggiorna un utente staff ('agent' o 'warehouse') tramite Edge Function
   * `create-staff-user`, sincronizzando profilo e perimetro RLS dell'agente.
   */
  async function saveStaffAccountViaEdge(input = {}) {
    const sb = resolveSupabaseClient();

    const agencyId =
      input.agency_id ||
      window.currentAuthContext?.profile?.agency_id ||
      (typeof window.getCurrentAgency === 'function' ? window.getCurrentAgency()?.id : null);

    if (!agencyId) {
      throw new Error('Nessuna agenzia attiva associata alla sessione.');
    }

    const role = input.role === 'warehouse' ? 'warehouse' : 'agent';
    const fullName = String(input.full_name || input.name || '').trim();
    const email = String(input.email || '').trim().toLowerCase();
    const id = input.id ? String(input.id).trim() : null;
    const password = input.password ? String(input.password) : undefined;
    const isActive = input.is_active !== undefined ? Boolean(input.is_active) : true;
    const avatarUrl =
      input.avatar_url !== undefined && input.avatar_url !== null && String(input.avatar_url).trim()
        ? String(input.avatar_url).trim()
        : null;

    if (!fullName) {
      throw new Error('Inserisci nome e cognome del referente.');
    }
    if (!id && !email) {
      throw new Error('Inserisci un indirizzo email valido.');
    }
    if (!id && (!password || password.length < 8)) {
      throw new Error('Per un nuovo account la password deve contenere almeno 8 caratteri.');
    }
    if (id && password && password.length < 8) {
      throw new Error('La nuova password deve contenere almeno 8 caratteri.');
    }

    const catalogIds = role === 'agent' && Array.isArray(input.catalog_ids)
      ? Array.from(new Set(input.catalog_ids.map(v => String(v).trim()).filter(Boolean)))
      : [];

    const brandIds = role === 'agent' && Array.isArray(input.brand_ids)
      ? Array.from(new Set(input.brand_ids.map(v => String(v).trim()).filter(Boolean)))
      : [];

    const sectors = role === 'agent'
      ? normalizeSectorsPayload(input.sectors || input.perimeter?.sectors || [])
      : [];

    const body = {
      id,
      agency_id: agencyId,
      full_name: fullName,
      email,
      password,
      role,
      is_active: isActive,
      avatar_url: avatarUrl,
      catalog_ids: catalogIds,
      brand_ids: brandIds,
      sectors,
      perimeter: {
        catalog_ids: catalogIds,
        brand_ids: brandIds,
        sectors
      }
    };

    const { data, error } = await sb.functions.invoke('create-staff-user', { body });

    if (error) {
      throw new Error(formatStaffError(error));
    }
    if (data && data.error) {
      throw new Error(data.error);
    }

    return data;
  }

  /**
   * Attiva o sospende un account staff ('agent' o 'warehouse').
   */
  async function setStaffAccountActive(profileId, isActive) {
    const sb = resolveSupabaseClient();
    const agencyId =
      window.currentAuthContext?.profile?.agency_id ||
      (typeof window.getCurrentAgency === 'function' ? window.getCurrentAgency()?.id : null);

    if (!agencyId || !profileId) {
      throw new Error('Parametri account non validi.');
    }

    const { data, error } = await sb
      .from('profiles')
      .update({ is_active: Boolean(isActive) })
      .eq('id', profileId)
      .eq('agency_id', agencyId)
      .select('*')
      .single();

    if (error) {
      throw new Error(formatStaffError(error));
    }

    return data;
  }

  /**
   * Rimuove il perimetro di un agente e cancella (o disattiva se vincolato da RLS/FK) il profilo.
   */
  async function removeAgentAccount(agentId) {
    const sb = resolveSupabaseClient();
    const agencyId =
      window.currentAuthContext?.profile?.agency_id ||
      (typeof window.getCurrentAgency === 'function' ? window.getCurrentAgency()?.id : null);

    if (!agencyId || !agentId) {
      throw new Error('Parametri agente non validi.');
    }

    await Promise.all([
      sb.from('agent_catalogs').delete().eq('agent_id', agentId).eq('agency_id', agencyId),
      sb.from('agent_brands').delete().eq('agent_id', agentId).eq('agency_id', agencyId),
      sb.from('agent_sectors').delete().eq('agent_id', agentId).eq('agency_id', agencyId)
    ]);

    const { error } = await sb
      .from('profiles')
      .delete()
      .eq('id', agentId)
      .eq('agency_id', agencyId);

    if (error) {
      await setStaffAccountActive(agentId, false);
      return { deleted: false, deactivated: true };
    }

    return { deleted: true, deactivated: false };
  }

  window.staffAccountsModule = {
    saveStaffAccountViaEdge,
    setStaffAccountActive,
    removeAgentAccount
  };

  window.saveStaffAccountViaEdge = saveStaffAccountViaEdge;
  window.invokeCreateStaffUserEdgeFunction = saveStaffAccountViaEdge;
  window.setStaffAccountActive = setStaffAccountActive;
  window.removeAgentAccount = removeAgentAccount;
})();
