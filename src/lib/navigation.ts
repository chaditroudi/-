import {
  Activity,
  BarChart3,
  Bell,
  Building2,
  CheckCircle,
  ClipboardList,
  Contact,
  Factory,
  Home,
  Landmark,
  LayoutGrid,
  Package,
  PackageCheck,
  QrCode,
  Scale,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Truck,
  Users,
  Warehouse,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import type { AppTab } from './roleAccess';
import type { AppNavigateOptions } from './appNavigate';

/** One place where a person can go. `tab` + `options` is the existing deep link; nothing new is routed. */
export interface NavDestination {
  key: string;
  tab: AppTab;
  options?: AppNavigateOptions;
  /** i18n key of the label (pageTitle.* / dock.*). */
  labelKey: string;
  /** French label: test selectors and the fallback when a key is missing. */
  label: string;
  descriptionKey: string;
  icon: LucideIcon;
}

export type HubId = 'today' | 'filiere' | 'bureau' | 'direction' | 'system';

export interface NavHub {
  id: HubId;
  labelKey: string;
  label: string;
  icon: LucideIcon;
  destinations: NavDestination[];
}

const d = (key: string, tab: AppTab, label: string, icon: LucideIcon, options?: AppNavigateOptions): NavDestination => ({
  key, tab, options, label, icon, labelKey: `pageTitle.${key}`, descriptionKey: `hubs.describe.${key}`,
});

/** The whole factory, in the order work flows. These are exactly the places the old sidebar offered. */
const HUBS: Array<Omit<NavHub, 'destinations'> & { destinations: NavDestination[] }> = [
  {
    id: 'today', labelKey: 'hubs.today', label: "Aujourd'hui", icon: Home,
    destinations: [
      d('home', 'home', 'Accueil', Home),
      d('scan', 'scan', 'Scanner', QrCode),
      d('alerts', 'alerts', 'Alertes', Bell),
      d('live', 'live', 'En direct', Activity),
    ],
  },
  {
    id: 'filiere', labelKey: 'hubs.filiere', label: 'Filière', icon: Factory,
    destinations: [
      d('receptions', 'receptions', 'Réception', ClipboardList, { view: 'today' }),
      d('qc', 'receptions', 'Contrôle qualité', ShieldCheck, { view: 'qc' }),
      d('storage', 'storage', 'Stock', Warehouse),
      d('production', 'production', 'Production', Factory),
      d('packaging', 'packaging', 'Conditionnement', PackageCheck),
      d('logistics', 'logistics', 'Expédition', Truck),
    ],
  },
  {
    id: 'bureau', labelKey: 'hubs.bureau', label: 'Bureau', icon: Building2,
    destinations: [
      d('quality', 'quality', 'Qualité', CheckCircle),
      d('suppliers', 'suppliers', 'Fournisseurs', Building2),
      d('purchasing', 'purchasing', 'Achats', ShoppingCart),
      d('materials', 'materials', 'Articles', Package),
      d('customers', 'customers', 'Clients', Contact),
      d('export', 'export', 'Export', Scale),
      d('maintenance', 'maintenance', 'Maintenance', Wrench),
      d('hr', 'hr', 'Ressources humaines', Users),
    ],
  },
  {
    id: 'direction', labelKey: 'hubs.direction', label: 'Direction', icon: BarChart3,
    destinations: [
      d('analytics', 'analytics', 'Indicateurs', BarChart3),
      d('sage-operations', 'sage-operations', 'Cockpit usine', Landmark),
    ],
  },
  {
    id: 'system', labelKey: 'hubs.system', label: 'Paramètres', icon: Settings,
    destinations: [d('settings', 'settings', 'Paramètres', Settings)],
  },
];

export const HUB_ICON = LayoutGrid;

/** Hubs this person may open, each holding only the destinations the server serves them.
 * Inspectors get Contrôle qualité as its own destination. Empty hubs disappear. */
export const getNavigation = (accessibleTabs: AppTab[], canInspect: boolean): NavHub[] =>
  HUBS.map((hub) => ({
    ...hub,
    destinations: hub.destinations.filter((dest) =>
      dest.key === 'qc' ? canInspect && accessibleTabs.includes('receptions') : dest.tab === 'home' || accessibleTabs.includes(dest.tab)),
  })).filter((hub) => hub.destinations.length > 0);

const STORAGE_TABS = new Set(['storage', 'stock-dashboard', 'stock-lots', 'stock-products', 'stock-movements']);

/** Which destination the screen on display belongs to. */
export const isDestinationActive = (dest: NavDestination, activeTab: string, activeView?: string, canInspect = false) => {
  const inQc = canInspect && activeTab === 'receptions' && activeView === 'qc';
  if (dest.key === 'qc') return inQc;
  if (dest.key === 'receptions') return activeTab === 'receptions' && !inQc;
  if (dest.tab === 'storage') return STORAGE_TABS.has(activeTab);
  return activeTab === dest.tab;
};

export const activeHubOf = (hubs: NavHub[], activeTab: string, activeView?: string, canInspect = false, hubView?: string): NavHub | undefined =>
  (hubView ? hubs.find((hub) => hub.id === hubView) : undefined)
  ?? hubs.find((hub) => hub.destinations.some((dest) => dest.tab !== 'home' && isDestinationActive(dest, activeTab, activeView, canInspect)))
  ?? hubs.find((hub) => hub.id === 'today');

/** Deep link of a hub page: the existing home tab with a view, so reload and back keep working. */
export const HUB_VIEW_PREFIX = 'hub-';
export const hubIdFromView = (view?: string): HubId | undefined =>
  view?.startsWith(HUB_VIEW_PREFIX) ? (view.slice(HUB_VIEW_PREFIX.length) as HubId) : undefined;
