// ============================================================================
// GESTIONE ACCOUNT STAFF (AGENTI & MAGAZZINO) TRAMITE EDGE FUNCTION + PROFILES
// Dipendenze: js/supabase-client.js, js/auth.js, js/backend.js
// ============================================================================

async function saveStaffAccountViaEdgeFunction(staffPayload) {
  if (typeof invokeCreateStaffUserEdgeFunction !== 'function') {
    throw new Error('Funzione Edge create-staff-user non disponibile.');
  }

  var ag = typeof getCurrentAgency === 'function' ? getCurrentAgency() : null;
  var role = staffPayload.role === 'warehouse' ? 'warehouse' : 'agent';
  var payload = {
    agency_id: staffPayload.agency_id || (ag && ag.id) || null,
    role: role,
    full_name: String(staffPayload.full_name || '').trim(),
    email: String(staffPayload.email || '').trim().toLowerCase(),
    is_active: staffPayload.is_active !== false,
    avatar_url: staffPayload.avatar_url ? String(staffPayload.avatar_url).trim() : null,
    phone: staffPayload.phone ? String(staffPayload.phone).trim() : null,
    whatsapp: staffPayload.whatsapp ? String(staffPayload.whatsapp).trim() : null,
    catalog_ids: Array.isArray(staffPayload.catalog_ids) ? staffPayload.catalog_ids : [],
    brand_ids: Array.isArray(staffPayload.brand_ids) ? staffPayload.brand_ids : [],
    sectors: Array.isArray(staffPayload.sectors) ? staffPayload.sectors : []
  };

  if (staffPayload.id) {
    payload.id = staffPayload.id;
    payload.mode = 'update';
  }
  if (staffPayload.password && String(staffPayload.password).trim().length >= 6) {
    payload.password = String(staffPayload.password).trim();
  }

  return await invokeCreateStaffUserEdgeFunction(payload);
}

async function saveStaffAccountViaEdgeFunction(staffPayload) {
  if (typeof invokeCreateStaffUserEdgeFunction !== 'function') {
    throw new Error('Funzione Edge create-staff-user non disponibile.');
  }

  var src = staffPayload || {};
  var ag = typeof getCurrentAgency === 'function' ? getCurrentAgency() : null;
  var role = src.role === 'warehouse' ? 'warehouse' : 'agent';
  var cleanId = src.id ? String(src.id).trim() : '';

  var payload = {
    agency_id: src.agency_id || (ag && ag.id) || null,
    role: role,
    full_name: String(src.full_name || '').trim(),
    email: String(src.email || '').trim().toLowerCase(),
    is_active: src.is_active !== false,
    avatar_url: cleanNullableText(src.avatar_url),
    phone: cleanNullableText(src.phone),
    whatsapp: cleanNullableText(src.whatsapp),
    catalog_ids: Array.isArray(src.catalog_ids) ? src.catalog_ids : [],
    brand_ids: Array.isArray(src.brand_ids) ? src.brand_ids : [],
    sectors: Array.isArray(src.sectors) ? src.sectors : []
  };

  if (cleanId) {
    payload.id = cleanId;
    payload.mode = 'update';
  }
  if (src.password && String(src.password).trim().length >= 6) {
    payload.password = String(src.password).trim();
  }

  return await invokeCreateStaffUserEdgeFunction(payload);
}


async function setStaffAccountActiveState(profileId, isActive) {
  if (!profileId) throw new Error('ID profilo staff non valido.');
  if (typeof updateTeamMemberProfile !== 'function') {
    throw new Error('Funzione aggiornamento profilo non disponibile.');
  }
  return await updateTeamMemberProfile(profileId, { is_active: Boolean(isActive) });
}

function promptDeleteStaffAccount(profileId, label) {
  if (!profileId) return;
  openGenericDeleteModal(
    'Sei sicuro di voler cancellare/disattivare "' + (label || 'questo account staff') + '"?',
    async function () {
      try {
        await setStaffAccountActiveState(profileId, false);
        if (typeof syncWorkspaceIntoAppState === 'function') {
          await syncWorkspaceIntoAppState();
        }
        if (typeof renderBackendAgentsTab === 'function') {
          renderBackendAgentsTab();
        }
        if (typeof renderBackendSettings === 'function') {
          renderBackendSettings();
        }
        showToast('Account staff disattivato');
      } catch (err) {
        showToast((err && err.message) || 'Errore durante l’operazione');
      }
    }
  );
}

window.saveStaffAccountViaEdgeFunction = saveStaffAccountViaEdgeFunction;
window.setStaffAccountActiveState = setStaffAccountActiveState;
window.promptDeleteStaffAccount = promptDeleteStaffAccount;
