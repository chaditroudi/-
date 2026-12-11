import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { DataState } from '@/components/shared/DataState';
import { toast } from "sonner";
import {
  Activity,
  AlertTriangle,
  ArrowRightLeft,
  BoxIcon,
  ChevronRight,
  ClipboardList,
  Clock,
  Eye,
  Factory,
  MapPin,
  Package,
  Pencil,
  Plus,
  QrCode,
  RefreshCw,
  Settings2,
  ShieldAlert,
  Snowflake,
  Thermometer,
  Trash2,
  Truck,
  Warehouse,
  Wind,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { LotTraceabilityDialog } from "@/components/phase2/LotTraceabilityDialog";
import { Textarea } from "@/components/ui/textarea";
import { QrScannerDialog } from "@/components/reception/QrScannerDialog";
import { useAuthContext } from "@/contexts/AuthContext";
import { canWrite } from "@/lib/apiAccess";
import { getShellDensity } from "@/lib/roleAccess";
import { scanApi } from "@/lib/api/scan";
import {
  useCreateStorageReading,
  useCreateZone,
  useCreateLocation,
  useDeleteLocation,
  useDeleteZone,
  useModule3StorageLocations,
  useModule3StorageZones,
  useMoveStorageStock,
  useSuggestStorageLocation,
  useStorageConditionReadings,
  useStorageDlcAlerts,
  useStorageDoorEvents,
  useStorageLocationMovements,
  useUpdateLocation,
  useUpdateZone,
} from "@/hooks/useStorageModule3";
import { useMoveReceptionLotToStorage, useRawStorageOverdueReceptions } from "@/hooks/useReceptionsV2";
import { useAllReceptionLots, useInventoryCounts } from "@/hooks/useStock";
import { cn } from "@/lib/utils";
import { checkLotStorageAllowed } from "@/lib/phase1RuleEngine";
import { storageMovementReasonLabels, storageMovementTypeLabels } from "@/types/storage";
import type {
  Module3StorageZone,
  StorageConditionStatus,
  StorageLocationStatus,
  StorageMovementReason,
  StorageMovementType,
} from "@/types/storage";

// ── Helpers ───────────────────────────────────────────────────────────────────

const fmt = (v?: string | null) => {
  if (!v) return "—";
  return new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(v));
};

const fmtNum = (v?: number | null, unit = "") => {
  if (v == null || Number.isNaN(v)) return "—";
  return `${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 }).format(v)}${unit}`;
};

const occupancy = (cur = 0, cap = 0) => cap > 0 ? Math.min(100, Math.round((cur / cap) * 1000) / 10) : 0;

const zoneOccupancy = (z: Module3StorageZone, actualKg?: number) => {
  const loadKg = actualKg ?? z.current_load_kg;
  if ((z.capacity_palettes ?? 0) > 0 && (z.current_load_palettes ?? 0) > 0)
    return occupancy(z.current_load_palettes ?? 0, z.capacity_palettes ?? 0);
  if (z.capacity_kg > 0)
    return occupancy(loadKg, z.capacity_kg);
  return 0;
};

const zoneIcon = (z: Module3StorageZone) => {
  if (z.storage_family === "cold") return <Snowflake className="h-3.5 w-3.5" />;
  if (z.storage_family === "fumigation") return <Factory className="h-3.5 w-3.5" />;
  if (z.storage_family === "export") return <Package className="h-3.5 w-3.5" />;
  if (z.storage_family === "reception") return <Wind className="h-3.5 w-3.5" />;
  return <Warehouse className="h-3.5 w-3.5" />;
};

const conditionCls = (s?: StorageConditionStatus) =>
  s === "critical" ? "border-red-200 bg-red-50 text-red-700"
  : s === "warning" ? "border-amber-200 bg-amber-50 text-amber-700"
  : "border-emerald-200 bg-emerald-50 text-emerald-700";

const locationStatusCls = (s: StorageLocationStatus) =>
  s === "blocked" ? "border-red-200 bg-red-50 text-red-700"
  : s === "reserved" ? "border-sky-200 bg-sky-50 text-sky-700"
  : s === "occupied" ? "border-amber-200 bg-amber-50 text-amber-700"
  : "border-emerald-200 bg-emerald-50 text-emerald-700";

const stockStatusCls: Record<string, string> = {
  STOCK_LIBERE:   "border-emerald-200 bg-emerald-50 text-emerald-700",
  EN_QUARANTAINE: "border-amber-200 bg-amber-50 text-amber-700",
  STOCK_REJETE:   "border-red-200 bg-red-50 text-red-700",
  NON_STOCKE:     "border-slate-200 bg-slate-50 text-slate-600",
};

const stockStatusLabel: Record<string, string> = {
  STOCK_LIBERE:   "Libéré",
  EN_QUARANTAINE: "Quarantaine",
  STOCK_REJETE:   "Rejeté",
  NON_STOCKE:     "Non affecté",
};

const familyLabel: Record<string, string> = {
  reception: "Réception",
  raw:       "Stockage brut",
  cold:      "Chambre froide",
  fumigation:"Fumigation",
  export:    "Export",
};

const locationStatusLabel: Record<StorageLocationStatus, string> = {
  free:     "Libre",
  occupied: "Occupé",
  reserved: "Réservé",
  blocked:  "Bloqué",
};

const normalizeQr = (raw: string): string => {
  const v = raw.trim();
  if (!v) return "";
  try {
    const p = JSON.parse(v) as Record<string, unknown>;
    const c = p.lot_internal ?? p.lot_id ?? p.lot_code ?? p.lot_number ?? p.sscc;
    if (c) return String(c).split("|")[0].trim();
  } catch { /* not JSON */ }
  try {
    const u = new URL(v);
    const c = u.searchParams.get("lot") ?? u.searchParams.get("lotId") ?? u.searchParams.get("lot_id");
    if (c) return c;
  } catch { /* not URL */ }
  return v.split("|")[0].trim();
};

const LOT_PAGE_SIZE = 50;
const LOCATION_ROW_LIMIT = 250;
const ZONE_FAMILY_ORDER = ["reception", "raw", "cold", "fumigation", "export"];

// ── Sub-components ────────────────────────────────────────────────────────────


const OccupancyBar = ({ pct, className }: { pct: number; className?: string }) => (
  <div className={cn("h-1.5 w-full overflow-hidden rounded-full bg-border/40", className)}>
    <div
      className={cn(
        "h-full rounded-full transition-all duration-500",
        pct >= 90 ? "bg-red-500" : pct >= 70 ? "bg-amber-500" : "bg-emerald-500",
      )}
      style={{ width: `${pct}%` }}
    />
  </div>
);

interface StorageZonesOverviewProps {
  canManage?: boolean;
  defaultTab?: string;
  focus?: string;
}

const resolveStorageTab = (value?: string) => {
  if (value === "lots" || value === "quarantine") return "lots";
  if (value === "movements" || value === "mouvements") return "mouvements";
  if (value === "zones") return "zones";
  if (value === "conditions") return "conditions";
  if (value === "gestion") return "gestion";
  return "dashboard";
};

