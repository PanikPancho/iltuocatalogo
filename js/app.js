// ============================================================================
// ORCHESTRATORE APPLICATIVO, MAPPATURA WORKSPACE SUPABASE & BOOTSTRAP
// Dipendenze: js/supabase-client.js, js/auth.js, js/backend.js, js/catalog.js, js/tracking.js
// ============================================================================

var appState = {
  session: null,
  activeAgencyId: 'ag-default',
  agencies: {
    'ag-default': {
      id: 'ag-default',
      name: 'Agenzia Editoriale',
      piva: '',
      phone: '',
      adminName: '',
      adminPhone: '',
      adminWhatsapp: '',
      adminAvatarUrl: '',
      adminEmail: '',
      ordersEmail: '',
      sectorCategories: DEFAULT_SECTORS.slice(),
      productTypes: DEFAULT_TYPES.map(function (t) { return Object.assign({}, t); }),
      agencyBrands: [],
      warehouseAccount: null,
      activeCatalogId: null,
      catalogs: [],
      agents: [],
      orders: [],
      ratings: []
    }
  }
};

function clearBootVisualFlags() {
  document.documentElement.classList.remove('is-public-share-boot');
  document.documentElement.classList.remove('is-app-booting');
}

function extractLabelString(val) {
  if (val == null) return '';
  if (typeof val === 'string') {
    var s = val.trim();
    return s === '[object Object]' ? '' : s;
  }
  if (typeof val === 'number' || typeof val === 'boolean') {
    return String(val).trim();
  }
  if (typeof val === 'object') {
    var candidate = val.name || val.brand_name || val.brandName || val.title || val.label || val.sector_key || val.category_key || '';
    if (typeof candidate === 'object') return extractLabelString(candidate);
    var out = String(candidate || '').trim();
    return out === '[object Object]' ? '' : out;
  }
  return '';
}

function mapOrderStatusToUi(rawStatus) {
  var key = rawStatus || 'new';
  if (typeof DB_TO_UI_STATUS !== 'undefined' && DB_TO_UI_STATUS && DB_TO_UI_STATUS[key]) {
    return DB_TO_UI_STATUS[key];
  }
  return key;
}

function getCurrentAgency() {
  var ag = appState.agencies[appState.activeAgencyId];
  if (!ag) {
    ag = appState.agencies['ag-default'];
  }
  return ag;
}

function getActiveCatalog(ag, preferredId) {
  var agency = ag || getCurrentAgency();
  var cats = agency.catalogs || [];
  if (!cats.length) return null;
  var targetId = preferredId || agency.activeCatalogId;
  if (targetId) {
    var found = cats.find(function (c) { return c.id === targetId; });
    if (found) return found;
  }
  return cats[0];
}

function isProductTypeOrderable(ag, typeName) {
  var agency = ag || getCurrentAgency();
  var types = agency.productTypes || DEFAULT_TYPES;
  var clean = extractLabelString(typeName).toLowerCase();
  if (!clean) return true;
  var found = types.find(function (t) {
    return extractLabelString(t.name).toLowerCase() === clean;
  });
  return found ? Boolean(found.orderable) : true;
}

