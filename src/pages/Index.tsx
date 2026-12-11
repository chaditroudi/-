import { useAppDispatch } from '@/store/hooks';
import { stockApi } from '@/store/api/stockApi';
import { DataState } from '@/components/shared/DataState';
import { PRODUCTION_VIEWS, type ProductionView } from '@/components/production/views';
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { TopHeader } from "@/components/layout/TopHeader";
import { WorkflowNavigation } from "@/components/layout/WorkflowNavigation";
import { CommandMenu } from "@/components/layout/CommandMenu";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
// HomePage is always the default tab — keep eager so it renders without a Suspense flash.
import { HomePage } from "@/components/home/HomePage";
import { ModuleHubPage } from "@/components/home/ModuleHub";
import { activeHubOf, getNavigation, hubIdFromView, HUB_VIEW_PREFIX, type NavDestination, type NavHub } from "@/lib/navigation";
import { useSuppliers } from "@/hooks/useSuppliers";
import { useMaterials } from "@/hooks/useMaterials";
import { useReceptions } from "@/hooks/useReceptions";
import { useProductionOrders } from "@/hooks/useProduction";
import { useAuthContext } from "@/contexts/AuthContext";
import { ROLE_CONFIG } from "@/types/roles";
import { canPerformAction, getAccessibleTabs, getRoleWorkspaceProfile, getShellDensity, landsOnSupplierPortal, type AppTab } from "@/lib/roleAccess";
import { getDailyAction, getFloorLandingTarget } from "@/lib/roleLanding";
import { canRead, canWrite } from "@/lib/apiAccess";
import { getReceptionPermissions } from "@/lib/receptionWorkflow";
import { RestrictedScreen } from "@/components/auth/RestrictedScreen";
import { AppErrorBoundary } from "@/components/shared/AppErrorBoundary";
import { APP_TAB_META } from "@/lib/appTabs";
import { useFactoryShellMetrics } from "@/hooks/useFactoryShellMetrics";
import { useQueryClient } from "@tanstack/react-query";
import { Navigate, useSearchParams } from "react-router-dom";
import { useSettingsContext } from "@/contexts/SettingsContext";
import { AiGuideProvider } from "@/contexts/AiGuideContext";
import { useBranding } from "@/hooks/useBranding";
import type { SiteFeatures } from "@/types/settings";
import { PRODUCT } from "@/lib/productMeta";

// ── Lazy-loaded tab content ───────────────────────────────────────────────────
// Each import() call becomes its own JS chunk that loads ONLY when that tab is
// first visited. On subsequent visits the browser uses the cached chunk.

const ReceptionDashboardV2   = lazy(() => import('@/components/reception').then(m => ({ default: m.ReceptionDashboardV2 })));
const DocumentsWorkspace     = lazy(() => import('@/components/documents/DocumentsWorkspace').then(m => ({ default: m.DocumentsWorkspace })));
const FichesTechniquesHub    = lazy(() => import('@/components/fiches').then(m => ({ default: m.FichesTechniquesHub })));
const SuppliersList          = lazy(() => import('@/components/mes/SuppliersList').then(m => ({ default: m.SuppliersList })));
const MaterialsList          = lazy(() => import('@/components/mes/MaterialsList').then(m => ({ default: m.MaterialsList })));
const AlertsCenter           = lazy(() => import('@/pages/AlertsCenter'));
const StorageZonesOverview   = lazy(() => import('@/components/batches/StorageZonesOverview').then(m => ({ default: m.StorageZonesOverview })));
const ProductionWorkspace    = lazy(() => import('@/components/production/ProductionWorkspace').then(m => ({ default: m.ProductionWorkspace })));
const PackagingDashboard     = lazy(() => import('@/components/packaging/PackagingDashboard').then(m => ({ default: m.PackagingDashboard })));
const QualityDashboard       = lazy(() => import('@/components/quality/QualityDashboard').then(m => ({ default: m.QualityDashboard })));
const SettingsDashboard      = lazy(() => import('@/components/settings/SettingsDashboard').then(m => ({ default: m.SettingsDashboard })));
const AnalyticsDashboard     = lazy(() => import('@/components/analytics').then(m => ({ default: m.AnalyticsDashboard })));
const PurchasingDashboard    = lazy(() => import('@/components/purchasing').then(m => ({ default: m.PurchasingDashboard })));
const MaintenanceDashboard   = lazy(() => import('@/components/maintenance').then(m => ({ default: m.MaintenanceDashboard })));
const LogisticsDashboard     = lazy(() => import('@/components/logistics').then(m => ({ default: m.LogisticsDashboard })));
const HRDashboard            = lazy(() => import('@/components/employees').then(m => ({ default: m.HRDashboard })));
const ScanStation            = lazy(() => import('@/components/scan/ScanStation').then(m => ({ default: m.ScanStation })));
const FactoryCommandCenter   = lazy(() => import('@/components/home/FactoryCommandCenter').then(m => ({ default: m.FactoryCommandCenter })));
const SageOperationsHub      = lazy(() => import('@/components/home/SageOperationsHub').then(m => ({ default: m.SageOperationsHub })));
const ExportDashboard        = lazy(() => import('@/components/export/ExportDashboard').then(m => ({ default: m.ExportDashboard })));
const CustomersDashboard     = lazy(() => import('@/components/customers/CustomersDashboard'));

