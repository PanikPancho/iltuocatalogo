// ============================================================================
// NUCLEO CONDIVISO & AVVIO – EDUCALOGO B2B 2026
// Dipendenze: supabase-client.js, tracking.js, auth.js, backend.js, catalog.js
// ============================================================================

const REMEMBER_KEY = 'educatalogo_b2b_remember_v1';
const DEFAULT_SECTORS = ['Primaria', 'SS1', 'SS2', 'Università'];
const DEFAULT_TYPES = [
  { name: 'Scolastica', orderable: false },
  { name: 'Parascolastica', orderable: true },
  { name: 'Vacanze', orderable: true },
  { name: 'INVALSI', orderable: false }
];
const ORDER_STATUSES = ['Nuovo', 'In preparazione', 'Completato', 'Annullato'];
const DB_TO_UI_STATUS = {
  new: 'Nuovo',
  processing: 'In preparazione',
  completed: 'Completato',
  cancelled: 'Annullato'
};
const UI_TO_DB_STATUS = {
  'Nuovo': 'new',
  'In preparazione': 'processing',
  'Completato': 'completed',
  'Annullato': 'cancelled'
};

let appState = {
  agencies: [],
  session: null,
  pendingAgencyId: null
};

function showToast(msg) {
  const box = document.getElementById('toast-box');
  if (!box) return;
  box.textContent = msg;
  box.classList.remove('hidden');
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => box.classList.add('hidden'), 3200);
}
window.showToast = showToast;

function getCurrentAgency() {
  if (!appState.agencies.length) {
    return {
      id: null,
      name: 'Agenzia',
      piva: '',
      adminName: '',
      adminEmail: '',
      ordersEmail: '',
      warehouseAccount: null,
      activeCatalogId: null,
      sectorCategories: [...DEFAULT_SECTORS],
      productTypes: JSON.parse(JSON.stringify(DEFAULT_TYPES)),
      brands: [],
      catalogs: [],
      agents: [],
      orders: [],
      ratings: []
    };
  }
  if (!appState.session) return appState.agencies[0];
  return appState.agencies.find(a => a.id === appState.session.agencyId) || appState.agencies[0];
}
window.getCurrentAgency = getCurrentAgency;

function getActiveCatalog(agency, catalogId) {
  const ag = agency || getCurrentAgency();
  if (!ag.catalogs || !ag.catalogs.length) return null;
  return ag.catalogs.find(c => c.id === (catalogId || ag.activeCatalogId)) || ag.catalogs[0];
}
window.getActiveCatalog = getActiveCatalog;

function isProductTypeOrderable(ag, typeName) {
  const found = (ag.productTypes || []).find(t => t.name.toLowerCase() === String(typeName || '').toLowerCase());
  return found ? Boolean(found.orderable) : true;
}
window.isProductTypeOrderable = isProductTypeOrderable;

function closeModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.add('hidden');
}
window.closeModal = closeModal;

function extractCoversAndMeta(rawProduct) {
  const imgJson = rawProduct?.images_json;
  if (Array.isArray(imgJson)) {
    return { covers: imgJson, meta: {} };
  }
  if (imgJson && typeof imgJson === 'object') {
    const covers = Array.isArray(imgJson.covers)
      ? imgJson.covers
      : (Array.isArray(imgJson.images) ? imgJson.images : []);
    const meta = imgJson.meta && typeof imgJson.meta === 'object' ? imgJson.meta : {};
    return { covers, meta };
  }
  if (Array.isArray(rawProduct?.images)) {
    return {
      covers: rawProduct.images,
      meta: rawProduct.specs && typeof rawProduct.specs === 'object' ? rawProduct.specs : {}
    };
  }
  if (rawProduct?.image_url) {
    return { covers: [rawProduct.image_url], meta: {} };
  }
  return { covers: [], meta: {} };
}

