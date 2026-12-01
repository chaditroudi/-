import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useSiteSettings } from '@/hooks/useSettings';
import { BrandingPanel } from './branding/BrandingPanel';
import { FeaturesPanel } from './features/FeaturesPanel';
import { PlantInfoPanel } from './plant/PlantInfoPanel';
import { UserManagementPanel } from './users/UserManagementPanel';
import { SignaturePinSelfPanel } from './users/SignaturePinSelfPanel';
import { OperationsPanel } from './operations/OperationsPanel';
import { QualityPanel } from './quality/QualityPanel';
import { DocumentsPanel } from './documents/DocumentsPanel';
import { NotificationsPanel } from './notifications/NotificationsPanel';
import { IntegrationsPanel } from './integrations/IntegrationsPanel';
import { P2PSettingsPanel } from './p2p/P2PSettingsPanel';
import { CostingPanel } from './costing/CostingPanel';
import { ProductAboutPanel } from './ProductAboutPanel';
import { TrustGatesPanel } from './TrustGatesPanel';
import { FichesCmsPanel } from './FichesCmsPanel';
import { DataState } from '@/components/shared/DataState';
import { useOnline } from '@/hooks/useOnline';
import { useSearchParams } from 'react-router-dom';
import type { AppNavigateFn } from '@/lib/appNavigate';
import {
  Palette,
  ToggleLeft,
  Factory,
  Users,
  Settings2,
  ShieldCheck,
  FileText,
  BellRing,
  PlugZap,
  Receipt,
  Coins,
  Info,
  BookOpen,
} from 'lucide-react';

const SETTINGS_TAB_CLASS = 'shrink-0 gap-1.5 min-h-11 px-3';

export function SettingsDashboard({ onNavigate }: { onNavigate?: AppNavigateFn } = {}) {
  const source = useSiteSettings();
  const settings = source.data;
  const online = useOnline();
  const [params, setParams] = useSearchParams();
  const view = params.get('view') || 'plant';

  return (
    <DataState source={{ ...source, updatedAt: source.dataUpdatedAt }} data={settings} what="les paramètres">
    {settings && <div className="space-y-4 min-w-0">
      <Tabs value={view} onValueChange={(value) => setParams(previous => { const next = new URLSearchParams(previous); next.set('view', value); return next; }, { replace: true })}>
        <TabsList className="flex w-full flex-wrap justify-start gap-1">
          <TabsTrigger value="fiches" className={SETTINGS_TAB_CLASS}>
            <BookOpen className="h-3.5 w-3.5" />
            Fiches
          </TabsTrigger>
          <TabsTrigger value="branding" className={SETTINGS_TAB_CLASS}>
            <Palette className="h-3.5 w-3.5" />
            Marque & Couleurs
          </TabsTrigger>
          <TabsTrigger value="features" className={SETTINGS_TAB_CLASS}>
            <ToggleLeft className="h-3.5 w-3.5" />
            Modules
          </TabsTrigger>
          <TabsTrigger value="plant" className={SETTINGS_TAB_CLASS}>
            <Factory className="h-3.5 w-3.5" />
            Infos Usine
          </TabsTrigger>
          <TabsTrigger value="operations" className={SETTINGS_TAB_CLASS}>
            <Settings2 className="h-3.5 w-3.5" />
            Exploitation
          </TabsTrigger>
          <TabsTrigger value="quality" className={SETTINGS_TAB_CLASS}>
            <ShieldCheck className="h-3.5 w-3.5" />
            Qualité
          </TabsTrigger>
          <TabsTrigger value="costing" className={SETTINGS_TAB_CLASS}>
            <Coins className="h-3.5 w-3.5" />
            Coûts
          </TabsTrigger>
          <TabsTrigger value="documents" className={SETTINGS_TAB_CLASS}>
            <FileText className="h-3.5 w-3.5" />
            Documents
          </TabsTrigger>
          <TabsTrigger value="notifications" className={SETTINGS_TAB_CLASS}>
            <BellRing className="h-3.5 w-3.5" />
            Alertes
          </TabsTrigger>
          <TabsTrigger value="p2p" className={SETTINGS_TAB_CLASS}>
            <Receipt className="h-3.5 w-3.5" />
            Achats & P2P
          </TabsTrigger>
          <TabsTrigger value="integrations" className={SETTINGS_TAB_CLASS}>
            <PlugZap className="h-3.5 w-3.5" />
            Intégrations
          </TabsTrigger>
          <TabsTrigger value="users" className={SETTINGS_TAB_CLASS}>
            <Users className="h-3.5 w-3.5" />
            Utilisateurs
          </TabsTrigger>
          <TabsTrigger value="product" className={SETTINGS_TAB_CLASS}>
            <Info className="h-3.5 w-3.5" />
            Produit
          </TabsTrigger>
        </TabsList>

        <TabsContent value="product" className="mt-4 space-y-4">
          <ProductAboutPanel
            onOpenFiches={onNavigate ? () => onNavigate('home', { view: 'fiches' }) : undefined}
          />
          <TrustGatesPanel />
        </TabsContent>
        <TabsContent value="fiches" className="mt-4">
          <FichesCmsPanel settings={settings} />
        </TabsContent>
        <TabsContent value="branding" className="mt-4">
          <BrandingPanel settings={settings} />
        </TabsContent>
        <TabsContent value="features" className="mt-4">
          <FeaturesPanel settings={settings} />
        </TabsContent>
        <TabsContent value="plant" className="mt-4">
          <PlantInfoPanel settings={settings} />
        </TabsContent>
        <TabsContent value="operations" className="mt-4">
          <OperationsPanel settings={settings} />
        </TabsContent>
        <TabsContent value="quality" className="mt-4">
          <QualityPanel settings={settings} />
        </TabsContent>
        <TabsContent value="costing" className="mt-4">
          <CostingPanel settings={settings} />
        </TabsContent>
        <TabsContent value="documents" className="mt-4">
          <DocumentsPanel settings={settings} />
        </TabsContent>
        <TabsContent value="notifications" className="mt-4">
          <NotificationsPanel settings={settings} />
        </TabsContent>
        <TabsContent value="p2p" className="mt-4">
          <P2PSettingsPanel settings={settings} />
        </TabsContent>
        <TabsContent value="integrations" className="mt-4">
          <IntegrationsPanel settings={settings} />
        </TabsContent>
        <TabsContent value="users" className="mt-4 space-y-4">
          <SignaturePinSelfPanel />
          <UserManagementPanel />
        </TabsContent>
      </Tabs>
    </div>}
    </DataState>
  );
}