// ── Suspense fallback ─────────────────────────────────────────────────────────
const TabLoader = () => (
  <div role="status" className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground">
    <div className="h-4 w-4 animate-spin rounded-full border-2 border-primary/20 border-t-primary" />
    Chargement…
  </div>
);

// ── Static lookup tables (module-level — never recreated) ─────────────────────

const TAB_SECTION_LABEL: Partial<Record<AppTab, string>> = {
  home: "Accueil Atelier",
  live: "Opérations", scan: "Scanner un lot", alerts: "Alertes en direct",
  receptions: "Atelier — Réception & Pesée",
  storage: "Atelier — Stock & Chambres Froides",
  production: "Atelier — Traitement & Triage",
  packaging: "Atelier — Conditionnement",
  logistics: "Atelier — Expédition & Sortie",
  export: "Bureau — Export & Douane",
  "stock-dashboard": "Atelier — Stock & Chambres Froides", "stock-lots": "Atelier — Stock & Chambres Froides",
  "stock-products": "Atelier — Stock & Chambres Froides", "stock-movements": "Atelier — Stock & Chambres Froides",
  suppliers: "Bureau — Fournisseurs", materials: "Bureau — Articles", purchasing: "Bureau — Achats & Règlements",
  maintenance: "Bureau — Maintenance", quality: "Bureau — Qualité & CAPA", hr: "Bureau — Ressources Humaines",
  analytics: "Direction — Indicateurs", "sage-operations": "Direction — Cockpit Usine", customers: "Bureau — Clients",
  settings: "Administration & Paramètres",
};

const TAB_FEATURE_MAP: Partial<Record<AppTab, keyof SiteFeatures>> = {
  receptions: 'receptions_enabled',
  production: 'production_enabled',
  packaging: 'packaging_enabled',
  logistics: 'logistics_enabled',
  purchasing: 'purchasing_enabled',
  analytics: 'analytics_enabled',
  alerts: 'alerts_enabled',
  suppliers: 'supplier_master_enabled',
  materials: 'materials_master_enabled',
  storage: 'stock_enabled',
  'stock-dashboard': 'stock_enabled',
  'stock-lots': 'stock_enabled',
  'stock-products': 'stock_enabled',
  'stock-movements': 'stock_enabled',
  'sage-operations': 'sage_enabled',
};

const SUPPLIER_TABS = ['suppliers', 'purchasing', 'receptions'] as const;
const MATERIAL_TABS = ['materials', 'purchasing', 'receptions'] as const;
const LEGACY_STOCK_TABS = ['stock-dashboard', 'stock-lots', 'stock-products', 'stock-movements'] as const;
const legacyStockFocus = (tab: string | null): string | undefined => {
  if (tab === 'stock-lots') return 'lots';
  if (tab === 'stock-products') return 'zones';
  if (tab === 'stock-movements') return 'mouvements';
  return undefined;
};

// ── Component ─────────────────────────────────────────────────────────────────