function mapWorkspaceToUiAgency(ws, prevActiveCatalogId = null) {
  const agRow = ws.agency || {};
  const brands = Array.isArray(ws.brands) ? ws.brands : [];
  const brandById = new Map(brands.map(b => [b.id, b.name]));

  const team = ws.teamProfiles || [];
  const adminProf = team.find(p => p.role === 'agency_admin') || window.currentAuthContext?.profile || {};
  const whProf = team.find(p => p.role === 'warehouse') || null;
  const agentProfs = team.filter(p => p.role === 'agent');

  const agentCatalogRows = ws.agentCatalogs || [];
  const agentBrandRows = ws.agentBrands || [];
  const agentSectorRows = ws.agentSectors || [];

  const catalogs = (ws.catalogs || []).map(c => {
    const prods = (ws.products || [])
      .filter(p => p.catalog_id === c.id)
      .map(p => {
        const { covers, meta } = extractCoversAndMeta(p);
        const resolvedBrand = (p.brand_id && brandById.get(p.brand_id)) || p.brand_name || meta.brand || '';
        return {
          id: p.id,
          brandId: p.brand_id || null,
          isbn: meta.isbn || p.code || p.price_label || '',
          brand: resolvedBrand,
          title: p.title || p.name || '',
          sectorCategory: meta.sectorCategory || c.sector_category || 'Primaria',
          productType: p.product_type || 'Scolastica',
          classes: meta.classes || '',
          authors: meta.authors || p.subtitle || '',
          description: p.description || '',
          covers,
          sortOrder: p.sort_order ?? 0,
          orderEnabled: Boolean(p.order_enabled),
          allowPublicCopies: Boolean(p.allow_public_copies),
          isPublic: p.is_public !== false
        };
      });

    return {
      id: c.id,
      name: c.title,
      sectorCategory: c.sector_category || 'Primaria',
      isPublished: Boolean(c.is_published),
      publicSlug: c.public_slug || '',
      sortOrder: c.sort_order ?? 0,
      products: prods
    };
  });

  const sectorSet = new Set(DEFAULT_SECTORS);
  catalogs.forEach(c => {
    if (c.sectorCategory) sectorSet.add(c.sectorCategory);
    c.products.forEach(p => { if (p.sectorCategory) sectorSet.add(p.sectorCategory); });
  });

  const typeMap = new Map(DEFAULT_TYPES.map(t => [t.name.toLowerCase(), { ...t }]));
  catalogs.forEach(c => {
    c.products.forEach(p => {
      if (p.productType) {
        const key = p.productType.toLowerCase();
        if (!typeMap.has(key)) {
          typeMap.set(key, { name: p.productType, orderable: Boolean(p.orderEnabled) });
        } else if (p.orderEnabled) {
          typeMap.get(key).orderable = true;
        }
      }
    });
  });

  const productById = new Map();
  catalogs.forEach(c => c.products.forEach(p => productById.set(p.id, p)));
  const agentNameById = new Map(agentProfs.map(a => [a.id, a.full_name || a.email]));

  const mapOrderLikeRow = (row, source) => {
    const prod = productById.get(row.product_id);
    const dt = row.created_at ? new Date(row.created_at) : new Date();
    const createdAt = dt.toLocaleDateString('it-IT') + ' ' + dt.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
    const isoDate = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    let parsedNotes = {};
    try {
      if (row.notes && row.notes.startsWith('{')) parsedNotes = JSON.parse(row.notes);
    } catch (_) {}

    return {
      id: row.id,
      source,
      rawCreatedAt: row.created_at || '',
      createdAt,
      isoDate,
      productId: row.product_id,
      isbn: prod?.isbn || '',
      title: prod?.title || `Prodotto #${row.product_id}`,
      cover: (prod?.covers && prod.covers[0]) || 'https://placehold.co/120x160/E5E5EA/636366?text=Libro',
      photo: parsedNotes.photo || '',
      qty: Number(row.quantity || 1),
      teacher: row.customer_name || '',
      school: parsedNotes.school || row.customer_contact || '',
      comune: parsedNotes.comune || '',
      agentName: (row.agent_id && agentNameById.get(row.agent_id)) || 'Agenzia',
      status: DB_TO_UI_STATUS[row.status] || 'Nuovo'
    };
  };

  const orders = [
    ...(ws.orders || []).map(o => mapOrderLikeRow(o, 'order')),
    ...(ws.publicCopyRequests || []).map(r => mapOrderLikeRow(r, 'public_copy_request'))
  ].sort((a, b) => String(b.rawCreatedAt).localeCompare(String(a.rawCreatedAt)));

  const activeCatalogId = catalogs.some(c => c.id === prevActiveCatalogId)
    ? prevActiveCatalogId
    : (catalogs[0]?.id || null);

  return {
    id: agRow.id,
    name: agRow.name || 'Agenzia',
    piva: agRow.vat_number || '',
    address: agRow.address || '',
    phone: agRow.phone || '',
    adminName: adminProf.full_name || agRow.name || '',
    adminEmail: adminProf.email || agRow.contact_email || '',
    ordersEmail: agRow.contact_email || adminProf.email || '',
    emailVerified: true,
    warehouseAccount: whProf
      ? { id: whProf.id, name: whProf.full_name || 'Magazzino', email: whProf.email, password: '••••••••', isActive: whProf.is_active }
      : null,
    activeCatalogId,
    sectorCategories: Array.from(sectorSet),
    productTypes: Array.from(typeMap.values()),
    brands,
    catalogs,
    agents: agentProfs.map(a => {
      const assignedCatalogIds = agentCatalogRows
        .filter(r => r.agent_id === a.id)
        .map(r => r.catalog_id);

      const assignedBrandIds = agentBrandRows
        .filter(r => r.agent_id === a.id)
        .map(r => r.brand_id);

      const agentBrandNames = assignedBrandIds
        .map(bid => brandById.get(bid))
        .filter(Boolean);

      const assignedSectors = agentSectorRows.filter(r => r.agent_id === a.id);
      const categories = Array.from(new Set(assignedSectors.map(s => s.sector_key).filter(Boolean)));
      const categoryKeys = Array.from(new Set(assignedSectors.map(s => s.category_key).filter(Boolean)));
      const zones = Array.from(new Set(assignedSectors.map(s => s.zone).filter(Boolean)));

      return {
        id: a.id,
        name: a.full_name || a.email,
        full_name: a.full_name || a.email,
        email: a.email,
        password: '••••••••',
        avatar_url: a.avatar_url || '',
        phone: '',
        whatsapp: '',
        assignedCatalogIds,
        assignedBrandIds,
        brands: agentBrandNames,
        assignedSectors,
        categories,
        categoryKeys,
        zones,
        isActive: Boolean(a.is_active)
      };
    }),
    orders,
    ratings: []
  };
}
window.mapWorkspaceToUiAgency = mapWorkspaceToUiAgency;

