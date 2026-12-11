import { DataState } from '@/components/shared/DataState';
import { RealtimeIndicator } from '@/components/layout/RealtimeIndicator';
import { useState, useEffect } from 'react';
import { useAuthContext } from '@/contexts/AuthContext';
import { canRead } from '@/lib/apiAccess';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import type { Locale } from 'date-fns';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Bell, AlertTriangle, Clock, CheckCircle, XCircle,
  Package, Factory, Shield, Truck, Thermometer,
  Search, RefreshCw, Eye, CalendarDays, BellOff,
} from 'lucide-react';
import {
  useNotifications, useNotificationSummary,
  useNotificationRealtimeState,
  useAuditLogs,
  useMarkAllRead,
  useMarkNotificationRead,
} from '@/hooks/useNotifications';
import type { SystemNotification, AuditLog } from '@/hooks/useNotifications';
import { useAcknowledgeReceptionAlert, useReceptionAlerts, useResolveReceptionAlert } from '@/hooks/useReceptionsV2';
import { ReceptionAlert } from '@/types/reception';
import { formatDistanceToNow, format, isAfter, isBefore, startOfDay, endOfDay } from 'date-fns';
import { fr, enUS, ar } from 'date-fns/locale';
import { cn } from '@/lib/utils';
import { SummaryStrip } from '@/components/shared/SummaryStrip';

 // Alert type icons
 const alertTypeIcons: Record<string, React.ComponentType<{ className?: string }>> = {
   RECEPTION: Package,
   PRODUCTION: Factory,
   QUALITY: Shield,
   STOCK: Truck,
   SYSTEM: Bell,
   TEMPERATURE: Thermometer
 };

const MUTED_ALERTS_STORAGE_KEY = 'datte_erp_muted_alert_ids';

const loadMutedIds = (): Set<string> => {
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage.getItem(MUTED_ALERTS_STORAGE_KEY) : null;
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((x): x is string => typeof x === 'string')) : new Set();
  } catch {
    return new Set();
  }
};