function normalizeProductFromDb(row, brandsById) {
  var rawImg = row.images_json;
  var covers = [];
  var meta = {};

  if (Array.isArray(rawImg)) {
    covers = rawImg.slice();
  } else if (rawImg && typeof rawImg === 'object') {
    if (Array.isArray(rawImg.covers)) {
      covers = rawImg.covers.slice();
    } else if (Array.isArray(rawImg.images)) {
      covers = rawImg.images.slice();
    }
    if (rawImg.meta && typeof rawImg.meta === 'object') {
      meta = Object.assign({}, rawImg.meta);
    }
    Object.keys(rawImg).forEach(function (k) {
      if (k !== 'covers' && k !== 'images' && k !== 'meta' && !(k in meta)) {
        meta[k] = rawImg[k];
      }
    });
  }

  var brandObj = row.brand_id && brandsById ? brandsById.get(row.brand_id) : null;
  var brandName =
    extractLabelString(brandObj && brandObj.name) ||
    extractLabelString(row.brand_name) ||
    extractLabelString(row.brand) ||
    extractLabelString(meta.brand) ||
    extractLabelString(meta.brand_name) ||
    'Editore';

  var dbDescription = (typeof row.description === 'string' && row.description.trim())
    ? row.description.trim()
    : '';
  var legacyDescription = (meta.description != null)
    ? String(meta.description)
    : ((rawImg && typeof rawImg === 'object' && rawImg.description != null) ? String(rawImg.description) : '');
  var finalDescription = dbDescription || legacyDescription || '';

  var externalLinks = {
    link1Label: extractLabelString(meta.link1Label || meta.link_1_label),
    link1Url: extractLabelString(meta.link1Url || meta.link_1_url),
    link2Label: extractLabelString(meta.link2Label || meta.link_2_label),
    link2Url: extractLabelString(meta.link2Url || meta.link_2_url)
  };

  var sectorVal = extractLabelString(meta.sectorCategory || meta.sector_category || row.sector_category) || DEFAULT_SECTORS[0];
  var typeVal = extractLabelString(row.product_type || meta.productType || meta.product_type) || 'Scolastica';

  return {
    id: row.id,
    catalogId: row.catalog_id,
    agencyId: row.agency_id,
    brandId: row.brand_id || (brandObj ? brandObj.id : null),
    brand: brandName,
    isbn: extractLabelString(meta.isbn || row.isbn),
    title: extractLabelString(row.title),
    sectorCategory: sectorVal,
    productType: typeVal,
    classes: extractLabelString(meta.classes),
    authors: extractLabelString(meta.authors),
    description: finalDescription,
    covers: covers,
    rawImagesJson: rawImg,
    externalLinks: externalLinks,
    orderEnabled: row.order_enabled !== false,
    allowPublicCopies: Boolean(row.allow_public_copies),
    isPublic: row.is_public !== false,
    sortOrder: Number(row.sort_order || 0)
  };
}

function formatOrderTimestamp(isoStr) {
  if (!isoStr) return '';
  var d = new Date(isoStr);
  if (isNaN(d.getTime())) return String(isoStr);
  var dd = String(d.getDate()).padStart(2, '0');
  var mm = String(d.getMonth() + 1).padStart(2, '0');
  var yyyy = d.getFullYear();
  var hh = String(d.getHours()).padStart(2, '0');
  var min = String(d.getMinutes()).padStart(2, '0');
  return dd + '/' + mm + '/' + yyyy + ' ' + hh + ':' + min;
}

function formatOrderIsoDate(isoStr) {
  if (!isoStr) return '';
  var d = new Date(isoStr);
  if (isNaN(d.getTime())) return '';
  var dd = String(d.getDate()).padStart(2, '0');
  var mm = String(d.getMonth() + 1).padStart(2, '0');
  var yyyy = d.getFullYear();
  return yyyy + '-' + mm + '-' + dd;
}

function parseOrderNotesMeta(rawNotes) {
  if (!rawNotes) return { school: '', comune: '', notes: '', photo: '' };
  if (typeof rawNotes === 'object') {
    return {
      school: rawNotes.school || '',
      comune: rawNotes.comune || '',
      notes: rawNotes.notes || '',
      photo: rawNotes.photo || ''
    };
  }
  try {
    var parsed = JSON.parse(rawNotes);
    if (parsed && typeof parsed === 'object') {
      return {
        school: parsed.school || '',
        comune: parsed.comune || '',
        notes: parsed.notes || '',
        photo: parsed.photo || ''
      };
    }
  } catch (_) {}
  return { school: '', comune: '', notes: String(rawNotes), photo: '' };
}