async function syncWorkspaceIntoAppState() {
  const prevId = getCurrentAgency()?.activeCatalogId || null;
  const ws = await loadAgencyWorkspaceData();
  const mapped = mapWorkspaceToUiAgency(ws, prevId);
  appState.agencies = [mapped];
  return mapped;
}
window.syncWorkspaceIntoAppState = syncWorkspaceIntoAppState;

window.addEventListener('DOMContentLoaded', async () => {
  if (typeof loadRememberedCredentials === 'function') {
    loadRememberedCredentials();
  }

  const routeParams = typeof getCatalogRouteParamsFromUrl === 'function'
    ? getCatalogRouteParamsFromUrl()
    : {};
  const { catalogParam, slugParam, agencyParam, agentParam, productParam } = routeParams;
  const hasPublicParam = Boolean(catalogParam || slugParam || agencyParam || agentParam || productParam);

  if (hasPublicParam) {
    window.isPublicShareMode = true;
    window.publicShareAgentId = agentParam || null;
    if (typeof isPublicShareMode !== 'undefined') isPublicShareMode = true;
    if (typeof publicShareAgentId !== 'undefined') publicShareAgentId = agentParam || null;

    document.getElementById('view-auth')?.classList.add('hidden');

    try {
      const shareData = typeof loadPublicCatalogShareRpc === 'function'
        ? await loadPublicCatalogShareRpc({
            agencyId: agencyParam,
            catalogId: catalogParam,
            agentId: agentParam,
            slug: slugParam
          })
        : null;

      if (shareData && shareData.agency && shareData.catalog) {
        const mappedPublicAgency = mapWorkspaceToUiAgency({
          agency: {
            id: shareData.agency.id,
            name: shareData.agency.agency_name || shareData.agency.name,
            contact_email: shareData.agency.contact_email,
            phone: shareData.agency.contact_phone || ''
          },
          brands: [],
          catalogs: [shareData.catalog],
          products: shareData.products || [],
          teamProfiles: shareData.agent ? [{ ...shareData.agent, role: 'agent', is_active: true }] : [],
          orders: [],
          publicCopyRequests: []
        }, shareData.catalog.id);

        appState.agencies = [mappedPublicAgency];
        appState.session = null;
        if (typeof isAdminCatalogPreview !== 'undefined') isAdminCatalogPreview = false;

        openPublicWelcomeScreen({
          agencyName: shareData.agency.agency_name || shareData.agency.name,
          catalogName: shareData.catalog.title,
          agent: shareData.agent
        });

        if (productParam) {
          enterCatalogFromWelcome();
          openProductDetail(productParam);
        }

        if (window.lucide?.createIcons) window.lucide.createIcons();
        return;
      }

      if (productParam && typeof loadPublicProductByRpc === 'function') {
        const pubProd = await loadPublicProductByRpc(productParam);
        if (pubProd && pubProd.product && pubProd.agency) {
          const prodRow = pubProd.product;
          const agRow = pubProd.agency;
          const mappedSingle = mapWorkspaceToUiAgency({
            agency: {
              id: agRow.id,
              name: agRow.agency_name || agRow.name,
              contact_email: agRow.contact_email,
              phone: agRow.contact_phone || ''
            },
            brands: [],
            catalogs: [{
              id: prodRow.catalog_id || 'public-catalog',
              title: agRow.agency_name || 'Catalogo',
              sector_category: 'Primaria',
              is_published: true
            }],
            products: [{
              ...prodRow,
              catalog_id: prodRow.catalog_id || 'public-catalog',
              title: prodRow.name || prodRow.title
            }],
            teamProfiles: [],
            orders: [],
            publicCopyRequests: []
          }, prodRow.catalog_id || 'public-catalog');

          appState.agencies = [mappedSingle];
          appState.session = null;
          if (typeof isAdminCatalogPreview !== 'undefined') isAdminCatalogPreview = false;

          document.documentElement.classList.remove('is-public-share-boot');
          openCatalogScreen();
          openProductDetail(prodRow.id);
          if (window.lucide?.createIcons) window.lucide.createIcons();
          return;
        }
      }

      document.documentElement.classList.remove('is-public-share-boot');
      document.getElementById('view-auth')?.classList.remove('hidden');
      showToast('Catalogo o prodotto non disponibile o non pubblicato.');
    } catch (err) {
      document.documentElement.classList.remove('is-public-share-boot');
      document.getElementById('view-auth')?.classList.remove('hidden');
      showToast(err.message || 'Risorsa pubblica non disponibile');
    }
  }

  const ctx = await restorePortalSession();
  if (ctx && ctx.profile) {
    await applySupabaseSessionContext(ctx);
  }

  if (window.lucide?.createIcons) window.lucide.createIcons();
});