export const FactoryAlertsCenter = () => {
   const { t, i18n } = useTranslation();
   const [activeTab, setActiveTab] = useState('live');
   const [searchTerm, setSearchTerm] = useState('');
   const [categoryFilter, setCategoryFilter] = useState<string | null>(null);
   const [dateFrom, setDateFrom] = useState<string>('');
   const [dateTo, setDateTo] = useState<string>('');
   const [mutedIds, setMutedIds] = useState<Set<string>>(() => loadMutedIds());

   useEffect(() => {
     try {
       window.localStorage.setItem(MUTED_ALERTS_STORAGE_KEY, JSON.stringify([...mutedIds]));
     } catch {
       // Ignore storage quota errors
     }
   }, [mutedIds]);

   const getLocale = () => {
     switch (i18n.language) {
       case 'ar': return ar;
       case 'en': return enUS;
       default: return fr;
     }
   };

   // Severity config
   const severityConfig = {
     error: { label: t('alerts.severityLabels.error'), color: 'bg-red-600 text-white', icon: XCircle },
     warning: { label: t('alerts.severityLabels.warning'), color: 'bg-orange-500 text-white', icon: AlertTriangle },
     info: { label: t('alerts.severityLabels.info'), color: 'bg-blue-500 text-white', icon: Bell },
     success: { label: t('alerts.severityLabels.success'), color: 'bg-green-500 text-white', icon: CheckCircle }
   };

   // Category labels from i18n
   const categoryLabels: Record<string, string> = {
     RECEPTION: t('alerts.categories.RECEPTION'),
     PRODUCTION: t('alerts.categories.PRODUCTION'),
     QUALITY: t('alerts.categories.QUALITY'),
     STOCK: t('alerts.categories.STOCK'),
     SYSTEM: t('alerts.categories.SYSTEM'),
     PURCHASING: t('alerts.categories.PURCHASING'),
   };

   const allCategoryLabels: Record<string, string> = {
     ...categoryLabels,
     TRACEABILITY: t('nav.traceability', { defaultValue: 'Traçabilité' }),
     TEMPERATURE: t('alerts.categories.TEMPERATURE', { defaultValue: 'Température' }),
     FUMIGATION: 'Fumigation',
     MAINTENANCE: t('nav.maintenance', { defaultValue: 'Maintenance' }),
     LOGISTICS: t('nav.logistics', { defaultValue: 'Logistique' }),
     EXPORT: t('nav.export', { defaultValue: 'Export' }),
   };

   // Action labels from i18n
   const actionLabels: Record<string, string> = {
     CREATE: t('alerts.actions.CREATE'),
     UPDATE: t('alerts.actions.UPDATE'),
     DELETE: t('alerts.actions.DELETE'),
     STATUS_CHANGE: t('alerts.actions.STATUS_CHANGE'),
     QC_DECISION: t('alerts.actions.QC_DECISION'),
     APPROVE: t('alerts.actions.APPROVE'),
     REJECT: t('alerts.actions.REJECT')
   };

   // Data hooks
   const notificationSource = useNotifications();
   const summary = useNotificationSummary();
   const { data: notifications = [], isLoading: notifLoading, refetch: refetchNotifications } = notificationSource;
   const { recentNotifications, lastRealtimeAt } = useNotificationRealtimeState();
   const { roles, profile, user } = useAuthContext();
   const actorName = profile?.full_name?.trim() || user?.email?.trim() || t('production.operator');
   const canAudit = canRead(roles, 'auditLogs');
   const canReadReceptionAlerts = canRead(roles, 'receptionAlerts');
   const auditSource = useAuditLogs(undefined, undefined, canAudit);
   const { data: auditLogs = [], isLoading: auditLoading, refetch: refetchAudit } = auditSource;
   const receptionSource = useReceptionAlerts({ enabled: canReadReceptionAlerts });
   const { data: receptionAlerts = [] } = receptionSource;

   // Cache invalidation is handled globally by useBackendRealtimeSync (SSE → RTK Query tags)

   // Stats
   const unreadCount = summary.error ? null : summary.data?.unread ?? null;
   const criticalCount = summary.error ? null : summary.data?.critical ?? null;
   const warningCount = summary.error ? null : summary.data?.warning ?? null;
   const activeReceptionAlerts = !receptionSource.data || receptionSource.error ? null : receptionAlerts.filter(a => a.status === 'ACTIVE').length;

   // Shared date-range check
   const inDateRange = (iso: string) => {
     const d = new Date(iso);
     if (dateFrom && isBefore(d, startOfDay(new Date(dateFrom)))) return false;
     if (dateTo && isAfter(d, endOfDay(new Date(dateTo)))) return false;
     return true;
   };

   // Filter notifications
   const filteredNotifications = notifications.filter(n => {
     if (mutedIds.has(n.id)) return false;
     if (searchTerm && !n.title.toLowerCase().includes(searchTerm.toLowerCase()) &&
         !n.message.toLowerCase().includes(searchTerm.toLowerCase())) return false;
     if (categoryFilter && n.category?.toUpperCase() !== categoryFilter) return false;
     if (!inDateRange(n.created_at)) return false;
     return true;
   });

   // Filter audit logs
   const filteredAuditLogs = auditLogs.filter(log => {
     if (searchTerm && !log.action_label?.toLowerCase().includes(searchTerm.toLowerCase()) &&
         !log.entity_type.toLowerCase().includes(searchTerm.toLowerCase())) return false;
     if (categoryFilter && log.entity_type !== categoryFilter) return false;
     if (!inDateRange(log.performed_at)) return false;
     return true;
   });

   const handleRefresh = () => {
     refetchNotifications();
     if (canAudit) void refetchAudit();
     void summary.refetch();
   };

   return (
     <div className="space-y-4">
       <SummaryStrip items={[
         { label: t('alerts.critical'), value: criticalCount ?? '—', tone: criticalCount > 0 ? 'bad' : 'default' },
         { label: t('alerts.warnings'), value: warningCount ?? '—', tone: warningCount > 0 ? 'watch' : 'default' },
         { label: t('alerts.unread'), value: unreadCount ?? '—' },
         { label: t('alerts.receptionAlerts'), value: activeReceptionAlerts ?? '—' },
       ]} />

       <DataState source={summary} data={summary.data} what="les compteurs de notifications" isEmpty={false}><span className="sr-only">Compteurs disponibles</span></DataState>
       {/* Main Content */}
       <Card>
         <CardHeader className="pb-2">
           <div className="flex items-center justify-between flex-wrap gap-2">
             <CardTitle className="flex items-center gap-2">
               <Bell className="h-5 w-5" />
               {t('alerts.factoryAlerts')}
               <RealtimeIndicator />
               {lastRealtimeAt && (
                 <span className="text-xs font-normal text-muted-foreground">
                   {formatDistanceToNow(new Date(lastRealtimeAt), { addSuffix: true, locale: getLocale() })}
                 </span>
               )}
             </CardTitle>
             <div className="flex items-center gap-2">
               {mutedIds.size > 0 && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="min-h-11 px-3"
                    onClick={() => setMutedIds(new Set())}
                  >
                    <Bell className="h-4 w-4 me-1.5" />
                    Réafficher masquées ({mutedIds.size})
                  </Button>
                )}
                <Button variant="outline" size="sm" className="min-h-11 px-3" onClick={handleRefresh}>
                 <RefreshCw className="h-4 w-4 me-1" />
                 {t('common.refresh')}
               </Button>
             </div>
           </div>

           {recentNotifications.length > 0 && (
             <div className="mt-4 rounded-xl border bg-muted/20 p-3">
               <div className="mb-2 flex items-center justify-between gap-2">
                 <span className="text-xs font-semibold text-muted-foreground">
                   {t('alerts.realtime')}
                 </span>
                 <Badge variant="outline" className="rounded-full">
                   {recentNotifications.length} {t('common.new')}
                 </Badge>
               </div>
               <div className="grid gap-2 md:grid-cols-2">
                 {recentNotifications.slice(0, 4).map((notification) => (
                   <div key={notification.id} className="rounded-lg border bg-background px-3 py-2">
                     <div className="flex items-center justify-between gap-2">
                       <span className="truncate text-sm font-medium">{notification.title}</span>
                       <Badge variant="outline" className="shrink-0 text-xs">
                         {formatDistanceToNow(new Date(notification.created_at), { addSuffix: true, locale: getLocale() })}
                       </Badge>
                     </div>
                     <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{notification.message}</p>
                   </div>
                 ))}
               </div>
             </div>
           )}

           {/* Filters */}
           <div className="flex items-center gap-2 mt-4 flex-wrap">
             <div className="relative flex-1 min-w-[200px]">
               <Search className="absolute start-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
               <Input
                 placeholder={t('common.search')}
                 value={searchTerm}
                 onChange={(e) => setSearchTerm(e.target.value)}
                 className="ps-9"
               />
             </div>
             <div className="flex items-center gap-1">
               <CalendarDays className="h-4 w-4 text-muted-foreground" />
               <Input
                 type="date"
                 value={dateFrom}
                 onChange={(e) => setDateFrom(e.target.value)}
                 className="w-36 text-sm"
               />
               <span className="text-muted-foreground text-xs">→</span>
               <Input
                 type="date"
                 value={dateTo}
                 onChange={(e) => setDateTo(e.target.value)}
                 className="w-36 text-sm"
               />
               {(dateFrom || dateTo) && (
                 <Button variant="ghost" size="sm" onClick={() => { setDateFrom(''); setDateTo(''); }}>
                   ✕
                 </Button>
               )}
             </div>
             <div className="flex gap-1 flex-wrap">
               <Button
                 variant={categoryFilter === null ? "default" : "outline"}
                 size="sm"
                 onClick={() => setCategoryFilter(null)}
               >
                 {t('common.all')}
               </Button>
               {Object.entries(categoryLabels).map(([key, label]) => (
                 <Button
                   key={key}
                   variant={categoryFilter === key ? "default" : "outline"}
                   size="sm"
                   onClick={() => setCategoryFilter(key)}
                 >
                   {label}
                 </Button>
               ))}
             </div>
           </div>
         </CardHeader>

         <CardContent>
           <Tabs value={activeTab} onValueChange={setActiveTab}>
             <TabsList className="flex w-full flex-wrap justify-start gap-1">
               <TabsTrigger value="live" className="flex items-center gap-1">
                 <Bell className="h-4 w-4" />
                 {t('alerts.liveAlerts')}
                 {unreadCount > 0 && (
                   <Badge variant="destructive" className="ms-1 h-5 px-1">
                     {unreadCount}
                   </Badge>
                 )}
               </TabsTrigger>
               {canAudit && <TabsTrigger value="audit" className="flex items-center gap-1">
                 <Clock className="h-4 w-4" />
                 {t('alerts.auditLog')}
               </TabsTrigger>}
               {canReadReceptionAlerts && <TabsTrigger value="reception" className="flex items-center gap-1">
                 <Package className="h-4 w-4" />
                 {t('alerts.receptionAlerts')}
                 {activeReceptionAlerts > 0 && (
                   <Badge variant="destructive" className="ms-1 h-5 px-1">
                     {activeReceptionAlerts}
                   </Badge>
                 )}
               </TabsTrigger>}
             </TabsList>

             <TabsContent value="live" className="mt-4">
               <DataState source={notificationSource} data={notificationSource.data} what="les notifications" isEmpty={false}>
               <p className="mb-2 text-xs text-muted-foreground">{notifications.length} notifications récentes affichées{summary.data ? ` sur ${summary.data.total}` : ""}.</p>
               <LiveAlertsPanel
                 notifications={filteredNotifications}
                 isLoading={notifLoading}
                 severityConfig={severityConfig}
                 categoryLabels={allCategoryLabels}
                 getLocale={getLocale}
                 mutedIds={mutedIds}
                 onMute={(id) => setMutedIds(prev => new Set([...prev, id]))}
               />
               </DataState>
             </TabsContent>

             <TabsContent value="audit" className="mt-4">
               <DataState source={auditSource} data={auditSource.data} what="le journal d’audit" isEmpty={false}><AuditLogPanelInline
                 logs={filteredAuditLogs}
                 isLoading={auditLoading}
                 actionLabels={actionLabels}
                 getLocale={getLocale}
               /></DataState>
             </TabsContent>

             <TabsContent value="reception" className="mt-4">
               <DataState source={receptionSource} data={receptionSource.data} what="les alertes de réception" isEmpty={false}><ReceptionAlertsPanel actorName={actorName}
                 alerts={receptionAlerts.filter(a =>
                   !searchTerm ||
                   a.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
                   a.message.toLowerCase().includes(searchTerm.toLowerCase())
                 )}
                 getLocale={getLocale}
               /></DataState>
             </TabsContent>
           </Tabs>
         </CardContent>
       </Card>
     </div>
   );
 };