function mapWorkspaceToUiAgency(workspace) {
  var agRow = workspace.agency || {};
  var profiles = workspace.profiles || [];
  var dedupedBrands = typeof deduplicateBrandsList === 'function'
    ? deduplicateBrandsList(workspace.brands || [])
    : (workspace.brands || []);

  var brandsById = new Map(dedupedBrands.map(function (b) { return [b.id, b]; }));

  var adminProf = profiles.find(function (p) { return p.role === 'agency_admin'; }) || null;
  var warehouseProf = profiles.find(function (p) { return p.role === 'warehouse'; }) || null;
  var agentProfs = profiles.filter(function (p) { return p.role === 'agent'; });

  var productsById = new Map();
  var productsByCatalog = new Map();

  (workspace.products || []).forEach(function (row) {
    var normProd = normalizeProductFromDb(row, brandsById);
    productsById.set(normProd.id, normProd);
    if (!productsByCatalog.has(normProd.catalogId)) {
      productsByCatalog.set(normProd.catalogId, []);
    }
    productsByCatalog.get(normProd.catalogId).push(normProd);
  });

  var derivedSectors = new Set(DEFAULT_SECTORS);
  var derivedTypesMap = new Map(DEFAULT_TYPES.map(function (t) {
    return [t.name.toLowerCase(), { name: t.name, orderable: Boolean(t.orderable) }];
  }));

  var catalogs = (workspace.catalogs || []).map(function (cRow) {
    var prods = (productsByCatalog.get(cRow.id) || []).slice().sort(function (a, b) {
      return (a.sortOrder || 0) - (b.sortOrder || 0);
    });
    prods.forEach(function (p) {
      if (p.sectorCategory) derivedSectors.add(p.sectorCategory);
      if (p.productType) {
        var key = p.productType.toLowerCase();
        if (!derivedTypesMap.has(key)) {
          derivedTypesMap.set(key, { name: p.productType, orderable: p.orderEnabled !== false });
        } else if (p.orderEnabled === false) {
          derivedTypesMap.get(key).orderable = false;
        }
      }
    });

    return {
      id: cRow.id,
      agencyId: cRow.agency_id,
      name: cRow.title || 'Catalogo',
      sectorCategory: cRow.sector_category || DEFAULT_SECTORS[0],
      publicSlug: cRow.public_slug || null,
      isPublished: cRow.is_published !== false,
      products: prods
    };
  });

  var agentCatMap = new Map();
  (workspace.agentCatalogs || []).forEach(function (ac) {
    if (!agentCatMap.has(ac.agent_id)) agentCatMap.set(ac.agent_id, []);
    agentCatMap.get(ac.agent_id).push(ac.catalog_id);
  });

  var agentBrandIdsMap = new Map();
  (workspace.agentBrands || []).forEach(function (ab) {
    if (!agentBrandIdsMap.has(ab.agent_id)) agentBrandIdsMap.set(ab.agent_id, []);
    agentBrandIdsMap.get(ab.agent_id).push(ab.brand_id);
  });

  var agentSectorsRowsMap = new Map();
  (workspace.agentSectors || []).forEach(function (asRow) {
    if (!agentSectorsRowsMap.has(asRow.agent_id)) agentSectorsRowsMap.set(asRow.agent_id, []);
    agentSectorsRowsMap.get(asRow.agent_id).push(asRow);
  });

  var agentsById = new Map();
  var agents = agentProfs.map(function (ap) {
    var assignedCatalogIds = agentCatMap.get(ap.id) || [];
    var assignedBrandIds = agentBrandIdsMap.get(ap.id) || [];
    var brandNames = assignedBrandIds
      .map(function (bid) {
        var b = brandsById.get(bid);
        return b ? extractLabelString(b.name) : '';
      })
      .filter(Boolean);

    var sRows = agentSectorsRowsMap.get(ap.id) || [];
    var secSet = new Set();
    var typeSet = new Set();
    var zoneSet = new Set();

    sRows.forEach(function (sr) {
      var secLbl = extractLabelString(sr.sector_key);
      var catLbl = extractLabelString(sr.category_key);
      if (secLbl && secLbl !== '*') secSet.add(secLbl);
      if (catLbl) typeSet.add(catLbl);
      if (sr.zone) {
        String(sr.zone).split(',').forEach(function (z) {
          var cleanZ = extractLabelString(z);
          if (cleanZ) zoneSet.add(cleanZ);
        });
      }
    });

    var agentName = extractLabelString(ap.full_name || ap.email) || 'Agente';

    var agentObj = {
      id: ap.id,
      name: agentName,
      full_name: agentName,
      email: ap.email || '',
      phone: ap.phone || '',
      whatsapp: ap.whatsapp || '',
      avatar_url: ap.avatar_url || '',
      isActive: ap.is_active !== false,
      assignedCatalogIds: assignedCatalogIds,
      assignedBrandIds: assignedBrandIds,
      brands: brandNames,
      categories: Array.from(secSet),
      categoryKeys: Array.from(typeSet),
      zones: Array.from(zoneSet)
    };
    agentsById.set(agentObj.id, agentObj);
    return agentObj;
  });

  var mappedOrders = [];

  (workspace.orders || []).forEach(function (oRow) {
    var prod = productsById.get(oRow.product_id) || null;
    var agObj = oRow.agent_id ? agentsById.get(oRow.agent_id) : null;
    var meta = parseOrderNotesMeta(oRow.notes);
    var contactStr = oRow.customer_contact || '';
    var schoolName = meta.school || contactStr;
    var comuneName = meta.comune || '';

    mappedOrders.push({
      id: oRow.id,
      source: 'order',
      rawStatus: oRow.status || 'new',
      status: mapOrderStatusToUi(oRow.status),
      createdAt: formatOrderTimestamp(oRow.created_at),
      isoDate: formatOrderIsoDate(oRow.created_at),
      rawDate: oRow.created_at,
      title: prod ? prod.title : ('Prodotto ' + (oRow.product_id || '')),
      isbn: prod ? prod.isbn : '',
      cover: (prod && prod.covers && prod.covers[0]) || 'https://placehold.co/120x160/E5E5EA/636366?text=Libro',
      photo: meta.photo || '',
      qty: Number(oRow.quantity || 1),
      teacher: oRow.customer_name || '',
      school: schoolName,
      comune: comuneName,
      notes: meta.notes || '',
      agentId: oRow.agent_id || null,
      agentName: agObj ? agObj.name : (agRow.name || 'Agenzia')
    });
  });

  (workspace.publicCopyRequests || []).forEach(function (rRow) {
    var prod = productsById.get(rRow.product_id) || null;
    var agObj = rRow.agent_id ? agentsById.get(rRow.agent_id) : null;
    var meta = parseOrderNotesMeta(rRow.notes);
    var contactStr = rRow.customer_contact || '';
    var schoolName = meta.school || contactStr;
    var comuneName = meta.comune || '';

    mappedOrders.push({
      id: rRow.id,
      source: 'public_copy_request',
      rawStatus: rRow.status || 'new',
      status: mapOrderStatusToUi(rRow.status),
      createdAt: formatOrderTimestamp(rRow.created_at),
      isoDate: formatOrderIsoDate(rRow.created_at),
      rawDate: rRow.created_at,
      title: prod ? prod.title : ('Prodotto ' + (rRow.product_id || '')),
      isbn: prod ? prod.isbn : '',
      cover: (prod && prod.covers && prod.covers[0]) || 'https://placehold.co/120x160/E5E5EA/636366?text=Libro',
      photo: meta.photo || '',
      qty: Number(rRow.quantity || 1),
      teacher: rRow.customer_name || '',
      school: schoolName,
      comune: comuneName,
      notes: meta.notes || '',
      agentId: rRow.agent_id || null,
      agentName: agObj ? agObj.name : (agRow.name || 'Agenzia')
    });
  });

  mappedOrders.sort(function (a, b) {
    return String(b.rawDate || '').localeCompare(String(a.rawDate || ''));
  });

  var prevAgency = getCurrentAgency();
  var preservedActiveCatalogId = (prevAgency && prevAgency.id === agRow.id && prevAgency.activeCatalogId)
    ? prevAgency.activeCatalogId
    : (catalogs[0] ? catalogs[0].id : null);

  var mappedAgency = {
    id: agRow.id,
    name: agRow.name || 'Agenzia',
    piva: agRow.vat_number || '',
    phone: agRow.phone || agRow.contact_phone || (adminProf ? adminProf.phone : '') || '',
    adminName: (adminProf && adminProf.full_name) || '',
    adminPhone: (adminProf && adminProf.phone) || '',
    adminWhatsapp: (adminProf && adminProf.whatsapp) || '',
    adminAvatarUrl: (adminProf && adminProf.avatar_url) || '',
    adminEmail: (adminProf && adminProf.email) || agRow.contact_email || '',
    ordersEmail: agRow.contact_email || (adminProf && adminProf.email) || '',
    sectorCategories: Array.from(derivedSectors),
    productTypes: Array.from(derivedTypesMap.values()),
    agencyBrands: dedupedBrands,
    warehouseAccount: warehouseProf ? {
      id: warehouseProf.id,
      name: warehouseProf.full_name || warehouseProf.email || 'Magazzino',
      email: warehouseProf.email || '',
      phone: warehouseProf.phone || '',
      whatsapp: warehouseProf.whatsapp || '',
      avatar_url: warehouseProf.avatar_url || '',
      isActive: warehouseProf.is_active !== false
    } : null,
    activeCatalogId: preservedActiveCatalogId,
    catalogs: catalogs,
    agents: agents,
    orders: mappedOrders,
    ratings: []
  };

  appState.agencies[mappedAgency.id] = mappedAgency;
  appState.activeAgencyId = mappedAgency.id;
  return mappedAgency;
}

