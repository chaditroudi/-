import { useState, useEffect, useCallback, useSyncExternalStore } from 'react';
import { DataState } from '@/components/shared/DataState';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Box,
  CheckCircle2,
  ChevronRight,
  Droplets,
  Layers,
  Maximize2,
  Minimize2,
  Package,
  RefreshCw,
  Truck,
  Wind,
  Zap,
  XCircle,
  Info,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';
import { useLiveFactory, useAlertIntelligence } from '@/hooks/useFounderAnalytics';
import { getSseConnection } from '@/lib/sseClient';
import { describeRealtime, getRealtimeStatus, subscribeRealtimeStatus } from '@/lib/realtimeStatus';
import { useBranding } from '@/hooks/useBranding';
import { useOnline } from '@/hooks/useOnline';

// ── Formatters ─────────────────────────────────────────────────────────────────

const ALERT_TYPE_LABELS: Record<string, string> = {
  LOT_SUPPLIER_INTAKE: 'Lots fournisseur entrés',
  LOT_WEIGHED: 'Lots pesés',
  RECEPTION_CREATED: 'Réceptions créées',
};

const fmtKg = (n?: number | null) =>
  n != null
    ? new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(n) + ' kg'
    : '— kg';

const fmtN = (n?: number | null) =>
  n != null ? new Intl.NumberFormat('fr-FR').format(n) : '—';

const fmtPct = (n?: number | null) =>
  n != null ? n.toFixed(1) + ' %' : '— %';

const elapsed = (from?: string | null) => {
  if (!from) return null;
  const ms = Date.now() - new Date(from).getTime();
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
};

// ── Process stage node ─────────────────────────────────────────────────────────

interface NodeProps {
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
  count: number;
  subtext?: string;
  isActive: boolean;
  colorText: string;
  colorBorder: string;
  colorGlow: string;
}

const ProcessNode = ({ label, Icon, count, subtext, isActive, colorText, colorBorder }: NodeProps) => (
  <div className="flex flex-col items-center gap-2.5 shrink-0">
    <div className={cn(
      'relative h-14 w-14 rounded-full border-2 flex items-center justify-center transition-colors duration-300',
      isActive
        ? cn('bg-accent', colorBorder)
        : 'border-border bg-secondary',
    )}>
      <Icon className={cn('h-6 w-6 transition-colors duration-300', isActive ? colorText : 'text-muted-foreground')} />
      {isActive && count > 0 && (
        <span className={cn(
          'absolute -top-1.5 -end-1.5 h-5 w-5 rounded-full text-xs font-bold flex items-center justify-center bg-card border-2',
          colorBorder, colorText,
        )}>
          {count}
        </span>
      )}
    </div>
    <div className="text-center">
      <p className={cn('text-xs font-semibold transition-colors duration-300',
        isActive ? colorText : 'text-foreground'
      )}>
        {label}
      </p>
      {subtext && (
        <p className="text-xs tabular-nums mt-0.5 text-muted-foreground">
          {subtext}
        </p>
      )}
    </div>
  </div>
);

// ── Flow connector ─────────────────────────────────────────────────────────────

const FlowLine = ({ active }: { active: boolean }) => (
  <div className="flex min-w-[20px] flex-1 items-center justify-center px-1 pb-[3.25rem]">
    <div className={cn('h-0.5 w-full rounded-full', active ? 'bg-primary' : 'bg-border')} />
  </div>
);

// ── KPI card ───────────────────────────────────────────────────────────────────

interface KpiProps {
  label: string;
  value: string;
  sub?: string;
  icon: React.ReactNode;
  accent: string;
  glow?: boolean;
}