// Live Alerts Panel Component
 const LiveAlertsPanel = ({
   notifications,
   isLoading,
   severityConfig,
   categoryLabels,
   getLocale,
   mutedIds,
   onMute,
 }: {
   notifications: SystemNotification[];
   isLoading: boolean;
   severityConfig: Record<string, { label: string; color: string; icon: React.ComponentType<{ className?: string }> }>;
   categoryLabels: Record<string, string>;
   getLocale: () => Locale;
   mutedIds: Set<string>;
   onMute: (id: string) => void;
 }) => {
 const { t } = useTranslation();
  const { mutate: markRead } = useMarkNotificationRead();
  const { mutate: markAllRead } = useMarkAllRead();
  const { recentNotifications } = useNotificationRealtimeState();
  const recentLiveIds = new Set(recentNotifications.map((notification) => notification.id));

   if (isLoading) {
     return <div className="text-center py-8 text-muted-foreground">{t('common.loading')}</div>;
   }

   if (notifications.length === 0) {
     return (
       <div className="text-center py-12">
         <CheckCircle className="h-16 w-16 mx-auto text-green-500 mb-4" />
         <h3 className="text-lg font-semibold">{t('alerts.noAlerts')}</h3>
         <p className="text-muted-foreground">Aucune notification dans les résultats affichés.</p>
       </div>
     );
   }

   const unreadCount = notifications.filter(n => !n.is_read).length;

   return (
     <div className="space-y-2">
       {unreadCount > 0 && (
         <div className="flex justify-end mb-2">
           <Button variant="ghost" size="sm" onClick={() => markAllRead()}>
             <CheckCircle className="h-4 w-4 me-1" />
             {t('alerts.markAllRead')}
           </Button>
         </div>
       )}

       <ScrollArea className="h-[500px] pe-4">
         <div className="space-y-2">
           {notifications.map((notification) => {
             const config = severityConfig[notification.severity] || severityConfig.info;
             const upperCategory = notification.category?.toUpperCase?.() ?? '';
             const Icon = alertTypeIcons[upperCategory] || Bell;

             return (
               <Card
                 key={notification.id}
                 className={cn(
                   "transition-all cursor-pointer hover:shadow-md",
                   !notification.is_read && "border-s-4",
                   recentLiveIds.has(notification.id) && "ring-1 ring-primary/30",
                   !notification.is_read && notification.severity === 'error' && "border-s-red-600 bg-red-50",
                   !notification.is_read && notification.severity === 'warning' && "border-s-orange-500 bg-orange-50",
                   !notification.is_read && notification.severity === 'info' && "border-s-blue-500 bg-blue-50",
                   !notification.is_read && notification.severity === 'success' && "border-s-green-500 bg-green-50"
                 )}
                 onClick={() => !notification.is_read && markRead(notification.id)}
               >
                 <CardContent className="p-4">
                   <div className="flex items-start gap-3">
                     <div className={cn("p-2 rounded-full", config.color)}>
                       <Icon className="h-4 w-4" />
                     </div>
                     <div className="flex-1 min-w-0">
                       <div className="flex items-center gap-2 flex-wrap">
                         <span className="font-semibold">{notification.title}</span>
                         <Badge variant="outline" className="text-xs">
                           {categoryLabels[upperCategory] || categoryLabels[notification.category] || notification.category}
                         </Badge>
                         <Badge className={config.color}>
                           {config.label}
                         </Badge>
                         {recentLiveIds.has(notification.id) && (
                           <Badge className="text-xs bg-emerald-600 text-white">{t('common.new')}</Badge>
                         )}
                         {!notification.is_read && (
                           <Badge variant="default" className="text-xs">{t('notifications.new')}</Badge>
                         )}
                       </div>
                       <p className="text-sm text-muted-foreground mt-1">{notification.message}</p>
                       <div className="flex items-center justify-between mt-2 text-xs text-muted-foreground">
                         <span>{formatDistanceToNow(new Date(notification.created_at), { addSuffix: true, locale: getLocale() })}</span>
                         <div className="flex items-center gap-2">
                           <span>{format(new Date(notification.created_at), 'dd/MM/yyyy HH:mm', { locale: getLocale() })}</span>
                           <Button
                             variant="ghost"
                             size="icon"
                             className="h-11 w-11 opacity-60 hover:opacity-100"
                             onClick={(e) => { e.stopPropagation(); onMute(notification.id); }}
                             title={t('alerts.mute', { defaultValue: 'Masquer' })}
                             aria-label={t('alerts.mute', { defaultValue: 'Masquer' })}
                           >
                             <BellOff className="h-4 w-4" />
                           </Button>
                         </div>
                       </div>
                     </div>
                   </div>
                 </CardContent>
               </Card>
             );
           })}
         </div>
       </ScrollArea>
     </div>
   );
 };

 // Audit Log Panel Component (inline)
 const AuditLogPanelInline = ({
   logs,
   isLoading,
   actionLabels,
   getLocale
 }: {
   logs: AuditLog[];
   isLoading: boolean;
   actionLabels: Record<string, string>;
   getLocale: () => Locale;
 }) => {
   const { t } = useTranslation();
   const [selectedLog, setSelectedLog] = useState<AuditLog | null>(null);

   if (isLoading) {
     return <div className="text-center py-8 text-muted-foreground">{t('common.loading')}</div>;
   }

   if (logs.length === 0) {
     return (
       <div className="text-center py-12">
         <Clock className="h-16 w-16 mx-auto text-muted-foreground mb-4 opacity-50" />
         <h3 className="text-lg font-semibold">{t('alerts.noEvents')}</h3>
         <p className="text-muted-foreground">{t('alerts.auditEmpty')}</p>
       </div>
     );
   }

   return (
     <>
       <ScrollArea className="h-[500px] pe-4">
         <div className="space-y-2">
           {logs.map((log) => {
             const Icon = alertTypeIcons[log.entity_type] || Clock;

             return (
               <Card key={log.id} className="hover:shadow-sm transition-shadow">
                 <CardContent className="p-4">
                   <div className="flex items-start gap-3">
                     <div className="p-2 rounded-full bg-muted">
                       <Icon className="h-4 w-4 text-muted-foreground" />
                     </div>
                     <div className="flex-1 min-w-0">
                       <div className="flex items-center gap-2 flex-wrap">
                         <span className="font-semibold">{log.action_label || actionLabels[log.action] || log.action}</span>
                         <Badge variant="outline" className="text-xs">
                           {log.entity_type}
                         </Badge>
                       </div>
                       {log.changed_fields && log.changed_fields.length > 0 && (
                         <p className="text-sm text-muted-foreground mt-1">
                           {t('alerts.changedFields')}: {log.changed_fields.join(', ')}
                         </p>
                       )}
                       <div className="flex items-center justify-between mt-2 text-xs text-muted-foreground">
                         <span>{t('common.by')}: {log.performed_by}</span>
                         <span>{format(new Date(log.performed_at), 'dd/MM/yyyy HH:mm:ss', { locale: getLocale() })}</span>
                       </div>
                     </div>
                     <Button
                       type="button"
                       variant="ghost"
                       size="icon"
                       className="h-11 w-11 flex-shrink-0"
                       onClick={() => setSelectedLog(log)}
                       aria-label={t('alerts.viewDetails', { defaultValue: 'Voir le détail' })}
                     >
                       <Eye className="h-4 w-4" />
                     </Button>
                   </div>
                 </CardContent>
               </Card>
             );
           })}
         </div>
       </ScrollArea>

       <Dialog open={selectedLog !== null} onOpenChange={(open) => !open && setSelectedLog(null)}>
         <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
           <DialogHeader>
             <DialogTitle>
               {selectedLog ? (selectedLog.action_label || actionLabels[selectedLog.action] || selectedLog.action) : ''}
             </DialogTitle>
             <DialogDescription>
               {selectedLog ? `${selectedLog.entity_type} · ${selectedLog.entity_id}` : ''}
             </DialogDescription>
           </DialogHeader>
           {selectedLog && (
             <div className="space-y-3 text-sm">
               <div className="grid grid-cols-2 gap-2 rounded-lg border bg-muted/30 p-3 text-xs">
                 <div>
                   <span className="text-muted-foreground block">Acteur</span>
                   <span className="font-medium">{selectedLog.performed_by}</span>
                 </div>
                 <div>
                   <span className="text-muted-foreground block">Horodatage</span>
                   <span className="font-medium">
                     {format(new Date(selectedLog.performed_at), 'dd/MM/yyyy HH:mm:ss', { locale: getLocale() })}
                   </span>
                 </div>
               </div>
               {selectedLog.changed_fields && selectedLog.changed_fields.length > 0 && (
                 <div>
                   <p className="text-xs font-medium text-muted-foreground mb-1">{t('alerts.changedFields')}</p>
                   <div className="flex flex-wrap gap-1.5">
                     {selectedLog.changed_fields.map((f) => (
                       <Badge key={f} variant="secondary" className="text-xs">{f}</Badge>
                     ))}
                   </div>
                 </div>
               )}
               {selectedLog.old_state && Object.keys(selectedLog.old_state).length > 0 && (
                 <div>
                   <p className="text-xs font-medium text-muted-foreground mb-1">État précédent</p>
                   <pre className="max-h-40 overflow-auto rounded-md bg-muted p-2 text-xs">
                     {JSON.stringify(selectedLog.old_state, null, 2)}
                   </pre>
                 </div>
               )}
               {selectedLog.new_state && Object.keys(selectedLog.new_state).length > 0 && (
                 <div>
                   <p className="text-xs font-medium text-muted-foreground mb-1">Nouvel état</p>
                   <pre className="max-h-40 overflow-auto rounded-md bg-muted p-2 text-xs">
                     {JSON.stringify(selectedLog.new_state, null, 2)}
                   </pre>
                 </div>
               )}
               {selectedLog.metadata && Object.keys(selectedLog.metadata).length > 0 && (
                 <div>
                   <p className="text-xs font-medium text-muted-foreground mb-1">Métadonnées</p>
                   <pre className="max-h-40 overflow-auto rounded-md bg-muted p-2 text-xs">
                     {JSON.stringify(selectedLog.metadata, null, 2)}
                   </pre>
                 </div>
               )}
             </div>
           )}
         </DialogContent>
       </Dialog>
     </>
   );
 };

 // Reception Alerts Panel Component