export const StorageZonesOverview = ({ canManage = true, defaultTab = "dashboard", focus }: StorageZonesOverviewProps) => {
  const { t } = useTranslation();
  const { roles } = useAuthContext();
  const canManageZones = canManage && canWrite(roles, "storageZoneManage");
  const canMoveStock = canWrite(roles, "storageStockMove") || canWrite(roles, "storageMove");
  const allowManualOverride = roles.some((role) =>
    ["responsable_stock", "directeur_usine", "directeur_general", "administrateur_systeme"].includes(role),
  );
  const isFloorStorekeeper = getShellDensity(roles) === "floor" && !canManageZones;

  const initialKey = focus || (defaultTab === "dashboard" && isFloorStorekeeper ? "lots" : defaultTab);
  const [tab, setTab] = useState(() => resolveStorageTab(initialKey));
  const [lotSearch, setLotSearch] = useState("");
  const [lotStatusFilter, setLotStatusFilter] = useState(() => (focus === "quarantine" ? "EN_QUARANTAINE" : "all"));

  useEffect(() => {
    const key = focus || (defaultTab === "dashboard" && isFloorStorekeeper ? "lots" : defaultTab);
    if (key) setTab(resolveStorageTab(key));
    if (focus === "quarantine") setLotStatusFilter("EN_QUARANTAINE");
  }, [focus, defaultTab, isFloorStorekeeper]);
  const [lotPage, setLotPage] = useState(0);
  const [traceLot, setTraceLot] = useState("");
  const [selectedZoneId, setSelectedZoneId] = useState("all");
  const [locationSearch, setLocationSearch] = useState("");
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannerTarget, setScannerTarget] = useState<"movement" | "assign">("movement");
  const [lotScanToken, setLotScanToken] = useState("");
  const [assignScanToken, setAssignScanToken] = useState("");
  const [manualOverrideReason, setManualOverrideReason] = useState("");

  // ── Assign lot dialog ─────────────────────────────────────────────────────
  const [assignLot, setAssignLot] = useState<null | { id: string; lot_internal?: string; variety?: string; quantity?: number; unit?: string; stock_status?: string; reception_status?: string }>(null);
  const [assignZone, setAssignZone] = useState("");
  const [assignNotes, setAssignNotes] = useState("");
  const moveLot = useMoveReceptionLotToStorage();

  const openAssignLot = useCallback((lot: NonNullable<typeof assignLot>) => {
    setAssignLot(lot);
    setAssignZone("");
    setAssignNotes("");
    setAssignScanToken("");
  }, []);

  const handleAssign = useCallback(async () => {
    if (!assignLot || !assignZone) return;
    try {
      await moveLot.mutateAsync({
        lotId: assignLot.id,
        targetZone: assignZone,
        notes: assignNotes || undefined,
        scanProof: assignScanToken ? { lotToken: assignScanToken } : undefined,
        _lotStockStatus: assignLot.stock_status ?? "STOCK_LIBERE",
        ...(assignLot.reception_status ? { _receptionStatus: assignLot.reception_status } : {}),
      } as any);
    } catch {
      return; // The hook shows the server reason; keep the dialog open.
    }
    setAssignLot(null);
    setAssignZone("");
    setAssignNotes("");
    setAssignScanToken("");
  }, [assignLot, assignZone, assignNotes, assignScanToken, moveLot]);

  // ── Movement form ─────────────────────────────────────────────────────────
  const [mvtForm, setMvtForm] = useState({
    movementType: "ENTREE_ZONE" as StorageMovementType,
    sourceLocationId: "none",
    destinationLocationId: "",
    destinationZoneId: "none",
    lotCode: "",
    variety: "",
    quantityPalettes: "1",
    quantityKg: "",
    reason: "RECEPTION" as StorageMovementReason,
    notes: "",
  });

  // ── Reading form ──────────────────────────────────────────────────────────
  const [readingForm, setReadingForm] = useState({
    storageZoneId: "",
    temperatureC: "",
    humidityPercent: "",
    gasPpm: "",
    sensorRef: "",
  });

  // ── Data ──────────────────────────────────────────────────────────────────
  const zonesQuery = useModule3StorageZones();
  const { data: zones = [], isLoading: zonesLoading, refetch: refetchZones } = zonesQuery;
  const { data: allLocations = [], refetch: refetchLocations } = useModule3StorageLocations();
  const { data: locations = [] } = useModule3StorageLocations(selectedZoneId === "all" ? undefined : selectedZoneId);
  const { data: readings = [] } = useStorageConditionReadings(80);
  const movementsQuery = useStorageLocationMovements(100);
  const { data: movements = [], refetch: refetchMovements } = movementsQuery;
  const overdueQuery = useRawStorageOverdueReceptions();
  const dlcQuery = useStorageDlcAlerts();
  const { data: rawOverdue = [] } = overdueQuery;
  const { data: dlcAlerts = [] } = dlcQuery;
  const { data: doorEvents = [] } = useStorageDoorEvents(30);
  const lotsQuery = useAllReceptionLots();
  const { data: allLots, isLoading: lotsLoading, refetch: refetchLots } = lotsQuery;
  const lotsSource = { isLoading: lotsQuery.isLoading, error: lotsQuery.error, updatedAt: lotsQuery.fulfilledTimeStamp, refetch: refetchLots };
  const zonesSource = { isLoading: zonesQuery.isLoading, error: zonesQuery.error, updatedAt: zonesQuery.fulfilledTimeStamp, refetch: refetchZones };
  const movementsSource = { isLoading: movementsQuery.isLoading, error: movementsQuery.error, updatedAt: movementsQuery.fulfilledTimeStamp, refetch: refetchMovements };
  const zonesKnown = !zonesQuery.error && zonesQuery.data !== undefined;
  const alertsKnown = !overdueQuery.error && !dlcQuery.error && overdueQuery.data !== undefined && dlcQuery.data !== undefined;
  const { data: inventoryCounts = [] } = useInventoryCounts();

  const moveStock = useMoveStorageStock();
  const suggestLocation = useSuggestStorageLocation();
  const createReading = useCreateStorageReading();
  const createZone = useCreateZone();
  const updateZone = useUpdateZone();
  const deleteZone = useDeleteZone();
  const createLocation = useCreateLocation();
  const updateLocation = useUpdateLocation();
  const deleteLocation = useDeleteLocation();

  // ── Zone/Location management dialogs ─────────────────────────────────────
  type ZoneFormData = {
    code: string; name: string; storage_family: string;
    capacity_kg: string; capacity_palettes: string;
    temperature_min: string; temperature_max: string;
    humidity_min: string; humidity_max: string;
    is_bio_only: boolean; notes: string; is_active: boolean;
  };
  const emptyZoneForm: ZoneFormData = {
    code: "", name: "", storage_family: "raw",
    capacity_kg: "", capacity_palettes: "",
    temperature_min: "", temperature_max: "",
    humidity_min: "", humidity_max: "",
    is_bio_only: false, notes: "", is_active: true,
  };
  const [zoneDialog, setZoneDialog] = useState<{ open: boolean; editing: Module3StorageZone | null }>({ open: false, editing: null });
  const [zoneForm, setZoneForm] = useState<ZoneFormData>(emptyZoneForm);
  const [deleteZoneConfirm, setDeleteZoneConfirm] = useState<Module3StorageZone | null>(null);

  type LocFormData = {
    code: string; name: string; storage_zone_id: string;
    capacity_palettes: string; capacity_kg: string; is_active: boolean;
  };
  const emptyLocForm: LocFormData = { code: "", name: "", storage_zone_id: "", capacity_palettes: "", capacity_kg: "", is_active: true };
  const [locDialog, setLocDialog] = useState<{ open: boolean; editing: typeof allLocations[0] | null }>({ open: false, editing: null });
  const [locForm, setLocForm] = useState<LocFormData>(emptyLocForm);
  const [deleteLocConfirm, setDeleteLocConfirm] = useState<typeof allLocations[0] | null>(null);
  const [mgmtZoneFilter, setMgmtZoneFilter] = useState("all");

  const openZoneCreate = useCallback(() => {
    setZoneForm(emptyZoneForm);
    setZoneDialog({ open: true, editing: null });
  }, []);

  const openZoneEdit = useCallback((z: Module3StorageZone) => {
    setZoneForm({
      code: z.code, name: z.name, storage_family: z.storage_family ?? "raw",
      capacity_kg: String(z.capacity_kg ?? ""), capacity_palettes: String(z.capacity_palettes ?? ""),
      temperature_min: z.temperature_min != null ? String(z.temperature_min) : "",
      temperature_max: z.temperature_max != null ? String(z.temperature_max) : "",
      humidity_min: z.humidity_min != null ? String(z.humidity_min) : "",
      humidity_max: z.humidity_max != null ? String(z.humidity_max) : "",
      is_bio_only: z.is_bio_only ?? false,
      notes: z.notes ?? "", is_active: z.is_active,
    });
    setZoneDialog({ open: true, editing: z });
  }, []);

  const handleZoneSubmit = useCallback(async () => {
    const payload = {
      code: zoneForm.code.trim().toUpperCase(),
      name: zoneForm.name.trim(),
      storage_family: zoneForm.storage_family,
      capacity_kg: Number(zoneForm.capacity_kg) || 0,
      capacity_palettes: zoneForm.capacity_palettes ? Number(zoneForm.capacity_palettes) : undefined,
      temperature_min: zoneForm.temperature_min ? Number(zoneForm.temperature_min) : null,
      temperature_max: zoneForm.temperature_max ? Number(zoneForm.temperature_max) : null,
      humidity_min: zoneForm.humidity_min ? Number(zoneForm.humidity_min) : null,
      humidity_max: zoneForm.humidity_max ? Number(zoneForm.humidity_max) : null,
      is_bio_only: zoneForm.is_bio_only,
      notes: zoneForm.notes || undefined,
      is_active: zoneForm.is_active,
    };
    if (zoneDialog.editing) {
      await updateZone.mutateAsync(zoneDialog.editing.id, payload);
    } else {
      await createZone.mutateAsync(payload);
    }
    setZoneDialog({ open: false, editing: null });
  }, [zoneForm, zoneDialog.editing, updateZone, createZone]);

  const openLocCreate = useCallback(() => {
    setLocForm(emptyLocForm);
    setLocDialog({ open: true, editing: null });
  }, []);

  const openLocEdit = useCallback((l: typeof allLocations[0]) => {
    setLocForm({
      code: l.code, name: l.name, storage_zone_id: l.storage_zone_id ?? "",
      capacity_palettes: String(l.capacity_palettes ?? ""),
      capacity_kg: String(l.capacity_kg ?? ""),
      is_active: l.is_active,
    });
    setLocDialog({ open: true, editing: l });
  }, []);

  const handleLocSubmit = useCallback(async () => {
    const payload = {
      code: locForm.code.trim().toUpperCase(),
      name: locForm.name.trim(),
      storage_zone_id: locForm.storage_zone_id,
      capacity_palettes: Number(locForm.capacity_palettes) || 0,
      capacity_kg: locForm.capacity_kg ? Number(locForm.capacity_kg) : undefined,
      is_active: locForm.is_active,
    };
    if (locDialog.editing) {
      await updateLocation.mutateAsync(locDialog.editing.id, payload);
    } else {
      await createLocation.mutateAsync(payload);
    }
    setLocDialog({ open: false, editing: null });
  }, [locForm, locDialog.editing, updateLocation, createLocation]);

  // ── Derived data ──────────────────────────────────────────────────────────

  const unplacedLots = useMemo(
    () => allLots.filter(l => l.stock_status === "STOCK_LIBERE" && !l.storage_zone_code),
    [allLots],
  );

  const filteredLots = useMemo(() => {
    const q = lotSearch.trim().toLowerCase();
    return allLots.filter(l => {
      const matchStatus = lotStatusFilter === "all" || l.stock_status === lotStatusFilter;
      const matchSearch = !q || [l.lot_internal, l.lot_supplier, l.variety, l.storage_zone_code]
        .filter(Boolean).join(" ").toLowerCase().includes(q);
      return matchStatus && matchSearch;
    });
  }, [allLots, lotSearch, lotStatusFilter]);

  const filteredLocations = useMemo(() => {
    const q = locationSearch.trim().toLowerCase();
    const list = selectedZoneId === "all" ? allLocations : locations;
    if (!q) return list;
    return list.filter(l => [l.code, l.name, l.zone_code, ...(l.lot_ids_present ?? [])]
      .join(" ").toLowerCase().includes(q));
  }, [allLocations, locations, selectedZoneId, locationSearch]);

  // Aggregate actual lot kg per zone from lot data (more accurate than stale backend field)
  const zoneLoadsKg = useMemo(() => {
    const map = new Map<string, number>();
    for (const lot of allLots) {
      if (lot.storage_zone_code && lot.stock_status !== "STOCK_REJETE") {
        map.set(lot.storage_zone_code, (map.get(lot.storage_zone_code) ?? 0) + (lot.quantity ?? 0));
      }
    }
    return map;
  }, [allLots]);

  const selectedZone = zones.find(z => z.id === selectedZoneId);

  const zoneGroups = useMemo(() => {
    const families = [...ZONE_FAMILY_ORDER, ...zones.map(z => z.storage_family).filter(f => !ZONE_FAMILY_ORDER.includes(f))];
    return [...new Set(families)]
      .map(family => ({ family, label: familyLabel[family] ?? family, zones: zones.filter(z => z.storage_family === family) }))
      .filter(group => group.zones.length > 0);
  }, [zones]);

  const globalOccupancy = useMemo(() => {
    const pcts = zones.map(z => zoneOccupancy(z, zoneLoadsKg.get(z.code)));
    return pcts.length > 0 ? Math.round(pcts.reduce((s, p) => s + p, 0) / pcts.length) : 0;
  }, [zones, zoneLoadsKg]);

  const occupancyKnown = zonesKnown && zones.length > 0 && zones.every(z => (z.capacity_kg ?? 0) > 0 || (z.capacity_palettes ?? 0) > 0);

  const liberatedKg = useMemo(
    () => allLots.filter(l => l.stock_status === "STOCK_LIBERE").reduce((s, l) => s + (l.quantity ?? 0), 0),
    [allLots],
  );
  const quarantineCount = useMemo(
    () => allLots.filter(l => l.stock_status === "EN_QUARANTAINE").length,
    [allLots],
  );

  // Lot counts per zone code (for zone cards and gestion table)
  const lotCountByZone = useMemo(() => {
    const map = new Map<string, number>();
    for (const lot of allLots) {
      if (lot.storage_zone_code && lot.stock_status !== "STOCK_REJETE") {
        map.set(lot.storage_zone_code, (map.get(lot.storage_zone_code) ?? 0) + 1);
      }
    }
    return map;
  }, [allLots]);

  // Manufacturing pipeline: lots in each production stage
  const mfgStages = useMemo(() => {
    const raw      = allLots.filter(l => l.storage_zone_code && zones.find(z => z.code === l.storage_zone_code)?.storage_family === "raw");
    const cold     = allLots.filter(l => l.storage_zone_code && zones.find(z => z.code === l.storage_zone_code)?.storage_family === "cold");
    const fum      = allLots.filter(l => l.storage_zone_code && zones.find(z => z.code === l.storage_zone_code)?.storage_family === "fumigation");
    const expReady = allLots.filter(l => l.storage_zone_code && zones.find(z => z.code === l.storage_zone_code)?.storage_family === "export");
    const waiting  = allLots.filter(l => !l.storage_zone_code && l.stock_status === "STOCK_LIBERE");
    return { raw, cold, fum, expReady, waiting };
  }, [allLots, zones]);

  const handleRefresh = useCallback(async () => {
    await Promise.all([refetchZones(), refetchLocations(), refetchMovements(), refetchLots()]);
  }, [refetchZones, refetchLocations, refetchMovements, refetchLots]);

  const canSubmitOverride =
    allowManualOverride && !lotScanToken && manualOverrideReason.trim().length >= 5;
  const canSubmitMovement =
    Boolean(mvtForm.lotCode.trim()) &&
    Boolean(lotScanToken || canSubmitOverride) &&
    Boolean(mvtForm.destinationLocationId);

  const handleMovementSubmit = useCallback(async () => {
    if (!canSubmitMovement) return;
    await moveStock.mutateAsync({
      sourceLocationId: mvtForm.sourceLocationId === "none" ? undefined : mvtForm.sourceLocationId,
      destinationLocationId: mvtForm.destinationLocationId,
      destinationZoneId: mvtForm.destinationZoneId === "none" ? undefined : mvtForm.destinationZoneId,
      lotCode: mvtForm.lotCode.trim(),
      variety: mvtForm.variety || undefined,
      quantityPalettes: Number(mvtForm.quantityPalettes) || 1,
      quantityKg: mvtForm.quantityKg ? Number(mvtForm.quantityKg) : undefined,
      movementType: mvtForm.sourceLocationId === "none" && mvtForm.movementType === "TRANSFERT"
        ? "ENTREE_ZONE"
        : mvtForm.movementType,
      reason: mvtForm.reason,
      notes: mvtForm.notes || undefined,
      requestId: crypto.randomUUID(),
      ...(lotScanToken ? { scanProof: { lotToken: lotScanToken } } : { manualOverrideReason: manualOverrideReason.trim() }),
    } as any);
    setMvtForm(f => ({
      ...f,
      lotCode: "",
      variety: "",
      quantityPalettes: "1",
      quantityKg: "",
      sourceLocationId: "none",
      destinationLocationId: "",
      destinationZoneId: "none",
      notes: "",
    }));
    setLotScanToken("");
    setManualOverrideReason("");
  }, [canSubmitMovement, lotScanToken, manualOverrideReason, mvtForm, moveStock]);

  const handleReadingSubmit = useCallback(async () => {
    if (!readingForm.storageZoneId || !readingForm.temperatureC) return;
    const zone = zones.find(z => z.id === readingForm.storageZoneId);
    await createReading.mutateAsync({
      storageZoneId: readingForm.storageZoneId,
      zoneCode: zone?.code ?? "",
      temperatureC: Number(readingForm.temperatureC),
      humidityPercent: readingForm.humidityPercent ? Number(readingForm.humidityPercent) : undefined,
      gasPpm: readingForm.gasPpm ? Number(readingForm.gasPpm) : undefined,
      sensorRef: readingForm.sensorRef || undefined,
      recordedBy: "operateur",
    });
    setReadingForm(f => ({ ...f, temperatureC: "", humidityPercent: "", gasPpm: "", sensorRef: "" }));
  }, [readingForm, zones, createReading]);

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <div className="space-y-4">

      {/* ── Header ── */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          {canMoveStock && (
            <Button
              size="sm"
              disabled={!lotsQuery.currentData}
              className="min-h-11 gap-2 px-4 text-sm font-semibold"
              onClick={() => {
                setTab("mouvements");
                setScannerTarget("movement");
                setScannerOpen(true);
              }}
            >
              <ArrowRightLeft className="h-4 w-4" />
              {t("storage.moveLot", "Déplacer un lot")}
            </Button>
          )}
          <Button variant="outline" size="sm" className="min-h-11 gap-2 px-4 text-sm" onClick={handleRefresh}>
            <RefreshCw className="h-4 w-4" />
            {t("common.refresh", "Actualiser")}
          </Button>
        </div>
      </div>

      {/* ── Unplaced lots banner ── */}
      {unplacedLots.length > 0 && (
        <div className="flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-amber-100">
              <AlertTriangle className="h-5 w-5 text-amber-600" />
            </div>
            <div>
              <p className="text-sm font-semibold text-amber-800">
                {t("storage.unplacedLots", { count: unplacedLots.length, defaultValue: `${unplacedLots.length} lot${unplacedLots.length > 1 ? "s" : ""} libéré${unplacedLots.length > 1 ? "s" : ""} sans zone` })}
              </p>
              <p className="text-xs text-amber-700">
                {t("storage.unplacedHint", "Ces lots ont passé le QC mais ne sont pas encore affectés à un emplacement de stockage.")}
              </p>
            </div>
          </div>
          <Button
            size="sm"
            className="min-h-11 shrink-0 px-4 font-semibold"
            onClick={() => { setTab("lots"); setLotStatusFilter("STOCK_LIBERE"); }}
          >
            {t("storage.assignLots", "Affecter les lots")}
            <ChevronRight className="ms-1 h-4 w-4 rtl:rotate-180" />
          </Button>
        </div>
      )}

      {/* ── Raw overdue alert ── */}
      {rawOverdue.length > 0 && (
        <div className="flex items-center gap-3 rounded-xl border border-red-200 bg-red-50 p-4">
          <ShieldAlert className="h-5 w-5 shrink-0 text-red-600" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-red-800">
              {t("storage.rawOverdue", { count: rawOverdue.length, defaultValue: `${rawOverdue.length} réception${rawOverdue.length > 1 ? "s" : ""} en stockage brut depuis plus de 48h` })}
            </p>
            <p className="text-xs text-red-700">{t("storage.rawOverdueHint", "Affecter à fumigation dès que possible (règle RG-S10)")}</p>
          </div>
        </div>
      )}

      {/* ── DLC alerts ── */}
      {dlcAlerts.length > 0 && (
        <div className="flex items-center gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4">
          <Clock className="h-5 w-5 shrink-0 text-rose-600" />
          <p className="text-sm text-rose-800">
            <span className="font-semibold">{t("storage.dlcAlert", { count: dlcAlerts.length, defaultValue: `${dlcAlerts.length} alerte${dlcAlerts.length > 1 ? "s" : ""} DLC :` })}</span>{" "}
            {dlcAlerts.slice(0, 2).map(a => a.title).join(" · ")}
            {dlcAlerts.length > 2 && ` ${t("storage.moreAlerts", { count: dlcAlerts.length - 2, defaultValue: `+${dlcAlerts.length - 2} autres` })}`}
          </p>
        </div>
      )}

      <LotTraceabilityDialog open={Boolean(traceLot)} onOpenChange={(open) => !open && setTraceLot("")} lotNumber={traceLot} />

      {/* ── Main tabs ── */}
      <DataState source={lotsSource} data={lotsQuery.currentData} isEmpty={false} what={t("storage.lotsWhat", "les lots en stock")}>
      <Tabs value={tab} onValueChange={setTab} className="space-y-4">
        <TabsList className={cn("flex flex-wrap gap-1.5", isFloorStorekeeper && "grid w-full grid-cols-3 h-auto p-1.5 rounded-2xl")}>
          {(isFloorStorekeeper
            ? [
                { id: "lots", label: t("storage.tabs.lotsToStore", "Lots à ranger"), icon: BoxIcon },
                { id: "mouvements", label: t("storage.tabs.movements", "Mouvements"), icon: ArrowRightLeft },
                { id: "zones", label: t("storage.tabs.zones", "Zones"), icon: MapPin },
              ]
            : [
                { id: "dashboard", label: t("storage.tabs.dashboard", "Vue d'ensemble"), icon: Activity },
                { id: "lots", label: t("storage.tabs.lotsInStock", "Lots en stock"), icon: BoxIcon },
                { id: "zones", label: t("storage.tabs.zonesAndLocations", "Zones & emplacements"), icon: MapPin },
                { id: "mouvements", label: t("storage.tabs.movements", "Mouvements"), icon: ArrowRightLeft },
                { id: "conditions", label: t("storage.tabs.conditions", "Conditions"), icon: Thermometer },
                ...(canManageZones ? [{ id: "gestion", label: t("storage.tabs.manage", "Gestion"), icon: Settings2 }] : []),
              ]
          ).map(({ id, label, icon: Icon }) => (
            <TabsTrigger
              key={id}
              value={id}
              className={cn(
                "flex items-center justify-center gap-2 text-sm font-medium",
                isFloorStorekeeper ? "min-h-12 rounded-xl px-3" : "min-h-11 px-3 py-1.5",
              )}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="hidden sm:inline">{label}</span>
              <span className="sm:hidden">{label.split(" ")[0]}</span>
            </TabsTrigger>
          ))}
        </TabsList>

        {/* ════════════════════════════════════════════════
            TAB 1 — DASHBOARD
        ════════════════════════════════════════════════ */}
        <TabsContent value="dashboard" className="space-y-5">
          <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border bg-border lg:grid-cols-4">
            <div className="bg-card px-3 py-2">
              <dt className="text-xs text-muted-foreground">Disponible (libéré)</dt>
              <dd className="font-display text-xl font-semibold text-emerald-800">{fmtNum(liberatedKg, " kg")}</dd>
              <dd className="text-xs text-muted-foreground">{`${allLots.filter(l => l.stock_status === "STOCK_LIBERE").length} lots disponibles`}</dd>
            </div>
            <div className="bg-card px-3 py-2">
              <dt className="text-xs text-muted-foreground">Bloqué, non utilisable</dt>
              <dd className="font-display text-xl font-semibold text-amber-800">{quarantineCount} lots</dd>
              <dd className="text-xs text-muted-foreground">En quarantaine, en attente de décision qualité</dd>
            </div>
            <div className="bg-card px-3 py-2">
              <dt className="text-xs text-muted-foreground">Occupation</dt>
              <dd className="font-display text-xl font-semibold">{occupancyKnown ? `${globalOccupancy} %` : "Non mesurée"}</dd>
              <dd className="text-xs text-muted-foreground">{zonesKnown ? `${zones.length} zones actives` : "Zones indisponibles"}</dd>
            </div>
            <div className="bg-card px-3 py-2">
              <dt className="text-xs text-muted-foreground">Alertes</dt>
              <dd className={cn("font-display text-xl font-semibold", dlcAlerts.length + rawOverdue.length > 0 && "text-red-700")}>{alertsKnown ? dlcAlerts.length + rawOverdue.length : "—"}</dd>
              <dd className="text-xs text-muted-foreground">{!alertsKnown ? "Non vérifié" : rawOverdue.length > 0 ? `${rawOverdue.length} retards brut` : "Aucun retard critique"}</dd>
            </div>
          </dl>

          <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <section>
              <h2 className="pb-1 text-base">Occupation par zone</h2>
              {!zonesKnown ? (
                <DataState source={zonesSource} data={zonesQuery.data} isEmpty={false} what="les zones de stockage">{null}</DataState>
              ) : zones.length === 0 ? (
                <p className="rounded-lg border bg-card py-8 text-center text-sm text-muted-foreground">Aucune zone configurée</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Zone</TableHead>
                      <TableHead className="hidden sm:table-cell">Type</TableHead>
                      <TableHead className="w-[30%]">Occupation</TableHead>
                      <TableHead className="hidden text-end md:table-cell">Charge</TableHead>
                      <TableHead className="text-end">Lots</TableHead>
                      <TableHead className="hidden text-end sm:table-cell">Temp.</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {zones.map((z) => {
                      const pct = zoneOccupancy(z, zoneLoadsKg.get(z.code));
                      return (
                        <TableRow key={z.id}>
                          <TableCell className="py-1.5">
                            <button type="button" className="font-mono text-sm hover:underline" onClick={() => { setSelectedZoneId(z.id); setTab("zones"); }}>{z.code}</button>
                          </TableCell>
                          <TableCell className="hidden py-1.5 sm:table-cell">{familyLabel[z.storage_family] ?? z.storage_family}</TableCell>
                          <TableCell className="py-1.5">
                            <div className="flex items-center gap-2">
                              <OccupancyBar pct={pct} className="flex-1" />
                              <span className="w-10 shrink-0 text-end text-sm">{pct} %</span>
                            </div>
                          </TableCell>
                          <TableCell className="hidden py-1.5 text-end text-sm md:table-cell">
                            {fmtNum(zoneLoadsKg.get(z.code) ?? z.current_load_kg, "")} / {fmtNum(z.capacity_kg, " kg")}
                          </TableCell>
                          <TableCell className="py-1.5 text-end text-sm">{lotCountByZone.get(z.code) ?? 0}</TableCell>
                          <TableCell className="hidden py-1.5 text-end text-sm sm:table-cell">{z.current_temperature_c != null ? `${z.current_temperature_c} °C` : "—"}</TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </section>

          {/* Recent movements */}
          <section>
            <h2 className="pb-1 text-base">Derniers mouvements</h2>
            <Card>
            <CardContent className="p-0">
              {movementsQuery.error || !movementsQuery.data ? (
                <DataState compact source={movementsSource} data={movementsQuery.data} isEmpty={false} what="les mouvements">{null}</DataState>
              ) : movements.length === 0 ? (
                <p className="px-4 py-6 text-center text-sm text-muted-foreground">Aucun mouvement enregistré</p>
              ) : (
                <div className="divide-y divide-border/40">
                  {movements.slice(0, 6).map(m => (
                    <div key={m.id} className="flex items-center gap-3 px-4 py-3">
                      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-muted/50">
                        <ArrowRightLeft className="h-3.5 w-3.5 text-muted-foreground" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-foreground">
                          {storageMovementTypeLabels[m.movement_type as StorageMovementType] ?? m.movement_type}
                          {m.lot_code && <span className="ms-2 font-normal text-muted-foreground">· {m.lot_code}</span>}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">
                          {m.source_zone_code ?? m.source_location_code ?? "—"}
                          {m.destination_zone_code && <> → {m.destination_zone_code}</>}
                        </p>
                      </div>
                      <span className="shrink-0 text-xs text-muted-foreground">{fmt(m.movement_date)}</span>
                    </div>
                  ))}
                </div>
              )}
              {movements.length > 6 && (
                <div className="border-t border-border/40 px-4 py-2.5">
                  <button
                    type="button"
                    className="text-sm font-medium text-primary hover:underline"
                    onClick={() => setTab("mouvements")}
                  >
                    Voir tous les mouvements ({movements.length}) →
                  </button>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Inventory counts */}
          {inventoryCounts.length > 0 && (
            <Card className="border-border/60">
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-base">
                  <ClipboardList className="h-4 w-4 text-primary" />
                  Inventaires récents
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead>N° inventaire</TableHead>
                      <TableHead>Emplacement</TableHead>
                      <TableHead className="text-end">Qté attendue</TableHead>
                      <TableHead className="text-end">Qté comptée</TableHead>
                      <TableHead className="text-end">Écart</TableHead>
                      <TableHead>Réalisé par</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {inventoryCounts.slice(0, 5).map((c: any) => (
                      <TableRow key={c.id}>
                        <TableCell className="font-mono text-xs">{c.count_number ?? c.id?.slice(-6)}</TableCell>
                        <TableCell className="text-xs">{c.location_code ?? "—"}</TableCell>
                        <TableCell className="text-end text-xs">{fmtNum(c.expected_quantity)}</TableCell>
                        <TableCell className="text-end text-xs">{fmtNum(c.counted_quantity)}</TableCell>
                        <TableCell className={cn("text-end text-xs font-semibold", (c.variance ?? 0) !== 0 ? "text-red-600" : "text-emerald-600")}>
                          {c.variance != null ? (c.variance > 0 ? `+${c.variance}` : c.variance) : "—"}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">{c.performed_by ?? "—"}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}

          </section>
          </div>

          <section aria-labelledby="stock-flow-title">
            <h2 id="stock-flow-title" className="pb-1 text-base">Où sont les lots</h2>
            <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border bg-border sm:grid-cols-3 lg:grid-cols-5 max-lg:[&>*:last-child]:col-span-2">
              {([
                { key: "waiting",  label: "Libérés, sans zone", lots: mfgStages.waiting },
                { key: "raw",      label: "Stockage brut",      lots: mfgStages.raw },
                { key: "cold",     label: "Chambre froide",     lots: mfgStages.cold },
                { key: "fum",      label: "Fumigation",         lots: mfgStages.fum },
                { key: "expReady", label: "Zone export",        lots: mfgStages.expReady },
              ] as Array<{ key: string; label: string; lots: typeof allLots }>).map(({ key, label, lots }) => {
                const blocked = lots.filter(l => l.stock_status !== "STOCK_LIBERE").length;
                return (
                  <div key={key} className="bg-card px-3 py-2">
                    <dt className="text-xs text-muted-foreground">{label}</dt>
                    <dd className="font-display text-xl font-semibold">{lots.length} lot{lots.length !== 1 ? "s" : ""}</dd>
                    <dd className="text-xs text-muted-foreground">{fmtNum(lots.reduce((sum, l) => sum + (l.quantity ?? 0), 0), " kg")}</dd>
                    {blocked > 0 && <dd className="text-xs font-medium text-amber-800">dont {blocked} bloqué{blocked > 1 ? "s" : ""}</dd>}
                  </div>
                );
              })}
            </dl>
          </section>

        </TabsContent>

        {/* ════════════════════════════════════════════════
            TAB 2 — LOTS EN STOCK
        ════════════════════════════════════════════════ */}
        <TabsContent value="lots" className="space-y-4">
          {/* Filters */}
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Input
                placeholder={t("storage.lotsTab.searchPlaceholder", "Rechercher un lot, variété, zone…")}
                value={lotSearch}
                onChange={e => { setLotSearch(e.target.value); setLotPage(0); }}
                className="ps-9"
              />
              <Eye className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {[
                ["all", t("storage.lotsTab.filterAll", "Tous")],
                ["STOCK_LIBERE", t("storage.lotsTab.filterAvailable", "Disponibles")],
                ["EN_QUARANTAINE", t("storage.lotsTab.filterQuarantine", "En quarantaine")],
                ["STOCK_REJETE", t("storage.lotsTab.filterRejected", "Rejetés")],
                ["NON_STOCKE", t("storage.lotsTab.filterUnassigned", "Non affectés")],
              ].map(([value, label]) => (
                <Button key={value} type="button" size="sm" className="min-h-11 px-3.5" variant={lotStatusFilter === value ? "secondary" : "ghost"} aria-pressed={lotStatusFilter === value} onClick={() => { setLotStatusFilter(value); setLotPage(0); }}>
                  {label}
                </Button>
              ))}
            </div>
          </div>

          <p className="text-xs text-muted-foreground">
            {t("storage.lotsTab.count", { count: filteredLots.length, defaultValue: `${filteredLots.length} lot${filteredLots.length !== 1 ? "s" : ""}` })}
            {lotStatusFilter !== "all" ? t("storage.lotsTab.filterSuffix", { label: t(`storage.lotsTab.statusShort.${lotStatusFilter}`, stockStatusLabel[lotStatusFilter] ?? lotStatusFilter), defaultValue: ` · filtre: ${stockStatusLabel[lotStatusFilter]}` }) : ""}
          </p>

          {/* Table */}
          <Card className="border-border/60">
            <CardContent className="p-0">
              {lotsLoading ? (
                <div className="py-16 text-center text-sm text-muted-foreground">{t("storage.lotsTab.loading", "Chargement des lots…")}</div>
              ) : filteredLots.length === 0 ? (
                <div className="py-16 text-center">
                  <BoxIcon className="mx-auto mb-3 h-10 w-10 text-muted-foreground" />
                  <p className="text-sm text-muted-foreground">{t("storage.lotsTab.empty", "Aucun lot correspondant")}</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="hover:bg-transparent">
                        <TableHead>{t("storage.lotsTab.cols.internalLot", "Lot interne")}</TableHead>
                        <TableHead>{t("storage.lotsTab.cols.supplierLot", "Lot fournisseur")}</TableHead>
                        <TableHead>{t("storage.lotsTab.cols.variety", "Variété")}</TableHead>
                        <TableHead className="text-end">{t("storage.lotsTab.cols.qty", "Qté")}</TableHead>
                        <TableHead>{t("storage.lotsTab.cols.zone", "Zone stockage")}</TableHead>
                        <TableHead>{t("storage.lotsTab.cols.status", "Statut")}</TableHead>
                        <TableHead>{t("storage.lotsTab.cols.entryDate", "Date entrée")}</TableHead>
                        {canMoveStock && <TableHead />}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredLots.slice(lotPage * LOT_PAGE_SIZE, (lotPage + 1) * LOT_PAGE_SIZE).map(lot => (
                        <TableRow key={lot.id} className="group">
                          <TableCell>
                            <button
                              type="button"
                              className="min-h-11 font-mono text-sm hover:underline"
                              title={t("storage.lotsTab.traceTitle", "Voir la traçabilité du lot")}
                              disabled={!lot.lot_internal}
                              onClick={() => setTraceLot(lot.lot_internal ?? "")}
                            >
                              {lot.lot_internal ?? "—"}
                            </button>
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">{lot.lot_supplier ?? "—"}</TableCell>
                          <TableCell className="text-xs">{lot.variety ?? "—"}</TableCell>
                          <TableCell className="text-end text-xs">{fmtNum(lot.quantity, ` ${lot.unit ?? "kg"}`)}</TableCell>
                          <TableCell>
                            {lot.storage_zone_code ? (
                              <span className="inline-flex items-center gap-1 rounded-lg border border-border/60 bg-muted/40 px-2 py-0.5 text-xs font-mono">
                                <MapPin className="h-3 w-3 text-muted-foreground" />
                                {lot.storage_zone_code}
                              </span>
                            ) : (
                              <span className="text-xs text-muted-foreground">—</span>
                            )}
                          </TableCell>
                          <TableCell>
                            <Badge className={cn("rounded-full text-xs", stockStatusCls[lot.stock_status ?? ""] ?? "border-slate-200 bg-slate-50 text-slate-600")}>
                              {lot.stock_status
                                ? t(`storage.lotsTab.statusShort.${lot.stock_status}`, stockStatusLabel[lot.stock_status] ?? lot.stock_status)
                                : "—"}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">{fmt(lot.created_at)}</TableCell>
                          {canMoveStock && (
                            <TableCell>
                              {lot.stock_status !== "STOCK_REJETE" && (
                                <Button variant="outline" size="sm" className="min-h-11 px-3" onClick={() => openAssignLot(lot)}>
                                  {lot.stock_status === "STOCK_LIBERE" ? <Truck className="me-1.5 h-3.5 w-3.5" /> : <ShieldAlert className="me-1.5 h-3.5 w-3.5" />}
                                  {lot.stock_status === "STOCK_LIBERE"
                                    ? (lot.storage_zone_code ? t("storage.lotsTab.actions.move", "Déplacer") : t("storage.lotsTab.actions.assign", "Affecter"))
                                    : t("storage.lotsTab.actions.isolate", "Isoler")}
                                </Button>
                              )}
                            </TableCell>
                          )}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
          {filteredLots.length > LOT_PAGE_SIZE && (
            <div className="flex items-center justify-end gap-2 text-sm text-muted-foreground">
              <span>{t("storage.lotsTab.pageRange", { from: lotPage * LOT_PAGE_SIZE + 1, to: Math.min((lotPage + 1) * LOT_PAGE_SIZE, filteredLots.length), total: filteredLots.length, defaultValue: `${lotPage * LOT_PAGE_SIZE + 1} à ${Math.min((lotPage + 1) * LOT_PAGE_SIZE, filteredLots.length)} sur ${filteredLots.length}` })}</span>
              <Button type="button" size="sm" variant="outline" className="min-h-11 px-3.5" disabled={lotPage === 0} onClick={() => setLotPage((page) => page - 1)}>{t("storage.lotsTab.prev", "Précédents")}</Button>
              <Button type="button" size="sm" variant="outline" className="min-h-11 px-3.5" disabled={(lotPage + 1) * LOT_PAGE_SIZE >= filteredLots.length} onClick={() => setLotPage((page) => page + 1)}>{t("storage.lotsTab.next", "Suivants")}</Button>
            </div>
          )}
        </TabsContent>

        {/* ════════════════════════════════════════════════
            TAB 3 — ZONES & EMPLACEMENTS
        ════════════════════════════════════════════════ */}
        <TabsContent value="zones">
          <div className="grid items-start gap-3 xl:grid-cols-[18rem_minmax(0,1fr)]">
            <nav aria-label="Zones de stockage" className="hidden max-h-[calc(100vh-4rem)] overflow-y-auto rounded-lg border bg-card xl:sticky xl:top-14 xl:block">
              <button
                type="button"
                aria-current={selectedZoneId === "all" ? "true" : undefined}
                className={cn("flex w-full items-center justify-between px-3 py-2 text-start text-sm hover:bg-muted/50", selectedZoneId === "all" && "bg-secondary font-medium")}
                onClick={() => setSelectedZoneId("all")}
              >
                Toutes les zones
                <span className="text-xs text-muted-foreground">{zones.length}</span>
              </button>
              {zoneGroups.map(group => (
                <div key={group.family}>
                  <h3 className="border-t bg-muted/40 px-3 py-1 text-xs font-medium text-muted-foreground">{group.label}</h3>
                  {group.zones.map(z => {
                    const pct = zoneOccupancy(z, zoneLoadsKg.get(z.code));
                    return (
                      <button
                        key={z.id}
                        type="button"
                        aria-current={selectedZoneId === z.id ? "true" : undefined}
                        className={cn("flex w-full items-center gap-2 border-t px-3 py-1.5 text-start hover:bg-muted/50 pointer-coarse:py-2.5", selectedZoneId === z.id && "bg-secondary")}
                        onClick={() => setSelectedZoneId(z.id)}
                      >
                        <span className={cn("w-12 shrink-0 font-mono text-sm", selectedZoneId === z.id && "font-semibold")}>{z.code}</span>
                        <OccupancyBar pct={pct} className="flex-1" />
                        <span className="w-11 shrink-0 text-end text-xs text-muted-foreground">{pct} %</span>
                        {(z.condition_status === "critical" || z.condition_status === "warning") && (
                          <AlertTriangle className={cn("h-3.5 w-3.5 shrink-0", z.condition_status === "critical" ? "text-red-700" : "text-amber-700")} aria-label={z.condition_status === "critical" ? "Critique" : "À surveiller"} />
                        )}
                      </button>
                    );
                  })}
                </div>
              ))}
            </nav>

            <div className="min-w-0 space-y-3">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <div className="xl:hidden">
                  <Select value={selectedZoneId} onValueChange={setSelectedZoneId}>
                    <SelectTrigger className="w-full sm:w-56" aria-label="Zone">
                      <SelectValue placeholder="Toutes les zones" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">Toutes les zones</SelectItem>
                      {zones.map(z => (
                        <SelectItem key={z.id} value={z.id}>{z.code} — {z.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="relative flex-1">
                  <Input
                    aria-label="Rechercher un emplacement ou un lot"
                    placeholder="Rechercher un emplacement, code lot…"
                    value={locationSearch}
                    onChange={e => setLocationSearch(e.target.value)}
                    className="ps-9"
                  />
                  <Eye className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                </div>
              </div>

              {selectedZone && (
                <section aria-labelledby="stock-zone-title" className="rounded-lg border bg-card p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 id="stock-zone-title" className="text-base">
                      <span className="font-mono">{selectedZone.code}</span> {selectedZone.name}
                    </h2>
                    <Badge className={cn("rounded-full text-xs", conditionCls(selectedZone.condition_status))}>
                      {selectedZone.condition_status === "critical" ? "Critique" : selectedZone.condition_status === "warning" ? "À surveiller" : "Normal"}
                    </Badge>
                  </div>
                  <dl className="mt-2 grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-4">
                    <div>
                      <dt className="text-xs text-muted-foreground">Type</dt>
                      <dd>{familyLabel[selectedZone.storage_family] ?? selectedZone.storage_family}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">Charge</dt>
                      <dd>{fmtNum(zoneLoadsKg.get(selectedZone.code) ?? selectedZone.current_load_kg, "")} / {fmtNum(selectedZone.capacity_kg, " kg")}</dd>
                      {(selectedZone.capacity_palettes ?? 0) > 0 && <dd className="text-xs text-muted-foreground">{fmtNum(selectedZone.current_load_palettes ?? 0)} / {fmtNum(selectedZone.capacity_palettes)} palettes</dd>}
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">Température</dt>
                      <dd>{selectedZone.current_temperature_c != null ? `${selectedZone.current_temperature_c} °C` : "Aucune lecture"}</dd>
                      {selectedZone.temperature_min != null && <dd className="text-xs text-muted-foreground">Consigne {selectedZone.temperature_min} à {selectedZone.temperature_max} °C</dd>}
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">Lots présents</dt>
                      <dd>{lotCountByZone.get(selectedZone.code) ?? 0}</dd>
                    </div>
                  </dl>
                  <OccupancyBar pct={zoneOccupancy(selectedZone, zoneLoadsKg.get(selectedZone.code))} className="mt-3" />
                  {selectedZone.condition_messages?.map(message => (
                    <p key={message} className="mt-2 text-xs text-amber-800">{message}</p>
                  ))}
                </section>
              )}

              <section aria-labelledby="stock-locations-title">
                <h2 id="stock-locations-title" className="pb-1 text-base">
                  Emplacements <span className="text-sm font-normal text-muted-foreground">({filteredLocations.length})</span>
                </h2>
                {filteredLocations.length === 0 ? (
                  <p className="rounded-lg border bg-card py-8 text-center text-sm text-muted-foreground">
                    {locationSearch ? "Aucun emplacement pour cette recherche" : "Aucun emplacement dans cette zone. Créez-en un dans Gestion."}
                  </p>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Code</TableHead>
                        {selectedZoneId === "all" && <TableHead>Zone</TableHead>}
                        <TableHead>Statut</TableHead>
                        <TableHead className="text-end">Occupation</TableHead>
                        <TableHead className="hidden sm:table-cell">Lots présents</TableHead>
                        <TableHead className="hidden md:table-cell">Temp. et humidité</TableHead>
                        <TableHead className="hidden xl:table-cell">Dernier mouvement</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredLocations.slice(0, LOCATION_ROW_LIMIT).map(loc => {
                        const pct = occupancy(loc.occupied_palettes, loc.capacity_palettes);
                        return (
                          <TableRow key={loc.id}>
                            <TableCell className="whitespace-nowrap py-1.5 font-mono text-sm">{loc.code}</TableCell>
                            {selectedZoneId === "all" && <TableCell className="py-1.5 text-sm text-muted-foreground">{loc.zone_code}</TableCell>}
                            <TableCell className="py-1.5">
                              <Badge className={cn("rounded-full text-xs", locationStatusCls(loc.location_status))}>
                                {locationStatusLabel[loc.location_status]}
                              </Badge>
                            </TableCell>
                            <TableCell className="py-1.5 text-end">
                              <div className="flex items-center justify-end gap-2">
                                <OccupancyBar pct={pct} className="w-16" />
                                <span className="w-11 text-end text-sm">{pct} %</span>
                              </div>
                            </TableCell>
                            <TableCell className="hidden py-1.5 text-sm text-muted-foreground sm:table-cell">
                              {loc.lot_ids_present?.length > 0
                                ? loc.lot_ids_present.slice(0, 2).join(", ") + (loc.lot_ids_present.length > 2 ? ` +${loc.lot_ids_present.length - 2}` : "")
                                : "—"}
                            </TableCell>
                            <TableCell className="hidden py-1.5 text-sm text-muted-foreground md:table-cell">
                              {loc.current_temperature_c != null ? `${loc.current_temperature_c} °C` : "—"}
                              {loc.current_humidity_percent != null ? ` · ${loc.current_humidity_percent} %` : ""}
                            </TableCell>
                            <TableCell className="hidden py-1.5 text-sm text-muted-foreground xl:table-cell">{fmt(loc.last_movement_at)}</TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                )}
                {filteredLocations.length > LOCATION_ROW_LIMIT && (
                  <p className="pt-2 text-xs text-muted-foreground">{LOCATION_ROW_LIMIT} premiers sur {filteredLocations.length}. Choisissez une zone ou précisez la recherche.</p>
                )}
              </section>
            </div>
          </div>
        </TabsContent>

        {/* ════════════════════════════════════════════════
            TAB 4 — MOUVEMENTS
        ════════════════════════════════════════════════ */}
        <TabsContent value="mouvements">
          <div className="grid gap-4 lg:grid-cols-[380px_1fr]">
            {/* Form */}
            {canMoveStock && (
              <Card className="h-fit border-border/60">
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <ArrowRightLeft className="h-4 w-4 text-primary" />
                    Enregistrer un mouvement
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-2">
                    <Label>Type de mouvement</Label>
                    <Select
                      value={mvtForm.movementType}
                      onValueChange={v => setMvtForm(f => ({ ...f, movementType: v as StorageMovementType }))}
                    >
                      <SelectTrigger className="h-11"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {Object.entries(storageMovementTypeLabels).map(([k, label]) => (
                          <SelectItem key={k} value={k}>{label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-2">
                    <Label>Code du lot <span className="text-destructive">*</span></Label>
                    <div className="flex gap-2">
                      <Input
                        placeholder={allowManualOverride ? "Scanner QR ou saisir code lot" : "Scanner le QR/SSCC du lot"}
                        className="h-11 font-mono"
                        value={mvtForm.lotCode}
                        readOnly={!allowManualOverride || Boolean(lotScanToken)}
                        onChange={e => setMvtForm(f => ({ ...f, lotCode: e.target.value }))}
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        className="h-11 w-11 shrink-0"
                        aria-label="Scanner le lot"
                        onClick={() => { setScannerTarget("movement"); setScannerOpen(true); }}
                      >
                        <QrCode className="h-5 w-5" />
                      </Button>
                    </div>
                    {lotScanToken && (
                      <p className="text-xs font-medium text-emerald-700">
                        Scan QR vérifié
                      </p>
                    )}
                  </div>

                  {allowManualOverride && !lotScanToken && (
                    <div className="space-y-1.5 rounded-lg border border-amber-200 bg-amber-50/70 p-3">
                      <Label htmlFor="mvt-override-reason" className="text-xs font-semibold text-amber-900">
                        Motif saisie manuelle sans scan (min. 5 car.)
                      </Label>
                      <Input
                        id="mvt-override-reason"
                        className="h-11 bg-background"
                        placeholder="Ex : Étiquette QR abîmée à l'entrée quai"
                        value={manualOverrideReason}
                        onChange={e => setManualOverrideReason(e.target.value)}
                      />
                    </div>
                  )}

                  <div className="space-y-2">
                    <Label>Emplacement source</Label>
                    <Select
                      value={mvtForm.sourceLocationId}
                      onValueChange={v => setMvtForm(f => ({
                        ...f,
                        sourceLocationId: v,
                        movementType: v === "none" && f.movementType === "TRANSFERT" ? "ENTREE_ZONE" : f.movementType,
                      }))}
                    >
                      <SelectTrigger className="h-11"><SelectValue placeholder="Sélectionner" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">Aucun (entrée externe)</SelectItem>
                        {allLocations.map(l => (
                          <SelectItem key={l.id} value={l.id}>
                            {l.zone_code ?? "—"} · {l.code} ({locationStatusLabel[l.location_status]})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-2">
                    <Label>Emplacement destination <span className="text-destructive">*</span></Label>
                    <Select
                      value={mvtForm.destinationLocationId}
                      onValueChange={v => {
                        const loc = allLocations.find(l => l.id === v);
                        const zone = zones.find(z => z.code === loc?.zone_code);
                        setMvtForm(f => ({ ...f, destinationLocationId: v, destinationZoneId: zone?.id ?? "none" }));
                      }}
                    >
                      <SelectTrigger className="h-11"><SelectValue placeholder="Sélectionner" /></SelectTrigger>
                      <SelectContent>
                        {allLocations.map(l => (
                          <SelectItem key={l.id} value={l.id} disabled={l.location_status === "blocked"}>
                            {l.zone_code ?? "—"} · {l.code} ({locationStatusLabel[l.location_status]})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-2">
                      <Label>Palettes</Label>
                      <Input
                        type="number"
                        inputMode="numeric"
                        min="1"
                        className="h-11 tabular-nums"
                        value={mvtForm.quantityPalettes}
                        onChange={e => setMvtForm(f => ({ ...f, quantityPalettes: e.target.value }))}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Quantité (kg)</Label>
                      <Input
                        type="number"
                        inputMode="decimal"
                        min="0"
                        step="0.1"
                        className="h-11 tabular-nums"
                        placeholder="Optionnel"
                        value={mvtForm.quantityKg}
                        onChange={e => setMvtForm(f => ({ ...f, quantityKg: e.target.value }))}
                      />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label>Motif</Label>
                    <Select
                      value={mvtForm.reason}
                      onValueChange={v => setMvtForm(f => ({ ...f, reason: v as StorageMovementReason }))}
                    >
                      <SelectTrigger className="h-11"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {Object.entries(storageMovementReasonLabels).map(([k, label]) => (
                          <SelectItem key={k} value={k}>{label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-2">
                    <Label>Notes</Label>
                    <Textarea
                      placeholder="Observations optionnelles…"
                      value={mvtForm.notes}
                      onChange={e => setMvtForm(f => ({ ...f, notes: e.target.value }))}
                      className="min-h-[72px] resize-none"
                    />
                  </div>

                  {!canSubmitMovement && (
                    <p className="text-xs text-muted-foreground">
                      {!lotScanToken && !canSubmitOverride
                        ? allowManualOverride
                          ? "Scannez le lot ou indiquez un motif de saisie manuelle (5 car. min.)."
                          : "Scannez le lot pour continuer. La saisie à la main n'est pas acceptée."
                        : "Choisissez l'emplacement de destination."}
                    </p>
                  )}
                  <Button
                    className="min-h-12 w-full font-semibold"
                    disabled={!canSubmitMovement || moveStock.isPending}
                    onClick={handleMovementSubmit}
                  >
                    {moveStock.isPending ? "Enregistrement…" : "Enregistrer le mouvement"}
                  </Button>
                </CardContent>
              </Card>
            )}

            {/* History */}
            <Card className="border-border/60">
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Activity className="h-4 w-4 text-primary" />
                  Journal des mouvements
                  <span className="ms-1 text-sm font-normal text-muted-foreground">({movements.length})</span>
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                {movements.length === 0 ? (
                  <div className="py-12 text-center text-sm text-muted-foreground">{movementsQuery.error ? "Mouvements indisponibles" : "Aucun mouvement"}</div>
                ) : (
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow className="hover:bg-transparent">
                          <TableHead>N°</TableHead>
                          <TableHead>Date</TableHead>
                          <TableHead>Type</TableHead>
                          <TableHead>Lot</TableHead>
                          <TableHead>Source</TableHead>
                          <TableHead>Destination</TableHead>
                          <TableHead className="text-end">Qté</TableHead>
                          <TableHead>Motif</TableHead>
                          <TableHead>Opérateur</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {movements.map(m => (
                          <TableRow key={m.id}>
                            <TableCell className="font-mono text-xs">{m.movement_number?.slice(-6) ?? "—"}</TableCell>
                            <TableCell className="text-xs text-muted-foreground">{fmt(m.movement_date)}</TableCell>
                            <TableCell>
                              <Badge className="rounded-full text-xs border-border/60 bg-muted/40 text-muted-foreground">
                                {storageMovementTypeLabels[m.movement_type as StorageMovementType] ?? m.movement_type}
                              </Badge>
                            </TableCell>
                            <TableCell className="font-mono text-xs">{m.lot_code ?? "—"}</TableCell>
                            <TableCell className="text-xs text-muted-foreground">{m.source_location_code ?? m.source_zone_code ?? "—"}</TableCell>
                            <TableCell className="text-xs text-muted-foreground">{m.destination_location_code ?? m.destination_zone_code ?? "—"}</TableCell>
                            <TableCell className="text-end text-xs">{fmtNum(m.quantity_palettes, " pal.")}</TableCell>
                            <TableCell className="text-xs text-muted-foreground">{storageMovementReasonLabels[m.movement_reason as StorageMovementReason] ?? m.reason ?? "—"}</TableCell>
                            <TableCell className="text-xs text-muted-foreground">{m.performed_by ?? "—"}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* ════════════════════════════════════════════════
            TAB 5 — CONDITIONS & MONITORING
        ════════════════════════════════════════════════ */}
        <TabsContent value="conditions">
          <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
            {/* Reading form */}
            {canManage && (
              <Card className="h-fit border-border/60">
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Thermometer className="h-4 w-4 text-primary" />
                    Saisir une lecture
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-2">
                    <Label>Zone <span className="text-destructive">*</span></Label>
                    <Select
                      value={readingForm.storageZoneId}
                      onValueChange={v => setReadingForm(f => ({ ...f, storageZoneId: v }))}
                    >
                      <SelectTrigger ><SelectValue placeholder="Sélectionner une zone" /></SelectTrigger>
                      <SelectContent>
                        {zones.map(z => <SelectItem key={z.id} value={z.id}>{z.code} — {z.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-2">
                      <Label>Température °C <span className="text-destructive">*</span></Label>
                      <Input
                        type="number"
                        step="0.1"
                        placeholder="ex: 18.5"
                        value={readingForm.temperatureC}
                        onChange={e => setReadingForm(f => ({ ...f, temperatureC: e.target.value }))}
                        
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Humidité %</Label>
                      <Input
                        type="number"
                        step="0.1"
                        placeholder="ex: 65"
                        value={readingForm.humidityPercent}
                        onChange={e => setReadingForm(f => ({ ...f, humidityPercent: e.target.value }))}
                        
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-2">
                      <Label>Gaz (ppm)</Label>
                      <Input
                        type="number"
                        placeholder="Optionnel"
                        value={readingForm.gasPpm}
                        onChange={e => setReadingForm(f => ({ ...f, gasPpm: e.target.value }))}
                        
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Réf. capteur</Label>
                      <Input
                        placeholder="SEN-001"
                        value={readingForm.sensorRef}
                        onChange={e => setReadingForm(f => ({ ...f, sensorRef: e.target.value }))}
                        
                      />
                    </div>
                  </div>
                  <Button
                    className="w-full "
                    disabled={!readingForm.storageZoneId || !readingForm.temperatureC || createReading.isPending}
                    onClick={handleReadingSubmit}
                  >
                    {createReading.isPending ? "Enregistrement…" : "Enregistrer la lecture"}
                  </Button>
                </CardContent>
              </Card>
            )}

            {/* Readings + door events */}
            <div className="space-y-4">
              <Card className="border-border/60">
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Thermometer className="h-4 w-4 text-primary" />
                    Historique des lectures
                    <span className="ms-1 text-sm font-normal text-muted-foreground">({readings.length})</span>
                  </CardTitle>
                </CardHeader>
                <CardContent className="p-0">
                  {readings.length === 0 ? (
                    <div className="py-10 text-center text-sm text-muted-foreground">Aucune lecture enregistrée</div>
                  ) : (
                    <div className="overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow className="hover:bg-transparent">
                            <TableHead>Date</TableHead>
                            <TableHead>Zone</TableHead>
                            <TableHead>Emplacement</TableHead>
                            <TableHead className="text-end">Temp °C</TableHead>
                            <TableHead className="text-end">Humidité %</TableHead>
                            <TableHead className="text-end">Gaz ppm</TableHead>
                            <TableHead>État</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {readings.slice(0, 60).map(r => (
                            <TableRow key={r.id}>
                              <TableCell className="text-xs text-muted-foreground">{fmt(r.reading_at)}</TableCell>
                              <TableCell className="font-mono text-xs">{r.zone_code ?? "—"}</TableCell>
                              <TableCell className="font-mono text-xs">{r.location_code ?? "—"}</TableCell>
                              <TableCell className="text-end text-xs font-semibold">{fmtNum(r.temperature_c, "°")}</TableCell>
                              <TableCell className="text-end text-xs">{fmtNum(r.humidity_percent, "%")}</TableCell>
                              <TableCell className="text-end text-xs">{fmtNum(r.gas_ppm)}</TableCell>
                              <TableCell>
                                <Badge className={cn("rounded-full text-xs", conditionCls(r.condition_status))}>
                                  {r.condition_status === "critical" ? "Critique" : r.condition_status === "warning" ? "Alerte" : "Normal"}
                                </Badge>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* Door events */}
              {doorEvents.length > 0 && (
                <Card className="border-border/60">
                  <CardHeader className="pb-2">
                    <CardTitle className="flex items-center gap-2 text-base">
                      <Activity className="h-4 w-4 text-primary" />
                      Événements portes
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="p-0">
                    <div className="divide-y divide-border/40">
                      {doorEvents.slice(0, 20).map(e => (
                        <div key={e.id} className="flex items-center gap-3 px-4 py-2.5">
                          <span className={cn(
                            "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold",
                            e.event_type === "OPEN"
                              ? "bg-amber-100 text-amber-700"
                              : "bg-emerald-100 text-emerald-700",
                          )}>
                            {e.event_type === "OPEN" ? "O" : "F"}
                          </span>
                          <span className="flex-1 text-xs font-medium text-foreground">
                            {e.event_type === "OPEN" ? "Ouverture" : "Fermeture"}
                            <span className="ms-2 font-normal text-muted-foreground">· {e.zone_code ?? "—"}</span>
                          </span>
                          <span className="text-xs text-muted-foreground">{fmt(e.event_at)}</span>
                        </div>
                      ))}
                    </div>
                  </CardContent>
                </Card>
              )}
            </div>
          </div>
        </TabsContent>

        {/* ════════════════════════════════════════════════
            TAB 6 — GESTION (zones + emplacements CRUD)
        ════════════════════════════════════════════════ */}
        {canManageZones && (
          <TabsContent value="gestion" className="space-y-4">

            {/* ── Zones ── */}
            <Card className="border-border/60">
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Warehouse className="h-4 w-4 text-primary" />
                    Zones de stockage
                    <span className="text-sm font-normal text-muted-foreground">({zones.length})</span>
                  </CardTitle>
                  <Button size="sm" className="gap-1.5 " onClick={openZoneCreate}>
                    <Plus className="h-4 w-4" />
                    Nouvelle zone
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="p-0">
                {zones.length === 0 ? (
                  <div className="py-12 text-center">
                    <Warehouse className="mx-auto mb-3 h-10 w-10 text-muted-foreground" />
                    <p className="text-sm text-muted-foreground">{zonesKnown ? "Aucune zone configurée" : "Zones indisponibles"}</p>
                    <Button size="sm" className="mt-3 " onClick={openZoneCreate}>
                      <Plus className="me-1.5 h-4 w-4" />
                      Créer la première zone
                    </Button>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow className="hover:bg-transparent">
                          <TableHead>Code</TableHead>
                          <TableHead>Nom</TableHead>
                          <TableHead>Famille</TableHead>
                          <TableHead className="text-end">Cap. kg</TableHead>
                          <TableHead className="text-end">Cap. palettes</TableHead>
                          <TableHead className="text-end">Lots</TableHead>
                          <TableHead>Temp. consigne</TableHead>
                          <TableHead>Actif</TableHead>
                          <TableHead />
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {zones.map(z => (
                          <TableRow key={z.id} className="group">
                            <TableCell className="font-mono text-xs font-bold">{z.code}</TableCell>
                            <TableCell className="text-sm">{z.name}</TableCell>
                            <TableCell>
                              <span className="inline-flex items-center gap-1 rounded-lg border border-border/60 bg-muted/40 px-2 py-0.5 text-xs">
                                {zoneIcon(z)}
                                {familyLabel[z.storage_family ?? ""] ?? z.storage_family}
                              </span>
                            </TableCell>
                            <TableCell className="text-end text-xs">{fmtNum(z.capacity_kg, " kg")}</TableCell>
                            <TableCell className="text-end text-xs">{z.capacity_palettes ? fmtNum(z.capacity_palettes, " pal.") : "—"}</TableCell>
                            <TableCell className="text-end text-xs">
                              {(lotCountByZone.get(z.code) ?? 0) > 0
                                ? <span className="font-semibold text-foreground">{lotCountByZone.get(z.code)}</span>
                                : <span className="text-muted-foreground">—</span>}
                            </TableCell>
                            <TableCell className="text-xs text-muted-foreground">
                              {z.temperature_min != null ? `${z.temperature_min}–${z.temperature_max}°C` : "—"}
                            </TableCell>
                            <TableCell className="text-sm text-muted-foreground">{z.is_active ? "Oui" : "Non"}</TableCell>
                            <TableCell>
                              <div className="flex items-center gap-1">
                                <Button
                                  variant="ghost" size="icon"
                                  className="h-11 w-11"
                                  aria-label={`Modifier la zone ${z.code}`}
                                  onClick={() => openZoneEdit(z)}
                                >
                                  <Pencil className="h-4 w-4" />
                                </Button>
                                <Button
                                  variant="ghost" size="icon"
                                  className="h-11 w-11 text-destructive hover:bg-destructive/10"
                                  aria-label={`Supprimer la zone ${z.code}`}
                                  onClick={() => setDeleteZoneConfirm(z)}
                                >
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              </div>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* ── Emplacements ── */}
            <Card className="border-border/60">
              <CardHeader className="pb-3">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <MapPin className="h-4 w-4 text-primary" />
                    Emplacements
                    <span className="text-sm font-normal text-muted-foreground">
                      ({mgmtZoneFilter === "all" ? allLocations.length : allLocations.filter(l => l.storage_zone_id === mgmtZoneFilter).length})
                    </span>
                  </CardTitle>
                  <div className="flex items-center gap-2">
                    <Select value={mgmtZoneFilter} onValueChange={setMgmtZoneFilter}>
                      <SelectTrigger className="h-11 w-44">
                        <SelectValue placeholder="Toutes les zones" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">Toutes les zones</SelectItem>
                        {zones.map(z => <SelectItem key={z.id} value={z.id}>{z.code}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    <Button size="sm" className="min-h-11 gap-1.5 px-3.5" onClick={openLocCreate}>
                      <Plus className="h-4 w-4" />
                      Nouvel emplacement
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="p-0">
                {(() => {
                  const locs = mgmtZoneFilter === "all"
                    ? allLocations
                    : allLocations.filter(l => l.storage_zone_id === mgmtZoneFilter);
                  return locs.length === 0 ? (
                    <div className="py-12 text-center">
                      <MapPin className="mx-auto mb-3 h-10 w-10 text-muted-foreground" />
                      <p className="text-sm text-muted-foreground">Aucun emplacement</p>
                      <Button size="sm" className="mt-3 min-h-11 px-4" onClick={openLocCreate}>
                        <Plus className="me-1.5 h-4 w-4" />
                        Ajouter un emplacement
                      </Button>
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow className="hover:bg-transparent">
                            <TableHead>Code</TableHead>
                            <TableHead>Nom</TableHead>
                            <TableHead>Zone</TableHead>
                            <TableHead className="text-end">Cap. palettes</TableHead>
                            <TableHead className="text-end">Cap. kg</TableHead>
                            <TableHead>Statut</TableHead>
                            <TableHead>Actif</TableHead>
                            <TableHead />
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {locs.map(l => (
                            <TableRow key={l.id} className="group">
                              <TableCell className="font-mono text-xs font-bold">{l.code}</TableCell>
                              <TableCell className="text-sm">{l.name}</TableCell>
                              <TableCell className="text-xs text-muted-foreground">{l.zone_code ?? "—"}</TableCell>
                              <TableCell className="text-end text-xs">{fmtNum(l.capacity_palettes, " pal.")}</TableCell>
                              <TableCell className="text-end text-xs">{l.capacity_kg ? fmtNum(l.capacity_kg, " kg") : "—"}</TableCell>
                              <TableCell>
                                <Badge className={cn("rounded-full text-xs", locationStatusCls(l.location_status))}>
                                  {locationStatusLabel[l.location_status]}
                                </Badge>
                              </TableCell>
                              <TableCell className="text-sm text-muted-foreground">{l.is_active ? "Oui" : "Non"}</TableCell>
                              <TableCell>
                                <div className="flex items-center gap-1">
                                  <Button
                                    variant="ghost" size="icon"
                                    className="h-11 w-11"
                                    aria-label={`Modifier l'emplacement ${l.code}`}
                                    onClick={() => openLocEdit(l)}
                                  >
                                    <Pencil className="h-4 w-4" />
                                  </Button>
                                  <Button
                                    variant="ghost" size="icon"
                                    className="h-11 w-11 text-destructive hover:bg-destructive/10"
                                    aria-label={`Supprimer l'emplacement ${l.code}`}
                                    onClick={() => setDeleteLocConfirm(l)}
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </Button>
                                </div>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  );
                })()}
              </CardContent>
            </Card>
          </TabsContent>
        )}
      </Tabs>
      </DataState>

      {/* ── Assign lot dialog ── */}
      <Dialog open={!!assignLot} onOpenChange={open => { if (!open) { setAssignLot(null); setAssignZone(""); setAssignScanToken(""); } }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Truck className="h-5 w-5 text-primary" />
              Affecter le lot à une zone
            </DialogTitle>
          </DialogHeader>
          {assignLot && (
            <div className="space-y-4">
              <div className="rounded-lg border border-border/60 bg-muted/30 p-3 text-sm">
                <p className="font-mono font-semibold text-foreground">{assignLot.lot_internal ?? assignLot.id}</p>
                <p className="text-muted-foreground">{assignLot.variety ?? "—"} · {fmtNum(assignLot.quantity, ` ${assignLot.unit ?? "kg"}`)}</p>
              </div>
              {assignLot.stock_status !== "STOCK_LIBERE" && (
                <p className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-sm text-amber-800">
                  Ce lot reste bloqué : cette affectation ne le libère pas. Seules les zones de quarantaine sont proposées.
                </p>
              )}
              <div className="space-y-2">
                <Label>Zone de stockage <span className="text-destructive">*</span></Label>
                <Select value={assignZone} onValueChange={setAssignZone}>
                  <SelectTrigger className="h-11" aria-label="Zone de stockage"><SelectValue placeholder="Choisir une zone" /></SelectTrigger>
                  <SelectContent>
                    {zones.filter(z => z.is_active !== false && checkLotStorageAllowed({ lotStockStatus: assignLot.stock_status ?? "", receptionStatus: assignLot.reception_status ?? "VALIDE", targetZoneCode: z.code }).allowed).map(z => (
                      <SelectItem key={z.id} value={z.code}>
                        {z.code} — {familyLabel[z.storage_family] ?? z.storage_family}
                        {z.current_load_palettes != null && ` (${zoneOccupancy(z, zoneLoadsKg.get(z.code))}% occupé)`}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/20 px-3 py-2">
                <span className="text-xs text-muted-foreground">
                  {assignScanToken ? "Preuve QR vérifiée" : "Scan QR du lot (si contrôle scan actif)"}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="min-h-10 gap-1.5"
                  onClick={() => { setScannerTarget("assign"); setScannerOpen(true); }}
                >
                  <QrCode className="h-4 w-4" />
                  {assignScanToken ? "Rescanner" : "Scanner QR"}
                </Button>
              </div>
              <div className="space-y-2">
                <Label>Notes</Label>
                <Input
                  className="h-11"
                  placeholder="Optionnel"
                  value={assignNotes}
                  onChange={e => setAssignNotes(e.target.value)}
                />
              </div>
            </div>
          )}
          <DialogFooter className="gap-2">
            <Button variant="outline" className="min-h-11" onClick={() => { setAssignLot(null); setAssignZone(""); setAssignScanToken(""); }}>
              Annuler
            </Button>
            <Button
              className="min-h-11 font-semibold"
              disabled={!assignZone || moveLot.isPending}
              onClick={handleAssign}
            >
              {moveLot.isPending ? "Affectation…" : "Confirmer l'affectation"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── QR scanner ── */}
      <QrScannerDialog
        open={scannerOpen}
        onOpenChange={setScannerOpen}
        onDetected={async v => {
          try {
            const resolved = await scanApi.resolve(v);
            const code = String(
              resolved.stockLot?.lot_number
              || resolved.stockLot?.source_lot_internal
              || normalizeQr(v),
            );
            if (scannerTarget === "assign") {
              setAssignScanToken(resolved.scanToken);
              setScannerOpen(false);
              toast.success(`Scan vérifié : ${code}`);
              return;
            }

            const srcLocationId =
              resolved.stockLot?.storage_location_id && allLocations.some(l => l.id === String(resolved.stockLot?.storage_location_id))
                ? String(resolved.stockLot.storage_location_id)
                : "none";
            const detectedVariety = resolved.stockLot?.variety ? String(resolved.stockLot.variety) : "";
            const detectedQty = resolved.stockLot?.current_quantity != null ? String(resolved.stockLot.current_quantity) : "";

            setMvtForm(f => ({
              ...f,
              lotCode: code,
              sourceLocationId: srcLocationId,
              movementType: srcLocationId !== "none" ? "TRANSFERT" : "ENTREE_ZONE",
              variety: detectedVariety || f.variety,
              quantityKg: detectedQty || f.quantityKg,
            }));
            setLotScanToken(resolved.scanToken);
            setManualOverrideReason("");
            setScannerOpen(false);
            toast.success(`Lot scanné : ${code}`);

            try {
              const suggestion = await suggestLocation.mutateAsync({
                variety: detectedVariety || undefined,
                lotIsBio: Boolean(resolved.stockLot?.is_bio),
                quantityPalettes: 1,
              });
              if (suggestion?.suggestion?.id) {
                setMvtForm(f => (
                  f.destinationLocationId
                    ? f
                    : {
                        ...f,
                        destinationLocationId: suggestion.suggestion!.id,
                        destinationZoneId: suggestion.zone?.id ?? "none",
                      }
                ));
              }
            } catch {
              // Location suggestion is helpful guidance, never a blocker.
            }
          } catch (error) {
            toast.error(error instanceof Error ? error.message : "Scan invalide");
          }
        }}
      />

      {/* ── Zone form dialog ── */}
      <Dialog open={zoneDialog.open} onOpenChange={open => !open && setZoneDialog({ open: false, editing: null })}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Warehouse className="h-5 w-5 text-primary" />
              {zoneDialog.editing ? "Modifier la zone" : "Nouvelle zone de stockage"}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-1">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>Code <span className="text-destructive">*</span></Label>
                <Input
                  placeholder="BRT-01"
                  value={zoneForm.code}
                  onChange={e => setZoneForm(f => ({ ...f, code: e.target.value }))}
                  className="uppercase"
                />
              </div>
              <div className="space-y-2">
                <Label>Famille <span className="text-destructive">*</span></Label>
                <Select value={zoneForm.storage_family} onValueChange={v => setZoneForm(f => ({ ...f, storage_family: v }))}>
                  <SelectTrigger ><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {Object.entries(familyLabel).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-2">
              <Label>Nom <span className="text-destructive">*</span></Label>
              <Input
                placeholder="Zone stockage brut n°1"
                value={zoneForm.name}
                onChange={e => setZoneForm(f => ({ ...f, name: e.target.value }))}
                
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>Capacité (kg) <span className="text-destructive">*</span></Label>
                <Input type="number" placeholder="50000" value={zoneForm.capacity_kg} onChange={e => setZoneForm(f => ({ ...f, capacity_kg: e.target.value }))}  />
              </div>
              <div className="space-y-2">
                <Label>Capacité (palettes)</Label>
                <Input type="number" placeholder="Optionnel" value={zoneForm.capacity_palettes} onChange={e => setZoneForm(f => ({ ...f, capacity_palettes: e.target.value }))}  />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>Temp. min (°C)</Label>
                <Input type="number" step="0.1" placeholder="ex: 2" value={zoneForm.temperature_min} onChange={e => setZoneForm(f => ({ ...f, temperature_min: e.target.value }))}  />
              </div>
              <div className="space-y-2">
                <Label>Temp. max (°C)</Label>
                <Input type="number" step="0.1" placeholder="ex: 8" value={zoneForm.temperature_max} onChange={e => setZoneForm(f => ({ ...f, temperature_max: e.target.value }))}  />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>Humidité min (%)</Label>
                <Input type="number" step="0.1" placeholder="ex: 60" value={zoneForm.humidity_min} onChange={e => setZoneForm(f => ({ ...f, humidity_min: e.target.value }))}  />
              </div>
              <div className="space-y-2">
                <Label>Humidité max (%)</Label>
                <Input type="number" step="0.1" placeholder="ex: 80" value={zoneForm.humidity_max} onChange={e => setZoneForm(f => ({ ...f, humidity_max: e.target.value }))}  />
              </div>
            </div>
            <div className="space-y-2">
              <Label>Notes</Label>
              <Textarea placeholder="Observations optionnelles…" value={zoneForm.notes} onChange={e => setZoneForm(f => ({ ...f, notes: e.target.value }))} className="min-h-[60px] resize-none " />
            </div>
            <div className="flex items-center justify-between border border-border/60 bg-muted/30 px-4 py-3">
              <div>
                <p className="text-sm font-medium">Zone active</p>
                <p className="text-xs text-muted-foreground">Désactiver pour masquer sans supprimer</p>
              </div>
              <Switch checked={zoneForm.is_active} onCheckedChange={v => setZoneForm(f => ({ ...f, is_active: v }))} />
            </div>
            <div className="flex items-center justify-between border border-border/60 bg-muted/30 px-4 py-3">
              <div>
                <p className="text-sm font-medium">Bio uniquement</p>
                <p className="text-xs text-muted-foreground">Réserve cette zone aux lots certifiés bio</p>
              </div>
              <Switch checked={zoneForm.is_bio_only} onCheckedChange={v => setZoneForm(f => ({ ...f, is_bio_only: v }))} />
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline"  onClick={() => setZoneDialog({ open: false, editing: null })}>
              Annuler
            </Button>
            <Button
              
              disabled={!zoneForm.code || !zoneForm.name || !zoneForm.capacity_kg || createZone.isPending || updateZone.isPending}
              onClick={handleZoneSubmit}
            >
              {(createZone.isPending || updateZone.isPending) ? "Enregistrement…" : zoneDialog.editing ? "Enregistrer" : "Créer la zone"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Zone delete confirm ── */}
      <Dialog open={!!deleteZoneConfirm} onOpenChange={open => !open && setDeleteZoneConfirm(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <Trash2 className="h-5 w-5" />
              Supprimer la zone
            </DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Êtes-vous sûr de vouloir supprimer la zone{" "}
            <span className="font-semibold text-foreground">{deleteZoneConfirm?.code}</span> ?
            Cette action est irréversible et supprimera également ses emplacements.
          </p>
          <DialogFooter className="gap-2">
            <Button variant="outline"  onClick={() => setDeleteZoneConfirm(null)}>
              Annuler
            </Button>
            <Button
              variant="destructive"
              
              disabled={deleteZone.isPending}
              onClick={async () => {
                if (!deleteZoneConfirm) return;
                await deleteZone.mutateAsync(deleteZoneConfirm.id);
                setDeleteZoneConfirm(null);
              }}
            >
              {deleteZone.isPending ? "Suppression…" : "Supprimer"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Location form dialog ── */}
      <Dialog open={locDialog.open} onOpenChange={open => !open && setLocDialog({ open: false, editing: null })}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <MapPin className="h-5 w-5 text-primary" />
              {locDialog.editing ? "Modifier l'emplacement" : "Nouvel emplacement"}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-1">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>Code <span className="text-destructive">*</span></Label>
                <Input
                  placeholder="BRT-01-A"
                  value={locForm.code}
                  onChange={e => setLocForm(f => ({ ...f, code: e.target.value }))}
                  className="uppercase"
                />
              </div>
              <div className="space-y-2">
                <Label>Zone <span className="text-destructive">*</span></Label>
                <Select value={locForm.storage_zone_id} onValueChange={v => setLocForm(f => ({ ...f, storage_zone_id: v }))}>
                  <SelectTrigger ><SelectValue placeholder="Choisir" /></SelectTrigger>
                  <SelectContent>
                    {zones.map(z => <SelectItem key={z.id} value={z.id}>{z.code} — {z.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-2">
              <Label>Nom <span className="text-destructive">*</span></Label>
              <Input
                placeholder="Emplacement A nord"
                value={locForm.name}
                onChange={e => setLocForm(f => ({ ...f, name: e.target.value }))}
                
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>Capacité palettes <span className="text-destructive">*</span></Label>
                <Input type="number" min="1" placeholder="ex: 10" value={locForm.capacity_palettes} onChange={e => setLocForm(f => ({ ...f, capacity_palettes: e.target.value }))}  />
              </div>
              <div className="space-y-2">
                <Label>Capacité (kg)</Label>
                <Input type="number" placeholder="Optionnel" value={locForm.capacity_kg} onChange={e => setLocForm(f => ({ ...f, capacity_kg: e.target.value }))}  />
              </div>
            </div>
            <div className="flex items-center justify-between border border-border/60 bg-muted/30 px-4 py-3">
              <div>
                <p className="text-sm font-medium">Emplacement actif</p>
                <p className="text-xs text-muted-foreground">Désactiver pour le mettre hors service</p>
              </div>
              <Switch checked={locForm.is_active} onCheckedChange={v => setLocForm(f => ({ ...f, is_active: v }))} />
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline"  onClick={() => setLocDialog({ open: false, editing: null })}>
              Annuler
            </Button>
            <Button
              
              disabled={!locForm.code || !locForm.name || !locForm.storage_zone_id || !locForm.capacity_palettes || createLocation.isPending || updateLocation.isPending}
              onClick={handleLocSubmit}
            >
              {(createLocation.isPending || updateLocation.isPending) ? "Enregistrement…" : locDialog.editing ? "Enregistrer" : "Créer l'emplacement"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Location delete confirm ── */}
      <Dialog open={!!deleteLocConfirm} onOpenChange={open => !open && setDeleteLocConfirm(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <Trash2 className="h-5 w-5" />
              Supprimer l'emplacement
            </DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Supprimer l'emplacement{" "}
            <span className="font-semibold text-foreground">{deleteLocConfirm?.code}</span> ?
            Cette action est irréversible.
          </p>
          <DialogFooter className="gap-2">
            <Button variant="outline"  onClick={() => setDeleteLocConfirm(null)}>
              Annuler
            </Button>
            <Button
              variant="destructive"
              
              disabled={deleteLocation.isPending}
              onClick={async () => {
                if (!deleteLocConfirm) return;
                await deleteLocation.mutateAsync(deleteLocConfirm.id);
                setDeleteLocConfirm(null);
              }}
            >
              {deleteLocation.isPending ? "Suppression…" : "Supprimer"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
