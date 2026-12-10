// ============================================================================
// js/staff-accounts.js
// Creazione sotto-utenti Auth (Agente / Magazzino) tramite Edge Function
// Allineato agli ID presenti in index.html
// ============================================================================
(function () {
  function resolveClient() {
    if (typeof window.getSupabaseClient === "function") {
      return window.getSupabaseClient();
    }
    if (window.sbClient) return window.sbClient;
    if (window.supabaseClient) return window.supabaseClient;
    return null;
  }

  function notify(msg, isError = false) {
    if (typeof window.showToast === "function") {
      window.showToast(msg);
    }
    if (isError) {
      console.error("[StaffAccounts]", msg);
    } else {
      console.log("[StaffAccounts]", msg);
    }
  }

  function resolveActiveAgencyId() {
    return (
      window.currentAuthContext?.profile?.agency_id ||
      window.agencyWorkspaceState?.agency?.id ||
      (typeof window.getCurrentAgency === "function" ? window.getCurrentAgency()?.id : null) ||
      null
    );
  }

  async function extractEdgeFunctionErrorMessage(error) {
    let detail = error?.message || "Errore durante la chiamata alla Edge Function create-staff-user.";
    try {
      if (error?.context && typeof error.context.json === "function") {
        const errBody = await error.context.json();
        if (errBody && errBody.error) {
          detail = errBody.error;
        }
      } else if (error?.context && typeof error.context.text === "function") {
        const rawText = await error.context.text();
        if (rawText) {
          try {
            const parsed = JSON.parse(rawText);
            if (parsed && parsed.error) detail = parsed.error;
            else detail = rawText;
          } catch (_) {
            detail = rawText;
          }
        }
      }
    } catch (_) {}

    if (error?.context?.status) {
      return `${detail} (HTTP ${error.context.status})`;
    }
    return detail;
  }

  async function invokeCreateStaffUser({ full_name, email, password, role, agency_id }) {
    const sb = resolveClient();
    if (!sb || !sb.functions) {
      throw new Error("Client Supabase o Functions non disponibile.");
    }

    const { data: sessionData, error: sessionErr } = await sb.auth.getSession();
    if (sessionErr || !sessionData?.session?.access_token) {
      throw new Error("Sessione utente non attiva o scaduta. Effettua nuovamente il login.");
    }

    const cleanName = String(full_name || "").trim();
    const cleanEmail = String(email || "").trim().toLowerCase();
    const cleanPassword = String(password || "");
    const cleanRole = String(role || "").trim();
    const targetAgencyId = agency_id || resolveActiveAgencyId();

    if (!cleanName || !cleanEmail || !cleanPassword || !cleanRole) {
      throw new Error("Compila tutti i campi obbligatori.");
    }
    if (cleanPassword.length < 6) {
      throw new Error("La password deve contenere almeno 6 caratteri.");
    }
    if (!targetAgencyId) {
      throw new Error("Nessuna agenzia attiva trovata per associare il sotto-utente.");
    }

    const { data, error } = await sb.functions.invoke("create-staff-user", {
      body: {
        full_name: cleanName,
        email: cleanEmail,
        password: cleanPassword,
        role: cleanRole,
        agency_id: targetAgencyId
      }
    });

    if (error) {
      const detailedMsg = await extractEdgeFunctionErrorMessage(error);
      throw new Error(detailedMsg);
    }
    if (data && data.error) {
      throw new Error(data.error);
    }

    return data;
  }

  // Allineato al form Magazzino in index.html:
  // wh-fullname, wh-email, wh-password, wh-password-confirm
  async function handleSaveWarehouseAccount(e) {
    if (e && typeof e.preventDefault === "function") e.preventDefault();

    const fullNameEl = document.getElementById("wh-fullname");
    const emailEl = document.getElementById("wh-email");
    const pwdEl = document.getElementById("wh-password");
    const pwdConfirmEl = document.getElementById("wh-password-confirm");
    const submitBtn = e?.target?.querySelector?.('button[type="submit"]') || null;

    const full_name = fullNameEl ? fullNameEl.value.trim() : "";
    const email = emailEl ? emailEl.value.trim().toLowerCase() : "";
    const password = pwdEl ? pwdEl.value : "";
    const passwordConfirm = pwdConfirmEl ? pwdConfirmEl.value : "";

    if (password !== passwordConfirm) {
      notify("Le password del magazzino non coincidono.", true);
      return;
    }

    const runFn = async () => {
      try {
        await invokeCreateStaffUser({
          full_name,
          email,
          password,
          role: "warehouse",
          agency_id: resolveActiveAgencyId()
        });

        if (typeof window.syncWorkspaceIntoAppState === "function") {
          await window.syncWorkspaceIntoAppState();
        }
        if (typeof window.renderBackendSettings === "function") {
          window.renderBackendSettings();
        }
        if (pwdEl) pwdEl.value = "";
        if (pwdConfirmEl) pwdConfirmEl.value = "";
        notify(`Account Magazzino creato/aggiornato: ${email}`);
      } catch (err) {
        notify(`Errore Magazzino: ${err.message || err}`, true);
      }
    };

    if (typeof window.runGuardedAction === "function") {
      await window.runGuardedAction(submitBtn, runFn, "Salvataggio...");
    } else {
      await runFn();
    }
  }

  // Allineato al modale #modal-be-agent in index.html:
  // be-agent-id, be-agent-name, be-agent-password, be-agent-email
  async function handleSaveBackendAgent(e) {
    if (e && typeof e.preventDefault === "function") e.preventDefault();

    const idEl = document.getElementById("be-agent-id");
    const nameEl = document.getElementById("be-agent-name");
    const pwdEl = document.getElementById("be-agent-password");
    const emailEl = document.getElementById("be-agent-email");
    const submitBtn = e?.target?.querySelector?.('button[type="submit"]') || null;

    const existingId = idEl ? idEl.value.trim() : "";
    const full_name = nameEl ? nameEl.value.trim() : "";
    const password = pwdEl ? pwdEl.value : "";
    const email = emailEl ? emailEl.value.trim().toLowerCase() : "";

    const runFn = async () => {
      try {
        if (existingId && typeof window.updateTeamMemberProfile === "function") {
          await window.updateTeamMemberProfile(existingId, { full_name });
        } else {
          await invokeCreateStaffUser({
            full_name,
            email,
            password,
            role: "agent",
            agency_id: resolveActiveAgencyId()
          });
        }

        if (typeof window.syncWorkspaceIntoAppState === "function") {
          await window.syncWorkspaceIntoAppState();
        }
        if (typeof window.closeModal === "function") {
          window.closeModal("modal-be-agent");
        }
        if (typeof window.renderBackendAgentsTab === "function") {
          window.renderBackendAgentsTab();
        }
        notify(existingId ? "Profilo agente aggiornato." : `Agente creato: ${email}`);
      } catch (err) {
        notify(`Errore Agente: ${err.message || err}`, true);
      }
    };

    if (typeof window.runGuardedAction === "function") {
      await window.runGuardedAction(submitBtn, runFn, "Salvataggio...");
    } else {
      await runFn();
    }
  }

  // Sovrascrive gli handler usati dai form in index.html
  window.saveWarehouseAccount = handleSaveWarehouseAccount;
  window.saveBackendAgent = handleSaveBackendAgent;
  window.invokeCreateStaffUser = invokeCreateStaffUser;
})();