function mapPublicShareIntoAppState(shareState) {
  if (!shareState) return null;
  var pubAg = shareState.agency || {};
  var pubCat = shareState.catalog || {};
  var pubAgent = shareState.agent || null;
  var rawProds = Array.isArray(shareState.products) ? shareState.products : [];

  var agencyId = pubAg.id || pubCat.agency_id || 'public-agency';
  var catalogId = pubCat.id || 'public-catalog';

  var brandsById = new Map();
  var rawBrandIds = (pubAgent && Array.isArray(pubAgent.brand_ids)) ? pubAgent.brand_ids : [];
  var rawBrandNames = (pubAgent && Array.isArray(pubAgent.brands)) ? pubAgent.brands : [];

  rawBrandIds.forEach(function (bid, idx) {
    var cleanId = extractLabelString(bid);
    var cleanName = extractLabelString(rawBrandNames[idx] || bid);
    if (cleanId && cleanName) {
      brandsById.set(cleanId, { id: cleanId, name: cleanName });
    }
  });

  rawProds.forEach(function (row) {
    var bid = extractLabelString(row && row.brand_id);
    var bname = extractLabelString((row && row.brand_name) || (row && row.brand) || (row && row.images_json && row.images_json.meta && row.images_json.meta.brand));
    if (bid && bname && !brandsById.has(bid)) {
      brandsById.set(bid, { id: bid, name: bname });
    }
  });

  var products = rawProds.map(function (row) {
    return normalizeProductFromDb(Object.assign({
      catalog_id: catalogId,
      agency_id: agencyId
    }, row), brandsById);
  });

  var sectorSet = new Set(DEFAULT_SECTORS);
  var typeMap = new Map(DEFAULT_TYPES.map(function (t) {
    return [t.name.toLowerCase(), { name: t.name, orderable: Boolean(t.orderable) }];
  }));

  products.forEach(function (p) {
    if (p.sectorCategory) sectorSet.add(p.sectorCategory);
    if (p.productType) {
      var k = p.productType.toLowerCase();
      if (!typeMap.has(k)) typeMap.set(k, { name: p.productType, orderable: p.orderEnabled !== false });
    }
  });

  var mappedAgents = [];
  if (pubAgent) {
    var perim = pubAgent.perimeter || {};
    var rawSectors = Array.isArray(pubAgent.sectors)
      ? pubAgent.sectors
      : (Array.isArray(perim.sectors) ? perim.sectors : []);
    var secNames = new Set();
    var typeNames = new Set();
    var zoneNames = new Set();

    rawSectors.forEach(function (sr) {
      var secLbl = extractLabelString(sr && sr.sector_key);
      var catLbl = extractLabelString(sr && sr.category_key);
      if (secLbl && secLbl !== '*') secNames.add(secLbl);
      if (catLbl) typeNames.add(catLbl);
      if (sr && sr.zone) {
        String(sr.zone).split(',').forEach(function (z) {
          var cleanZ = extractLabelString(z);
          if (cleanZ) zoneNames.add(cleanZ);
        });
      }
    });

    var cleanAgentBrands = rawBrandNames.map(extractLabelString).filter(Boolean);
    var cleanAgentBrandIds = rawBrandIds.map(extractLabelString).filter(Boolean);
    var cleanAgentName = extractLabelString(pubAgent.full_name || pubAgent.name) || 'Agente';

    mappedAgents.push({
      id: pubAgent.id || null,
      name: cleanAgentName,
      full_name: cleanAgentName,
      email: pubAgent.email || '',
      phone: pubAgent.phone || '',
      whatsapp: pubAgent.whatsapp || '',
      avatar_url: pubAgent.avatar_url || '',
      isActive: pubAgent.is_active !== false,
      assignedCatalogIds: [catalogId],
      assignedBrandIds: cleanAgentBrandIds,
      brands: cleanAgentBrands,
      categories: Array.from(secNames),
      categoryKeys: Array.from(typeNames),
      zones: Array.from(zoneNames)
    });
  }

  var mappedAg = {
    id: agencyId,
    name: extractLabelString(pubAg.name) || 'Catalogo Editoriale',
    piva: pubAg.vat_number || '',
    phone: pubAg.contact_phone || pubAg.phone || '',
    adminName: '',
    adminPhone: '',
    adminWhatsapp: '',
    adminAvatarUrl: '',
    adminEmail: pubAg.contact_email || '',
    ordersEmail: pubAg.contact_email || '',
    sectorCategories: Array.from(sectorSet),
    productTypes: Array.from(typeMap.values()),
    agencyBrands: Array.from(brandsById.values()),
    warehouseAccount: null,
    activeCatalogId: catalogId,
    catalogs: [{
      id: catalogId,
      agencyId: agencyId,
      name: extractLabelString(pubCat.title || pubCat.name) || 'Catalogo',
      sectorCategory: pubCat.sector_category || DEFAULT_SECTORS[0],
      publicSlug: pubCat.public_slug || null,
      isPublished: true,
      products: products
    }],
    agents: mappedAgents,
    orders: [],
    ratings: []
  };

  appState.agencies[mappedAg.id] = mappedAg;
  appState.activeAgencyId = mappedAg.id;
  return mappedAg;
}