const Index = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const { roles, profile, isAdmin, signOut } = useAuthContext();
  const { settings } = useSettingsContext();
  const { companyName } = useBranding();
  const queryClient = useQueryClient();

  // ── Workspace & accessible tabs ───────────────────────────────────────────

  const workspaceProfile = useMemo(() => getRoleWorkspaceProfile(roles), [roles]);
  const isFloor = useMemo(() => getShellDensity(roles) === 'floor', [roles]);

  const roleAccessibleTabs = useMemo(() => getAccessibleTabs(roles), [roles]);

  const accessibleTabs = useMemo(
    () => roleAccessibleTabs.filter(tab => {
      const featureKey = TAB_FEATURE_MAP[tab];
      return featureKey ? settings.features?.[featureKey] ?? true : true;
    }),
    [roleAccessibleTabs, settings.features],
  );

  const dailyAction = useMemo(() => getDailyAction(roles, accessibleTabs), [roles, accessibleTabs]);
  const receptionPerms = useMemo(() => getReceptionPermissions(roles), [roles]);
  const canInspect = receptionPerms.canRunQc;
  const isInspectorOnly = canInspect && !receptionPerms.canRegister;
  const isExternalPortal = landsOnSupplierPortal(roles)
    || (roles.length > 0 && roles.every(role => role === 'client_externe' || role === 'partenaire_client_export'));
  // Workspace hubs for supervisors and direction. Floor workers stay on their dock and station.
  const navHubs = useMemo<NavHub[] | null>(() => {
    if (isFloor) return null;
    const hubs = getNavigation(accessibleTabs, canInspect);
    return hubs.length > 1 ? hubs : null;
  }, [accessibleTabs, canInspect, isFloor]);
  const primaryTabs = useMemo(
    () => workspaceProfile.primaryTabs.filter(tab => accessibleTabs.includes(tab)),
    [workspaceProfile.primaryTabs, accessibleTabs],
  );

  // Overflow is the role's secondary list only. Dumping every authorized tab
  // into "Plus" is what made the phone menu feel like a full ERP.
  const quickTabs = useMemo(
    () => workspaceProfile.quickTabs.filter(tab => accessibleTabs.includes(tab) && !primaryTabs.includes(tab)),
    [workspaceProfile.quickTabs, accessibleTabs, primaryTabs],
  );

  // ── Permission flags ──────────────────────────────────────────────────────

  const {
    canReadSuppliers, canReadMaterials, canReadProduction,
    canReadReceptionsMetrics, canReadBatchMetrics, canReadAlertsMetrics,
    canManagePurchasingData, canManageStorageZones,
  } = useMemo(() => ({
    canReadSuppliers:         accessibleTabs.some(t => (SUPPLIER_TABS as readonly string[]).includes(t)),
    canReadMaterials:         accessibleTabs.some(t => (MATERIAL_TABS as readonly string[]).includes(t)),
    canReadProduction:        accessibleTabs.includes('production'),
    canReadReceptionsMetrics: accessibleTabs.includes('receptions'),
    // La file qualité vit sous Réception depuis la suppression de l'onglet Lots Qualité.
    canReadBatchMetrics:      accessibleTabs.includes('receptions') || accessibleTabs.includes('quality'),
    canReadAlertsMetrics:     accessibleTabs.includes('alerts'),
    canManagePurchasingData:  isAdmin || canPerformAction(roles, 'purchasing_management'),
    canManageStorageZones:    canWrite(roles, 'storageZoneManage'),
  }), [accessibleTabs, isAdmin, roles]);

  const roleLabel = useMemo(
    () => roles[0] ? ROLE_CONFIG[roles[0]]?.label : undefined,
    [roles],
  );

  // ── Data fetching ─────────────────────────────────────────────────────────
  // Data is fetched eagerly (role-gated) so it is ready when the user opens a tab.
  // Only the component *code* is deferred via lazy().

  const supplierSource = useSuppliers({ enabled: !isExternalPortal && canReadSuppliers });
  const { data: suppliers = [], refetch: refetchSuppliers } = supplierSource;
  const materialSource = useMaterials({ enabled: !isExternalPortal && canReadMaterials });
  const { data: materials = [], refetch: refetchMaterials } = materialSource;
  const { data: receptions = [] } = useReceptions({ enabled: !isExternalPortal && canReadProduction });
  const productionQuery = useProductionOrders({ enabled: !isExternalPortal && canReadProduction });
  const { data: productionOrders = [] } = productionQuery;

  const features = settings.features;
  const stagesReadable = !!features.phase2_enabled && canRead(roles, 'stageLots');

  const {
    draftReceptions, waitingQcReceptions, inQcReceptions, releasedReceptions,
    activeAlertsCount, pendingReceptions, qualityLots, quarantinedLots,
    inProgressOrders, storedLots, phase2Active, phase2Waiting, waitingLots,
    validatedPFLots, activePackagingOrders, pendingShipments, coverage,
  } = useFactoryShellMetrics({
    enableReceptions:      !isExternalPortal && canReadReceptionsMetrics && canRead(roles, 'receptions'),
    enableReceptionAlerts: !isExternalPortal && canRead(roles, 'receptionAlerts'),
    enableReceptionLots:   !isExternalPortal && canRead(roles, 'receptionLots'),
    enableProduction:      !isExternalPortal && canReadProduction,
    enableBatchAlerts:     !isExternalPortal && (canReadBatchMetrics || canRead(roles, 'stockLots') || isAdmin),
    enablePhase2:          !isExternalPortal && stagesReadable,
    enableStock:           !isExternalPortal && !!features.stock_enabled && canRead(roles, 'stockLots'),
    enablePackaging:       !isExternalPortal && !!features.packaging_enabled && canRead(roles, 'packagingOrders'),
    enableLogistics:       !isExternalPortal && !!features.logistics_enabled && canRead(roles, 'shipments'),
  });

  // ── Memoized prop objects ─────────────────────────────────────────────────

  const homeMetrics = useMemo(() => ({
    draftReceptions, waitingQcReceptions, inQcReceptions, releasedReceptions,
    pendingReceptions, inProgressOrders, qualityLots, quarantinedLots,
    storedLots, activeAlertsCount, phase2Active, phase2Waiting,
    validatedPFLots, activePackagingOrders, pendingShipments, coverage,
  }), [
    draftReceptions, waitingQcReceptions, inQcReceptions, releasedReceptions,
    pendingReceptions, inProgressOrders, qualityLots, quarantinedLots,
    storedLots, activeAlertsCount, phase2Active, phase2Waiting,
    validatedPFLots, activePackagingOrders, pendingShipments, coverage,
  ]);

  const mobileMetrics = useMemo(() => ({
    activeAlertsCount,
    pendingReceptions,
    qualityQueueCount: qualityLots,
    inProgressOrders,
    storedLots,
  }), [activeAlertsCount, pendingReceptions, qualityLots, inProgressOrders, storedLots]);

  // ── Tab resolution ────────────────────────────────────────────────────────

  const floorLanding = useMemo(
    () => getFloorLandingTarget(roles, accessibleTabs, { stagesReadable }),
    [accessibleTabs, roles, stagesReadable],
  );

  const preferredDefaultTab = useMemo<AppTab>(() => {
    if (floorLanding) return floorLanding.tab;
    if (accessibleTabs.includes('home')) return 'home';
    const configured = settings.interface.default_home_tab as AppTab;
    if (accessibleTabs.includes(configured)) return configured;
    if (accessibleTabs.includes(workspaceProfile.defaultTab)) return workspaceProfile.defaultTab;
    return accessibleTabs[0] ?? 'home';
  }, [accessibleTabs, floorLanding, settings.interface.default_home_tab, workspaceProfile.defaultTab]);

  const resolveTab = useCallback((candidate: string | null): AppTab => {
    // Stock was consolidated into one 'storage' work-center; legacy stock-* deep
    // links (notifications, workflow steps, settings) still resolve to it.
    if (candidate && (LEGACY_STOCK_TABS as readonly string[]).includes(candidate) && accessibleTabs.includes('storage')) {
      return 'storage';
    }
    if (candidate && accessibleTabs.includes(candidate as AppTab)) return candidate as AppTab;
    return preferredDefaultTab;
  }, [accessibleTabs, preferredDefaultTab]);

  const requestedTab = searchParams.get('tab');
  const isLegacyStockAllowed = Boolean(
    requestedTab
    && (LEGACY_STOCK_TABS as readonly string[]).includes(requestedTab)
    && accessibleTabs.includes('storage'),
  );
  // A typed or shared address for a screen this role lacks says so, instead of moving them.
  const deniedTab = requestedTab && requestedTab in APP_TAB_META && !isLegacyStockAllowed && resolveTab(requestedTab) !== requestedTab
    ? requestedTab as AppTab
    : null;
  const [activeTab, setActiveTab] = useState<AppTab>(() => resolveTab(requestedTab));

  // ── Navigation callbacks ──────────────────────────────────────────────────

  const [phase2PreselectedLot, setPhase2PreselectedLot] = useState<string | undefined>(() =>
    searchParams.get('lot') || undefined,
  );
  const [productionView, setProductionView] = useState<ProductionView>(() => {
    const requested = searchParams.get('tab') === 'production'
      ? searchParams.get('module') ?? searchParams.get('view')
      : !searchParams.get('tab') && floorLanding?.tab === 'production'
        ? floorLanding.view
        : null;
    return PRODUCTION_VIEWS.find(view => view === requested) ?? 'today';
  });
  const [purchasingFocus, setPurchasingFocus] = useState<string | undefined>(() =>
    searchParams.get('tab') === 'purchasing' ? searchParams.get('focus') || undefined : undefined,
  );
  const [storageFocus, setStorageFocus] = useState<string | undefined>(() =>
    searchParams.get('focus') || legacyStockFocus(requestedTab),
  );
  const [prefillReceptionPOId, setPrefillReceptionPOId] = useState<string | undefined>();
  const [receptionView, setReceptionView] = useState<string | undefined>(() =>
    searchParams.get('tab') === 'receptions'
      ? searchParams.get('view') || undefined
      : !searchParams.get('tab') && floorLanding?.tab === 'receptions'
        ? floorLanding.view
        : undefined,
  );
  const [logisticsView, setLogisticsView] = useState<string | undefined>(() =>
    searchParams.get('tab') === 'logistics' ? searchParams.get('view') || undefined : undefined,
  );
  const [documentAction, setDocumentAction] = useState<string | undefined>(() =>
    searchParams.get('action') === 'new' ? 'new' : undefined,
  );
  const [homeView, setHomeView] = useState<string | undefined>(() =>
    searchParams.get('tab') === 'home' && (searchParams.get('view') === 'fiches' || searchParams.get('view')?.startsWith('hub-'))
      ? searchParams.get('view') ?? undefined : undefined,
  );
  const [ficheDeepLink, setFicheDeepLink] = useState<string | undefined>(() =>
    searchParams.get('fiche') || undefined,
  );

  // Sync URL params ↔ shell state (handles popstate Back/Forward & external navigate() calls).
  useEffect(() => {
    const nextTab = resolveTab(requestedTab);
    setActiveTab(prev => (prev !== nextTab ? nextTab : prev));

    const viewParam = searchParams.get('view') || undefined;
    const moduleParam = searchParams.get('module') || undefined;
    const focusParam = searchParams.get('focus') || undefined;
    const lotParam = searchParams.get('lot') || undefined;
    const actionParam = searchParams.get('action') === 'new' ? 'new' : undefined;
    const ficheParam = searchParams.get('fiche') || undefined;

    if (nextTab === 'production') {
      const requested = moduleParam ?? viewParam ?? (!requestedTab && floorLanding?.tab === 'production' ? floorLanding.view : undefined);
      const valid = PRODUCTION_VIEWS.find(v => v === requested);
      if (valid) setProductionView(prev => (prev !== valid ? valid : prev));
      setPhase2PreselectedLot(lotParam);
    } else {
      setPhase2PreselectedLot(undefined);
    }
    setPurchasingFocus(nextTab === 'purchasing' ? focusParam : undefined);
    setStorageFocus(nextTab === 'storage' ? (focusParam || legacyStockFocus(requestedTab)) : undefined);
    setReceptionView(nextTab === 'receptions' ? (viewParam ?? (!requestedTab && floorLanding?.tab === 'receptions' ? floorLanding.view : undefined)) : undefined);
    setLogisticsView(nextTab === 'logistics' ? viewParam : undefined);
    setHomeView(nextTab === 'home' && (viewParam === 'fiches' || viewParam?.startsWith('hub-')) ? viewParam : undefined);
    setDocumentAction(actionParam);
    setFicheDeepLink(ficheParam);

    if (!deniedTab && requestedTab !== nextTab) {
      const legacyFocus = legacyStockFocus(requestedTab);
      const landingView = !requestedTab && floorLanding?.tab === nextTab ? floorLanding.view : undefined;
      setSearchParams(prev => {
        const p = new URLSearchParams(prev);
        p.set('tab', nextTab);
        if (landingView && !p.get('view')) p.set('view', landingView);
        if (legacyFocus && !p.get('focus')) p.set('focus', legacyFocus);
        return p;
      }, { replace: true });
    }
  }, [deniedTab, floorLanding, requestedTab, resolveTab, searchParams, setSearchParams]);

  const currentMeta = useMemo(
    () => APP_TAB_META[activeTab] ?? APP_TAB_META.home,
    [activeTab],
  );

  const handleNavigate = useCallback((tab: string, options?: import('@/lib/appNavigate').AppNavigateOptions | string) => {
    const opts = typeof options === 'string' ? { prefillPOId: options } : (options || {});
    setPrefillReceptionPOId(tab === 'receptions' ? opts.prefillPOId : undefined);
    if (tab === 'production') {
      const requested = (opts.module ?? opts.view) as ProductionView | undefined;
      setProductionView(requested && PRODUCTION_VIEWS.includes(requested) ? requested : 'today');
      if (opts.lot) setPhase2PreselectedLot(opts.lot);
    }
    if (tab === 'purchasing' && opts.focus) setPurchasingFocus(opts.focus);
    if (tab === 'storage') setStorageFocus(opts.focus || legacyStockFocus(tab));
    else setStorageFocus(undefined);
    if (tab === 'receptions') setReceptionView(opts.view);
    else setReceptionView(undefined);
    if (tab === 'logistics') setLogisticsView(opts.view);
    else setLogisticsView(undefined);
    if (tab === 'home') setHomeView(opts.view === 'fiches' || opts.view?.startsWith('hub-') ? opts.view : undefined);
    else setHomeView(undefined);
    setFicheDeepLink(opts.focus?.startsWith('FT-') ? opts.focus : undefined);
    setDocumentAction(opts.action === 'new' ? 'new' : undefined);
    const nextTab = resolveTab(tab);
    const resolvedFocus = opts.focus || (nextTab === 'storage' ? legacyStockFocus(tab) : undefined);
    setActiveTab(nextTab);
    setSearchParams(prev => {
      const p = new URLSearchParams(prev);
      p.set('tab', nextTab);
      if (opts.view) p.set('view', opts.view); else p.delete('view');
      if (opts.module) p.set('module', opts.module); else p.delete('module');
      if (opts.lot) p.set('lot', opts.lot); else p.delete('lot');
      if (resolvedFocus) p.set('focus', resolvedFocus); else p.delete('focus');
      if (opts.action) p.set('action', opts.action); else p.delete('action');
      if (opts.focus?.startsWith('FT-')) p.set('fiche', opts.focus); else p.delete('fiche');
      return p;
    }, { replace: false });
  }, [resolveTab, setSearchParams]);

  const handleGoHome        = useCallback(() => handleNavigate('home'),       [handleNavigate]);
  const handleGoToProduction= useCallback(() => handleNavigate('production'), [handleNavigate]);

  const handleProductionViewChange = useCallback((view: ProductionView) => {
    setProductionView(view);
    setSearchParams(prev => {
      const p = new URLSearchParams(prev);
      p.set('tab', 'production');
      p.set('view', view);
      p.delete('module');
      return p;
    }, { replace: true });
  }, [setSearchParams]);

  const handleReceptionViewChange = useCallback((view: string) => {
    setReceptionView(view);
    setSearchParams(prev => {
      const p = new URLSearchParams(prev);
      p.set('tab', 'receptions');
      p.set('view', view);
      return p;
    }, { replace: true });
  }, [setSearchParams]);

  const refreshDispatch = useAppDispatch();
  const handleRefresh = useCallback(async () => {
    refreshDispatch(stockApi.util.invalidateTags(['StockLot', 'StockLocation', 'StockMovement', 'StockProduct', 'StockSummary']));
    await Promise.all([
      canReadSuppliers ? refetchSuppliers() : Promise.resolve(),
      canReadMaterials ? refetchMaterials() : Promise.resolve(),
      queryClient.invalidateQueries(),
      ...refreshDispatch(stockApi.util.getRunningQueriesThunk()),
      ...(!productionQuery.isUninitialized ? [productionQuery.refetch()] : []),
    ]);
  }, [canReadSuppliers, canReadMaterials, refetchSuppliers, refetchMaterials, queryClient, refreshDispatch, productionQuery]);

  // ── Page content ──────────────────────────────────────────────────────────

  // Hubs reuse the existing deep links: a destination is a tab plus its view; a hub page is home + view hub-<id>.
  const openDestination = useCallback((dest: NavDestination) => handleNavigate(dest.tab, dest.options), [handleNavigate]);
  const openHub = useCallback((hub: NavHub) => {
    const screens = hub.destinations.filter((dest) => dest.tab !== 'home');
    if (hub.id === 'today' || screens.length === 0) handleNavigate('home');
    else if (screens.length === 1) openDestination(screens[0]);
    else handleNavigate('home', { view: `${HUB_VIEW_PREFIX}${hub.id}` });
  }, [handleNavigate, openDestination]);
  const effectiveReceptionView = receptionView ?? (activeTab === 'receptions' && isInspectorOnly ? 'qc' : undefined);
  const activeHub = useMemo(
    () => (navHubs ? activeHubOf(navHubs, activeTab, effectiveReceptionView, canInspect, hubIdFromView(activeTab === 'home' ? homeView : undefined)) : undefined),
    [navHubs, activeTab, effectiveReceptionView, canInspect, homeView],
  );
  // Live counts on hub tiles; unknown stays unknown (null), never a zero.
  const hubCounts = useMemo(() => ({
    alerts: activeAlertsCount, qc: qualityLots, receptions: pendingReceptions, storage: quarantinedLots,
    production: inProgressOrders, packaging: activePackagingOrders, logistics: pendingShipments,
  }), [activeAlertsCount, qualityLots, pendingReceptions, quarantinedLots, inProgressOrders, activePackagingOrders, pendingShipments]);

  const renderContent = () => {
    switch (activeTab) {
      case 'home':
        if (hubIdFromView(homeView)) {
          const hub = navHubs?.find((item) => item.id === hubIdFromView(homeView));
          if (hub) return <ModuleHubPage hub={hub} counts={hubCounts} onOpen={openDestination} />;
        }
        if (homeView === 'fiches') {
          return (
            <FichesTechniquesHub
              onNavigate={handleNavigate}
              accessibleTabs={accessibleTabs}
              initialFicheId={ficheDeepLink}
            />
          );
        }
        return (
          <HomePage roles={roles} userName={profile?.full_name}
            canInspect={getReceptionPermissions(roles).canRunQc}
            onNavigate={handleNavigate}
            accessibleTabs={accessibleTabs}
            metrics={homeMetrics}
            hubs={navHubs}
            hubCounts={hubCounts}
            onOpenDestination={openDestination}
          />
        );
      case 'live':
        return <FactoryCommandCenter />;
      case 'scan':
        return <ScanStation onNavigate={handleNavigate} />;
      case 'sage-operations':
        return <SageOperationsHub onNavigate={handleNavigate} accessibleTabs={accessibleTabs} />;
      case 'analytics':
        return <AnalyticsDashboard />;
      case 'stock-dashboard':
      case 'stock-lots':
        return <StorageZonesOverview canManage={canManageStorageZones} defaultTab="lots" focus={storageFocus} />;
      case 'stock-products':
        return <StorageZonesOverview canManage={canManageStorageZones} defaultTab="zones" focus={storageFocus} />;
      case 'stock-movements':
        return <StorageZonesOverview canManage={canManageStorageZones} defaultTab="movements" focus={storageFocus} />;
      case 'storage':
        return <StorageZonesOverview canManage={canManageStorageZones} focus={storageFocus} />;
      case 'alerts':
        return <AlertsCenter embedded />;
      case 'production':
        return (
          <ProductionWorkspace
            orders={productionOrders}
            ordersData={productionQuery.data}
            ordersSource={{ isLoading: productionQuery.isLoading, error: productionQuery.error, updatedAt: productionQuery.fulfilledTimeStamp, refetch: productionQuery.refetch }}
            receptions={receptions}
            currentUser={profile?.full_name ?? workspaceProfile.workspaceLabel}
            stagesEnabled={stagesReadable}
            view={productionView}
            onViewChange={handleProductionViewChange}
            preSelectedLot={phase2PreselectedLot}
            roles={roles}
          />
        );
      case 'packaging':
        return (
          <PackagingDashboard currentUser={profile?.full_name ?? workspaceProfile.workspaceLabel} />
        );
      case 'quality':
        return (
          <QualityDashboard currentUser={profile?.full_name ?? workspaceProfile.workspaceLabel} />
        );
      case 'export':
        return <ExportDashboard />;
      case 'customers':
        return <CustomersDashboard />;
      case 'settings':
        return <SettingsDashboard onNavigate={handleNavigate} />;
      case 'receptions':
        if (receptionView === 'bra') {
          return (
            <DocumentsWorkspace
              kind="bra"
              canBra={accessibleTabs.includes('receptions')}
              canBde={accessibleTabs.includes('logistics')}
              autoOpenCreate={documentAction === 'new'}
              onNavigate={handleNavigate}
            />
          );
        }
        return (
          <div className="space-y-4">
            {waitingLots.length > 0 && features.phase2_enabled && accessibleTabs.includes('production') && (
              <div className="flex items-center gap-3 rounded-xl border border-warning/30 bg-sand px-4 py-2.5 text-sm">
                <span className="relative flex h-2 w-2 shrink-0">
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-warning" />
                </span>
                <span className="font-semibold text-sand-foreground">
                  {waitingLots.length} lot{waitingLots.length > 1 ? 's' : ''} à transformer
                </span>
                <span className="flex-1" />
                <button
                  onClick={handleGoToProduction}
                  className="shrink-0 rounded-lg border border-warning/40 bg-card px-2.5 py-1 text-xs font-semibold text-sand-foreground transition-colors hover:bg-sand"
                >
                  Production →
                </button>
              </div>
            )}
            <ReceptionDashboardV2
              prefillPurchaseOrderId={prefillReceptionPOId}
              initialView={effectiveReceptionView}
              onViewChange={handleReceptionViewChange}
            />
          </div>
        );
      case 'suppliers':
        return <DataState source={{ ...supplierSource, updatedAt: supplierSource.fulfilledTimeStamp }} data={supplierSource.data} what="les fournisseurs" isEmpty={false}><SuppliersList suppliers={suppliers} canManage={canManagePurchasingData} /></DataState>;
      case 'materials':
        return <DataState source={{ ...materialSource, updatedAt: materialSource.fulfilledTimeStamp }} data={materialSource.data} what="les matières" isEmpty={false}><MaterialsList materials={materials} canManage={canManagePurchasingData} /></DataState>;
      case 'purchasing':
        return <PurchasingDashboard onNavigate={handleNavigate} initialFocus={purchasingFocus} />;
      case 'maintenance':
        return <MaintenanceDashboard />;
      case 'logistics':
        if (logisticsView === 'bde') {
          return (
            <DocumentsWorkspace
              kind="bde"
              canBra={accessibleTabs.includes('receptions')}
              canBde={accessibleTabs.includes('logistics')}
              autoOpenCreate={documentAction === 'new'}
              onNavigate={handleNavigate}
            />
          );
        }
        return <LogisticsDashboard initialView={logisticsView} />;
      case 'hr':
        return <HRDashboard />;
      default:
        return (
          <HomePage roles={roles} userName={profile?.full_name}
            canInspect={getReceptionPermissions(roles).canRunQc}
            onNavigate={handleNavigate}
            accessibleTabs={accessibleTabs}
            metrics={homeMetrics}
          />
        );
    }
  };

  if (landsOnSupplierPortal(roles)) return <Navigate to="/portail" replace />;
  if (roles.length > 0 && roles.every(role => role === 'client_externe' || role === 'partenaire_client_export')) {
    return <div className="mx-auto max-w-lg space-y-4 p-6">
      <h1 className="font-display text-2xl">Espace client</h1>
      <p>Le portail client n’est pas encore disponible. Votre compte ne donne pas accès aux espaces internes de l’usine.</p>
      <button className="rounded-lg border px-4 py-3 focus-visible:outline focus-visible:outline-2" onClick={() => void signOut()}>Se déconnecter</button>
    </div>;
  }

  return (
    <AiGuideProvider
      screen={activeTab}
      entityId={searchParams.get("lot")}
      reasonCode={searchParams.get("error")}
      element={searchParams.get("field")}
    >
    <>
      <CommandMenu accessibleTabs={accessibleTabs} onNavigate={handleNavigate} />
      {/* No sidebar for anyone: hubs across the top for managers, a task dock for floor workers. */}
      <div className="flex min-h-screen min-w-0 flex-col bg-background">

        <TopHeader
          hubs={navHubs}
          activeHub={activeHub}
          activeTab={deniedTab ? '' : activeTab}
          activeView={activeTab === 'home' ? homeView : effectiveReceptionView}
          canInspect={canInspect}
          onOpenHub={openHub}
          onOpenDestination={openDestination}
          station={isFloor && dailyAction ? APP_TAB_META[dailyAction.tab]?.pageTitle : null}
          onRefresh={handleRefresh}
          pageTitle={
            deniedTab
              ? APP_TAB_META[deniedTab]?.pageTitle ?? 'Accès réservé'
              : activeTab === 'receptions' && effectiveReceptionView === 'qc'
              ? 'Contrôle qualité'
              : activeTab === 'home' && homeView === 'fiches'
              ? 'Fiches techniques'
              : activeTab === 'home'
                ? 'Accueil'
                : currentMeta.pageTitle
          }
        />

        {/* The dock: every width for floor workers, phones for everyone else (home included). */}
        <WorkflowNavigation
          activeTab={deniedTab ? '' : activeTab}
          activeView={effectiveReceptionView}
          onTabChange={handleNavigate}
          primaryTabs={primaryTabs}
          quickTabs={quickTabs}
          accessibleTabs={accessibleTabs}
          workTab={dailyAction?.tab ?? null}
          canInspect={getReceptionPermissions(roles).canRunQc}
          floor={isFloor}
          hubs={navHubs}
          onOpenHub={openHub}
          account={{
            name: profile?.full_name || workspaceProfile.workspaceLabel,
            role: roles.map((role) => ROLE_CONFIG[role]?.label).filter(Boolean).join(' · '),
            onSignOut: () => void signOut(),
          }}
          metrics={mobileMetrics}
        />

        <div className="min-w-0 flex-1 overflow-x-clip">
          <div className={`mx-auto w-full max-w-[1600px] px-3 py-4 pb-[calc(6.5rem+env(safe-area-inset-bottom))] sm:px-5 sm:py-6 ${isFloor ? '' : 'lg:pb-10'}`}>
            <div key={activeTab} className="animate-page-enter w-full">
              <AppErrorBoundary scoped resetKey={activeTab}>
                {deniedTab ? (
                  <RestrictedScreen title={APP_TAB_META[deniedTab]?.pageTitle} onLeave={() => handleNavigate(preferredDefaultTab)} />
                ) : (
                  <Suspense fallback={<TabLoader />}>
                    {renderContent()}
                  </Suspense>
                )}
              </AppErrorBoundary>
            </div>
          </div>
        </div>

        <footer className={`mx-auto flex w-full max-w-[1600px] items-center justify-between gap-2 px-4 py-3 text-xs text-muted-foreground sm:px-5 ${isFloor ? 'pb-[calc(6rem+env(safe-area-inset-bottom))]' : 'max-lg:pb-[calc(6rem+env(safe-area-inset-bottom))]'}`}>
          <span>
            © {new Date().getFullYear()} {companyName}
          </span>
          <span className="font-medium text-muted-foreground">
            {PRODUCT.commercialName} v{PRODUCT.version}
          </span>
        </footer>

      </div>
    </>
    </AiGuideProvider>
  );
};

export default Index;