const KpiCard = ({ label, value, sub, icon, accent, glow }: KpiProps) => (
  <div className={cn(
    'rounded-2xl border bg-card p-4 flex flex-col gap-2 relative overflow-hidden shadow-sm',
    glow ? 'border-primary/40' : 'border-border',
  )}>
    <div className="flex items-center justify-between gap-2">
      <span className="text-xs font-semibold text-muted-foreground">{label}</span>
      <span className={cn('h-8 w-8 rounded-lg flex items-center justify-center bg-accent', accent.replace('bg-', 'text-'))}>
        {icon}
      </span>
    </div>
    <p className="font-display text-2xl font-bold tabular-nums text-foreground leading-none">{value}</p>
    {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
  </div>
);

// ── Yield bar ─────────────────────────────────────────────────────────────────

const YieldRow = ({ label, kgIn, yieldPct, colorClass }: { label: string; kgIn: number; yieldPct: number; colorClass: string }) => (
  <div className="space-y-1">
    <div className="flex items-center justify-between text-xs">
      <span className="font-medium text-foreground">{label}</span>
      <div className="flex items-center gap-3">
        <span className="text-muted-foreground tabular-nums">{fmtKg(kgIn)}</span>
        <span className={cn('font-semibold tabular-nums', colorClass)}>{kgIn > 0 && yieldPct > 0 ? fmtPct(yieldPct) : "Non mesuré"}</span>
      </div>
    </div>
    <div className="h-2 rounded-full bg-secondary overflow-hidden">
      <div
        className={cn('h-full rounded-full transition-all duration-700', colorClass.replace('text-', 'bg-'))}
        style={{ width: kgIn > 0 && yieldPct > 0 ? `${Math.min(yieldPct, 100)}%` : "0%" }}
      />
    </div>
  </div>
);

// ── Main component ─────────────────────────────────────────────────────────────

export const FactoryCommandCenter = () => {
  const [clock, setClock] = useState(() => new Date());
  const [isFs, setIsFs] = useState(false);
  const { companyName, footprint, printFooter } = useBranding();
  const online = useOnline();
  const realtime = useSyncExternalStore(subscribeRealtimeStatus, getRealtimeStatus);
  const link = describeRealtime(realtime, online);

  const { data: lf, refetch, isFetching, isLoading: liveLoading, error: liveError, dataUpdatedAt } = useLiveFactory();
  const { data: alertData } = useAlertIntelligence('today');

  // Live clock — 1s tick
  useEffect(() => {
    const t = setInterval(() => setClock(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  // SSE real-time — refetch on any db change
  useEffect(() => {
    const sse = getSseConnection();
    return sse.subscribe((msg) => {
      if (msg.eventName === 'db_change') void refetch();
    });
  }, [refetch]);

  // Fullscreen API
  const toggleFs = useCallback(() => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => null);
      setIsFs(true);
    } else {
      document.exitFullscreen?.().catch(() => null);
      setIsFs(false);
    }
  }, []);

  useEffect(() => {
    const handler = () => setIsFs(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', handler);
    return () => document.removeEventListener('fullscreenchange', handler);
  }, []);

  const active    = lf?.active;
  const today     = lf?.today;
  const alerts    = lf?.alerts;
  const rec       = lf?.receptions;

  const critiques  = alertData?.bySeverity?.CRITIQUE ?? alerts?.critique ?? 0;
  const urgences   = alertData?.bySeverity?.URGENCE ?? 0;
  const warnings   = alertData?.bySeverity?.AVERTISSEMENT ?? alerts?.avertissement ?? 0;
  const totalAlerts = alertData?.byStatus?.ACTIVE ?? alerts?.total ?? 0;

  const stages: NodeProps[] = [
    {
      label: 'Réception',
      Icon: Truck,
      count: rec?.today ?? 0,
      subtext: fmtKg(rec?.kgToday),
      isActive: (rec?.today ?? 0) > 0,
      colorText: 'text-info',
      colorBorder: 'border-info',
      colorGlow: '',
    },
    {
      label: 'Fumigation',
      Icon: Wind,
      count: active?.fumigation ?? 0,
      subtext: fmtKg(today?.fumKgIn),
      isActive: (active?.fumigation ?? 0) > 0,
      colorText: 'text-primary',
      colorBorder: 'border-primary',
      colorGlow: '',
    },
    {
      label: 'Nettoyage',
      Icon: Droplets,
      count: active?.nettoyage ?? 0,
      subtext: fmtKg(today?.netKgIn),
      isActive: (active?.nettoyage ?? 0) > 0,
      colorText: 'text-info',
      colorBorder: 'border-info',
      colorGlow: '',
    },
    {
      label: 'Hydratation',
      Icon: Droplets,
      count: active?.hydratation ?? 0,
      subtext: fmtKg(today?.hydKgIn),
      isActive: (active?.hydratation ?? 0) > 0,
      colorText: 'text-primary',
      colorBorder: 'border-primary',
      colorGlow: '',
    },
    {
      label: 'Triage',
      Icon: Layers,
      count: active?.triage ?? 0,
      subtext: fmtKg(today?.triKgIn),
      isActive: (active?.triage ?? 0) > 0,
      colorText: 'text-warning',
      colorBorder: 'border-warning',
      colorGlow: '',
    },
    {
      label: 'Conditionnement',
      Icon: Package,
      count: active?.packaging ?? 0,
      subtext: today?.pkgUnits ? `${fmtN(today.pkgUnits)} u.` : undefined,
      isActive: (active?.packaging ?? 0) > 0,
      colorText: 'text-primary',
      colorBorder: 'border-primary',
      colorGlow: '',
    },
    {
      label: 'Expédition',
      Icon: Truck,
      count: 0,
      subtext: undefined,
      isActive: false,
      colorText: 'text-success',
      colorBorder: 'border-success',
      colorGlow: '',
    },
  ];

  const lastUpdateStr = dataUpdatedAt
    ? new Date(dataUpdatedAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : null;

  const packagingDetail = active?.packagingDetail ?? [];

  if (!lf) {
    return <DataState source={{ isLoading: liveLoading, error: liveError, refetch }} data={lf} isEmpty={false} what="l'état de l'usine">{null}</DataState>;
  }

  return (
    <>
      <div className={cn(
        'flex flex-col gap-5',
        isFs && 'fixed inset-0 z-[9999] overflow-auto bg-background p-6',
      )}>
        {/* ── Top bar ──────────────────────────────────────────────────────── */}
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border bg-card px-5 py-4 shadow-sm">
          <div className="flex items-center gap-3.5">
            <div className="h-10 w-10 rounded-xl bg-accent border border-primary/20 flex items-center justify-center">
              <Activity className="h-5 w-5 text-primary" />
            </div>
            <div>
              <p className="text-xs font-semibold text-primary">{footprint || companyName}</p>
              <h2 className="font-display text-xl font-bold text-foreground leading-tight">Centre de Commande Usine</h2>
            </div>
          </div>

          <div className="flex items-center gap-3 sm:gap-4">
            <div className={cn(
              'flex items-center gap-2 rounded-full border px-3 py-1.5',
              link?.tone === 'good' ? 'border-primary/30 bg-accent text-accent-foreground' : 'border-warning/40 bg-sand text-sand-foreground',
            )}>
              <span className={cn(
                'h-2 w-2 rounded-full',
                link?.tone === 'good' ? 'bg-primary' : link?.tone === 'bad' ? 'bg-destructive' : 'bg-warning',
              )} />
              <span className="text-xs font-semibold">{link?.label ?? 'Flux non démarré'}</span>
            </div>

            {/* Clock */}
            <div className="text-end hidden sm:block">
              <p className="text-lg font-mono font-bold text-foreground tabular-nums">
                {clock.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
              </p>
              <p className="text-xs text-muted-foreground capitalize">
                {clock.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' })}
              </p>
            </div>

            {/* Actions */}
            <div className="flex items-center gap-1.5">
              <Button
                size="icon"
                variant="outline"
                className="h-10 w-10 rounded-full"
                onClick={() => void refetch()}
                disabled={isFetching}
                title="Actualiser"
                aria-label="Actualiser"
              >
                <RefreshCw className={cn('h-4 w-4', isFetching && 'animate-spin')} />
              </Button>
              <Button
                size="icon"
                variant="outline"
                className="h-10 w-10 rounded-full"
                onClick={toggleFs}
                title={isFs ? 'Quitter le plein écran' : 'Plein écran'}
                aria-label={isFs ? 'Quitter le plein écran' : 'Plein écran'}
              >
                {isFs ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
              </Button>
            </div>
          </div>
        </div>

        {/* ── Alert banner ─────────────────────────────────────────────────── */}
        {(critiques + urgences) > 0 && (
          <div className="flex items-center gap-3 rounded-2xl border border-destructive/30 bg-destructive/10 px-5 py-3">
            <AlertTriangle className="h-4 w-4 text-destructive shrink-0" />
            <span className="text-sm font-semibold text-destructive">
              {urgences > 0 ? `${urgences} URGENCE${urgences > 1 ? 'S' : ''} · ` : ''}
              {critiques > 0 ? `${critiques} alerte${critiques > 1 ? 's' : ''} critique${critiques > 1 ? 's' : ''}` : ''}
            </span>
            {warnings > 0 && (
              <span className="text-xs text-sand-foreground ms-1">· {warnings} avertissement{warnings > 1 ? 's' : ''}</span>
            )}
          </div>
        )}
        {(critiques + urgences) === 0 && warnings > 0 && (
          <div className="flex items-center gap-3 rounded-2xl border border-warning/40 bg-sand px-5 py-2.5">
            <AlertTriangle className="h-4 w-4 text-sand-foreground shrink-0" />
            <span className="text-xs font-medium text-sand-foreground">{warnings} avertissement{warnings > 1 ? 's' : ''} actif{warnings > 1 ? 's' : ''}</span>
          </div>
        )}

        <div className="space-y-5">

          {/* ── Process flow ───────────────────────────────────────────────── */}
          <div className="bg-card rounded-2xl border p-5 shadow-sm">
            <div className="flex items-center gap-2 mb-5">
              <span className="text-sm font-semibold text-foreground">Flux de production</span>
              {lf && (
                <span className="text-xs text-muted-foreground">
                  · {active?.total ?? 0} processus actif{(active?.total ?? 0) !== 1 ? 's' : ''}
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3 xl:flex xl:items-start xl:gap-0">
              {stages.map((stage, i) => (
                <div key={stage.label} className="flex min-w-0 items-start justify-center last:col-span-2 sm:last:col-span-3 xl:flex-1 xl:justify-start xl:last:col-span-1">
                  <ProcessNode {...stage} />
                  {i < stages.length - 1 && (
                    <FlowLine active={stage.isActive && stages[i + 1].isActive} />
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* ── KPI strip ──────────────────────────────────────────────────── */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <KpiCard
              label="Volumes déclarés aujourd'hui"
              value={fmtKg(today?.totalKgProcessed)}
              sub={today?.avgYield ? `Rapport indicatif : ${fmtPct(today.avgYield)}` : undefined}
              icon={<BarChart3 className="h-4 w-4" />}
              accent="bg-primary"
              glow={(today?.totalKgProcessed ?? 0) > 0}
            />
            <KpiCard
              label="Processus actifs"
              value={fmtN(active?.total)}
              sub={active?.packagingDetail?.length ? `${active.packagingDetail.length} ligne(s) conditionnement` : 'Aucune ligne active'}
              icon={<Activity className="h-4 w-4" />}
              accent="bg-info"
              glow={(active?.total ?? 0) > 0}
            />
            <KpiCard
              label="Réceptions aujourd'hui"
              value={fmtN(rec?.today)}
              sub={rec?.accepted != null ? `${rec.accepted} accepté${rec.accepted !== 1 ? 'es' : 'e'} · ${fmtKg(rec.kgToday)}` : undefined}
              icon={<Truck className="h-4 w-4" />}
              accent="bg-primary"
              glow={(rec?.today ?? 0) > 0}
            />
            <KpiCard
              label="Alertes actives"
              value={fmtN(totalAlerts)}
              sub={critiques + urgences > 0
                ? `${critiques + urgences} critique${critiques + urgences > 1 ? 's' : ''}`
                : warnings > 0
                  ? `${warnings} avertissement${warnings > 1 ? 's' : ''}`
                  : 'Aucune alerte critique'}
              icon={<AlertTriangle className="h-4 w-4" />}
              accent={critiques + urgences > 0 ? 'bg-destructive' : warnings > 0 ? 'bg-warning' : 'bg-muted-foreground'}
              glow={totalAlerts > 0}
            />
          </div>

          {/* ── Bottom panels ──────────────────────────────────────────────── */}
          <div className="grid lg:grid-cols-2 gap-4">

            {/* Active packaging lines */}
            <div className="bg-card rounded-2xl border p-4 space-y-3 shadow-sm">
              <div className="flex items-center gap-2">
                <Package className="h-4 w-4 text-primary" />
                <span className="text-sm font-semibold text-foreground">
                  Lignes conditionnement
                </span>
                {packagingDetail.length > 0 && (
                  <span className="ms-auto text-xs px-2.5 py-0.5 rounded-full bg-accent text-accent-foreground font-semibold border border-primary/20">
                    {packagingDetail.length} active{packagingDetail.length > 1 ? 's' : ''}
                  </span>
                )}
              </div>

              {packagingDetail.length === 0 ? (
                <p className="text-sm text-muted-foreground py-6 text-center">Aucune ligne active en ce moment</p>
              ) : (
                <div className="space-y-2.5">
                  {packagingDetail.map((p) => {
                    const pct = p.target_units > 0 ? (p.produced_units / p.target_units) * 100 : 0;
                    return (
                      <div key={p.id} className="space-y-1.5 p-3 rounded-xl bg-secondary border">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <span className="h-2 w-2 rounded-full bg-primary" />
                            <span className="text-xs font-mono font-semibold text-foreground">{p.order_number}</span>
                            {p.line && <span className="text-xs text-muted-foreground">· {p.line}</span>}
                          </div>
                          <div className="flex items-center gap-2 text-xs text-muted-foreground">
                            <span className="tabular-nums">{fmtN(p.produced_units)}/{fmtN(p.target_units)} u.</span>
                            {p.started_at && <span>{elapsed(p.started_at)}</span>}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <Progress value={pct} className="h-2 flex-1" />
                          <span className="text-xs font-bold text-primary tabular-nums w-9 text-end">
                            {pct.toFixed(0)}%
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Today's yield by stage */}
            <div className="bg-card rounded-2xl border p-4 space-y-3 shadow-sm">
              <div className="flex items-center gap-2">
                <Zap className="h-4 w-4 text-primary" />
                <span className="text-sm font-semibold text-foreground">
                  Rapports indicatifs des volumes déclarés
                </span>
                {today?.avgYield > 0 ? (
                  <span className="ms-auto text-xs font-semibold text-primary tabular-nums">
                    Moy. indicative {fmtPct(today.avgYield)}
                  </span>
                ) : <span className="ms-auto text-xs text-muted-foreground">Moyenne non mesurée</span>}
              </div>

              {!today ? (
                <p className="text-sm text-muted-foreground py-6 text-center">En attente de données…</p>
              ) : (
                <div className="space-y-3 pt-1">
                  <YieldRow label="Fumigation"   kgIn={today.fumKgIn} yieldPct={today.fumYield} colorClass="text-primary" />
                  <YieldRow label="Nettoyage"    kgIn={today.netKgIn} yieldPct={today.netYield} colorClass="text-info" />
                  <YieldRow label="Hydratation"  kgIn={today.hydKgIn} yieldPct={today.hydYield} colorClass="text-primary" />
                  <YieldRow label="Triage"       kgIn={today.triKgIn} yieldPct={today.triYield} colorClass="text-warning" />

                  {today.totalKgProcessed > 0 && (
                    <div className="pt-2 border-t flex items-center justify-between">
                      <span className="text-xs text-muted-foreground">Total traité aujourd'hui</span>
                      <span className="text-sm font-bold text-foreground tabular-nums">{fmtKg(today.totalKgProcessed)}</span>
                    </div>
                  )}
                </div>
              )}

              {/* Alert type breakdown */}
              {alertData?.topTypes && alertData.topTypes.length > 0 && (
                <div className="pt-3 border-t space-y-1.5">
                  <p className="text-xs font-semibold text-foreground">Notifications par type</p>
                  {alertData.topTypes.slice(0, 3).map((t) => (
                    <div key={t.code} className="flex items-center justify-between text-xs">
                      <span className="text-muted-foreground">{ALERT_TYPE_LABELS[t.code] ?? t.code.replace(/_/g, ' ').toLowerCase()}</span>
                      <span className="text-warning font-bold tabular-nums">{t.count}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* ── Footer ─────────────────────────────────────────────────────── */}
          <div className="flex items-center justify-between text-xs text-muted-foreground pt-1">
            <span>{printFooter}</span>
            {lastUpdateStr && <span>Dernière actualisation : {lastUpdateStr}</span>}
          </div>
        </div>
      </div>
    </>
  );
};