async function syncWorkspaceIntoAppState() {
  var ws = await loadAgencyWorkspaceData();
  return mapWorkspaceToUiAgency(ws);
}

async function routeAuthenticatedUser(authCtx) {
  if (!authCtx || !authCtx.user || !authCtx.profile) {
    clearBootVisualFlags();
    return;
  }

  isPublicShareMode = false;
  publicShareAgentId = null;

  var prof = authCtx.profile;
  var role = prof.role || 'agency_admin';

  appState.session = {
    userId: authCtx.user.id,
    role: role,
    agentId: role === 'agent' ? authCtx.user.id : null,
    agencyId: prof.agency_id || (authCtx.agency ? authCtx.agency.id : 'ag-default')
  };

  if (role === 'agent') {
    await syncWorkspaceIntoAppState();
    openCatalogScreen();
    clearBootVisualFlags();
    return;
  }

  await syncWorkspaceIntoAppState();
  if (role === 'warehouse') {
    openBackendScreen();
    switchBackendTab('analytics');
  } else {
    openBackendScreen();
  }
  clearBootVisualFlags();
}

async function handlePublicCatalogRoute(routeParams) {
  isPublicShareMode = true;
  publicShareAgentId = routeParams.agentParam && isUuid(routeParams.agentParam) ? routeParams.agentParam.trim() : null;

  try {
    var shareState = await loadPublicCatalogShareRpc({
      agencyId: routeParams.agencyParam,
      catalogId: routeParams.catalogParam,
      agentId: publicShareAgentId,
      slug: routeParams.slugParam
    });

    if (!shareState || (!shareState.catalog && !shareState.products.length)) {
      isPublicShareMode = false;
      clearBootVisualFlags();
      return false;
    }

    var mappedAg = mapPublicShareIntoAppState(shareState);
    var cat = getActiveCatalog(mappedAg);

    if (routeParams.productParam && isUuid(routeParams.productParam)) {
      var prodData = await loadPublicProductByRpc(routeParams.productParam);
      if (prodData && cat) {
        var normProd = normalizeProductFromDb(Object.assign({
          catalog_id: cat.id,
          agency_id: mappedAg.id
        }, prodData), new Map());
        if (!cat.products.some(function (p) { return p.id === normProd.id; })) {
          cat.products.unshift(normProd);
        }
        openCatalogScreen();
        openProductDetail(normProd.id);
        clearBootVisualFlags();
        return true;
      }
    }

    openPublicWelcomeScreen({
      agencyName: (shareState.agency && shareState.agency.name) || mappedAg.name,
      catalogName: (shareState.catalog && (shareState.catalog.title || shareState.catalog.name)) || (cat ? cat.name : 'Catalogo'),
      agent: shareState.agent || null
    });
    clearBootVisualFlags();
    return true;
  } catch (err) {
    isPublicShareMode = false;
    clearBootVisualFlags();
    showToast((err && err.message) || 'Impossibile aprire il catalogo condiviso');
    return false;
  }
}