const ReceptionAlertsPanel = ({ alerts, getLocale, actorName }: { alerts: ReceptionAlert[]; getLocale: () => Locale; actorName: string }) => {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const acknowledgeAlert = useAcknowledgeReceptionAlert();
  const resolveAlert = useResolveReceptionAlert();

  const handleAcknowledge = async (id: string, name: string) => {
    await acknowledgeAlert.mutateAsync({ alertId: id, actorName: name });
    queryClient.invalidateQueries({ queryKey: ['reception-alerts'] });
  };

  const handleResolve = async (id: string, name: string) => {
    await resolveAlert.mutateAsync({ alertId: id, actorName: name });
    queryClient.invalidateQueries({ queryKey: ['reception-alerts'] });
  };

   if (alerts.length === 0) {
     return (
       <div className="text-center py-12">
         <CheckCircle className="h-16 w-16 mx-auto text-green-500 mb-4" />
         <h3 className="text-lg font-semibold">{t('alerts.noReceptionAlerts')}</h3>
         <p className="text-muted-foreground">{t('common.allCompliant')}</p>
       </div>
     );
   }

   return (
     <ScrollArea className="h-[500px] pe-4">
       <div className="space-y-2">
         {alerts.map((alert) => {
           const severityColors = {
             CRITIQUE: 'border-s-red-600 bg-red-50',
             MAJEUR: 'border-s-orange-500 bg-orange-50',
             MINEUR: 'border-s-yellow-500 bg-yellow-50'
           };

           return (
             <Card
               key={alert.id}
               className={cn(
                 "border-s-4 transition-all",
                 severityColors[alert.severity as keyof typeof severityColors] || ''
               )}
             >
               <CardContent className="p-4">
                 <div className="flex items-start justify-between">
                   <div className="flex-1">
                     <div className="flex items-center gap-2 flex-wrap">
                       <span className="font-semibold">{alert.title}</span>
                       <Badge variant={alert.status === 'RESOLVED' ? 'default' : 'destructive'}>
                         {alert.status}
                       </Badge>
                       <Badge variant="outline">{alert.severity}</Badge>
                     </div>
                     <p className="text-sm text-muted-foreground mt-1">{alert.message}</p>
                     {alert.threshold_value && alert.current_value && (
                       <p className="text-xs mt-2">
                         <span className="text-muted-foreground">{t('common.threshold')}: {alert.threshold_value}</span>
                         <span className="mx-2">|</span>
                         <span className="font-semibold text-red-600">{t('common.current')}: {alert.current_value}</span>
                       </p>
                     )}
                     <p className="text-xs text-muted-foreground mt-1">
                       {formatDistanceToNow(new Date(alert.created_at), { addSuffix: true, locale: getLocale() })}
                     </p>
                   </div>
                   {alert.status === 'ACTIVE' && (
                     <div className="flex flex-wrap gap-2">
                       <Button
                         variant="outline"
                         size="sm"
                         className="min-h-11 px-3"
                         onClick={() => handleAcknowledge(alert.id, actorName)}
                       >
                         <Eye className="h-4 w-4 me-1.5" />
                         {t('alerts.acknowledge')}
                       </Button>
                       <Button
                         size="sm"
                         className="min-h-11 px-3"
                         onClick={() => handleResolve(alert.id, actorName)}
                       >
                         <CheckCircle className="h-4 w-4 me-1.5" />
                         {t('alerts.resolve')}
                       </Button>
                     </div>
                   )}
                 </div>
               </CardContent>
             </Card>
           );
         })}
       </div>
     </ScrollArea>
   );
 };
