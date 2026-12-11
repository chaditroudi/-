import { DataState } from '@/components/shared/DataState';
import { canWrite } from '@/lib/apiAccess';
import { useAuthContext } from '@/contexts/AuthContext';
import { useState } from 'react';
import { usePackagingOrders, usePackagingKpis, useLabelTemplates, useStartPackagingOrder } from '@/hooks/usePackaging';
import {
  PackagingOrder,
  ORDER_STATUS_STYLE,
  PACKAGING_FORMAT_CONFIG,
} from '@/types/packaging';
import { PackagingOrderDialog } from './PackagingOrderDialog';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Plus, ClipboardList, Loader2, Play } from 'lucide-react';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import { SummaryStrip } from '@/components/shared/SummaryStrip';
import { cn } from '@/lib/utils';

export function PackagingOrderPanel({ currentUser = 'Utilisateur', floorMode = false }: {
  currentUser?: string;
  floorMode?: boolean;
}) {
  const { roles } = useAuthContext();
  const canCreate = canWrite(roles, 'packagingCreate');
  const canStart = canWrite(roles, 'packagingStart');
  const source = usePackagingOrders();
  const { data: orders = [], isLoading } = source;
  const kpiSource = usePackagingKpis();
  const { data: kpis } = kpiSource;
  const { data: labels = [] } = useLabelTemplates();
  const startOrder = useStartPackagingOrder();

  const [showCreate, setShowCreate] = useState(false);
  const [selectedOrder, setSelectedOrder] = useState<PackagingOrder | null>(null);

  const active = orders.filter((o) => ['EN_COURS', 'PAUSE'].includes(o.status));
  const planned = orders.filter((o) => o.status === 'PLANIFIE');
  const recent = orders.filter((o) => ['TERMINE', 'ANNULE'].includes(o.status)).slice(0, 10);

  return (
<DataState source={source} data={source.data} isEmpty={false} what="les ordres de conditionnement">
    <div className="space-y-4">
      {!floorMode && (
        <DataState source={kpiSource} data={kpis} what="les indicateurs de conditionnement"><SummaryStrip items={[
          { label: 'En cours', value: kpis?.active_orders ?? active.length },
          { label: 'Planifiés', value: kpis?.planned_orders ?? planned.length },
          { label: "Terminés aujourd'hui", value: kpis?.completed_today ?? 0 },
          { label: "Produits aujourd'hui", value: (kpis?.total_produced_today ?? 0).toLocaleString('fr-TN') },
          { label: 'Palettes scellées', value: kpis?.palettes_sealed_today ?? 0 },
          { label: 'Atteinte cible (moy.)', value: kpis?.avg_yield_pct != null ? `${kpis.avg_yield_pct} %` : '—' },
        ]} /></DataState>
      )}

      {/* Active + Planned orders */}
      <Card>
        <CardHeader className="pb-2">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className={floorMode ? 'text-base' : 'text-sm'}>
              {floorMode ? `OF à produire (${active.length + planned.length})` : `Ordres actifs + planifiés (${active.length + planned.length})`}
            </CardTitle>
            {canCreate && (
              <Button data-testid="packaging-create" size={floorMode ? 'lg' : 'sm'} onClick={() => setShowCreate(true)}>
                <Plus className="h-4 w-4 me-1.5" />
                Nouvel OF
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="flex items-center justify-center py-6 gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Chargement…
            </div>
          ) : active.length + planned.length === 0 ? (
            <div className="text-sm text-muted-foreground text-center py-6">
              <ClipboardList className="h-6 w-6 mx-auto mb-2 opacity-30" />
              Aucun ordre actif ou planifié.
            </div>
          ) : (
            <div className={floorMode ? 'space-y-3' : 'divide-y'}>
              {[...active, ...planned].map((order) => {
                const pct = order.target_units > 0
                  ? Math.min(100, Math.round((order.produced_units / order.target_units) * 100))
                  : 0;
                const lbl = labels.find((l) => l.id === order.label_template_id);
                const labelReady = lbl?.status === 'VALIDE';
                const canQuickStart = floorMode && order.status === 'PLANIFIE' && canStart && labelReady;
                return (
                  <div
                    key={order.id}
                    className={cn(
                      floorMode
                        ? 'rounded-2xl border bg-card p-4 space-y-3 shadow-sm'
                        : 'py-3 space-y-2',
                    )}
                  >
                    <div className={cn('flex items-start justify-between gap-3', floorMode && 'flex-col sm:flex-row sm:items-center')}>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className={cn('font-mono font-semibold', floorMode ? 'text-base' : 'text-sm')}>{order.order_number}</span>
                          <Badge className={`text-xs ${ORDER_STATUS_STYLE[order.status]}`}>
                            {order.status.replace('_', ' ')}
                          </Badge>
                          <Badge variant="outline" className="text-xs">{order.line}</Badge>
                          {lbl && lbl.status !== 'VALIDE' && (
                            <Badge className="text-xs bg-amber-100 text-amber-700">Étiq. non validée</Badge>
                          )}
                        </div>
                        <div className="text-xs text-muted-foreground mt-1 flex gap-3 flex-wrap">
                          {!floorMode && <span>{order.bom_name}</span>}
                          <span>Lot: {order.source_lot_number}</span>
                          <span>{PACKAGING_FORMAT_CONFIG[order.bom_format].label}</span>
                          {!floorMode && <span>{order.operator_name}</span>}
                          {order.planned_at && (
                            <span>Prévu: {format(new Date(order.planned_at), 'dd/MM HH:mm', { locale: fr })}</span>
                          )}
                        </div>
                      </div>
                      <div className={cn('flex gap-2 shrink-0', floorMode && 'w-full sm:w-auto')}>
                        {canQuickStart && (
                          <Button
                            size="xl"
                            className="flex-1 sm:flex-initial bg-green-600 hover:bg-green-700 text-white"
                            disabled={startOrder.isPending}
                            onClick={() => startOrder.mutate({ id: order.id, label_status: 'VALIDE' })}
                          >
                            <Play className="h-5 w-5" />
                            Démarrer
                          </Button>
                        )}
                        <Button
                          size={floorMode ? 'xl' : 'sm'}
                          variant={floorMode && !canQuickStart ? 'default' : 'outline'}
                          className={cn(floorMode ? 'flex-1 sm:flex-initial' : 'h-9 px-3 text-xs shrink-0')}
                          onClick={() => setSelectedOrder(order)}
                        >
                          {floorMode ? 'Exécuter' : 'Gérer'}
                        </Button>
                      </div>
                    </div>
                    {order.status !== 'PLANIFIE' && (
                      <div className="space-y-1">
                        <Progress value={pct} className={floorMode ? 'h-2.5' : 'h-2'} />
                        <div className="text-xs text-muted-foreground">
                          {order.produced_units} / {order.target_units} unités · {pct}%
                          {order.metal_detector_failures > 0 && (
                            <span className="text-red-600 font-semibold ms-2">
                              ⚠ Métal x{order.metal_detector_failures}
                            </span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* History */}
      {recent.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Historique récent</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="divide-y">
              {recent.map((order) => {
                const yieldPct = order.target_units > 0
                  ? Math.round((order.produced_units / order.target_units) * 100)
                  : null;
                return (
                  <div key={order.id} className="py-2.5 flex items-center gap-3 text-sm flex-wrap">
                    <span className="font-mono text-xs text-muted-foreground">{order.order_number}</span>
                    <Badge className={`text-xs ${ORDER_STATUS_STYLE[order.status]}`}>
                      {order.status === 'TERMINE' ? 'Terminé' : order.status}
                    </Badge>
                    <span className="text-muted-foreground text-xs truncate max-w-36">{order.bom_name}</span>
                    {yieldPct != null && (
                      <span className={`text-xs ms-auto ${yieldPct < 95 ? 'text-amber-600 font-semibold' : 'text-green-600'}`}>
                        {order.produced_units.toLocaleString('fr-TN')} un. {!floorMode ? `· ${yieldPct}%` : ''}
                      </span>
                    )}
                    {!floorMode && order.cost_tnd_per_kg != null && (
                      <span className="text-xs font-medium">{Number(order.cost_tnd_per_kg).toFixed(3)} TND/kg</span>
                    )}
                    {!floorMode && order.mass_balance_variance_pct != null && (
                      <span className={`text-xs ${Math.abs(Number(order.mass_balance_variance_pct)) > 2 ? 'text-amber-700' : 'text-muted-foreground'}`}>
                        Δ {Number(order.mass_balance_variance_pct).toFixed(1)}%
                      </span>
                    )}
                    {!floorMode && order.duration_minutes != null && (
                      <span className="text-xs text-muted-foreground">{order.duration_minutes} min</span>
                    )}
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Dialogs */}
      <PackagingOrderDialog
        open={showCreate}
        onOpenChange={setShowCreate}
        currentUser={currentUser}
      />
      {selectedOrder && (
        <PackagingOrderDialog
          open={!!selectedOrder}
          onOpenChange={(v) => { if (!v) setSelectedOrder(null); }}
          order={selectedOrder}
          currentUser={currentUser}
        />
      )}
    </div>
</DataState>
  );
}