async function initializeApp() {
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }

  try {
    var routeParams = getCatalogRouteParamsFromUrl();
    var hasPublicParams = Boolean(
      routeParams.catalogParam ||
      routeParams.slugParam ||
      routeParams.agencyParam ||
      routeParams.agentParam ||
      routeParams.productParam
    );

    if (hasPublicParams) {
      var opened = await handlePublicCatalogRoute(routeParams);
      if (opened) return;
    }

    try {
      if (window.sbClient) {
        var sessionRes = await window.sbClient.auth.getSession();
        var session = sessionRes && sessionRes.data ? sessionRes.data.session : null;
        if (session && session.user) {
          await fetchUserProfileAndAgency(session.user);
          await routeAuthenticatedUser(window.currentAuthContext);
          return;
        }
      }
    } catch (err) {
      showToast((err && err.message) || 'Errore durante il ripristino della sessione');
    }

    var savedVerify = loadPendingVerificationFromStorage();
    if (savedVerify && savedVerify.email) {
      renderPendingVerificationBox(savedVerify);
      return;
    }

    var elAuth = document.getElementById('view-auth');
    if (elAuth) elAuth.classList.remove('hidden');
    switchAuthTab('login');
  } finally {
    clearBootVisualFlags();
  }
}

window.appState = appState;
window.extractLabelString = extractLabelString;
window.getCurrentAgency = getCurrentAgency;
window.getActiveCatalog = getActiveCatalog;
window.isProductTypeOrderable = isProductTypeOrderable;
window.normalizeProductFromDb = normalizeProductFromDb;
window.mapWorkspaceToUiAgency = mapWorkspaceToUiAgency;
window.mapPublicShareIntoAppState = mapPublicShareIntoAppState;
window.syncWorkspaceIntoAppState = syncWorkspaceIntoAppState;
window.routeAuthenticatedUser = routeAuthenticatedUser;
window.initializeApp = initializeApp;

document.addEventListener('DOMContentLoaded', function () {
  initializeApp();
});
