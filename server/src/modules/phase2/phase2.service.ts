import { Injectable } from "@nestjs/common";

import { badRequest, notFound } from "../../core/app-error.js";
import { prepareInsertDocument } from "../../db/defaults.js";
import { getCollectionModel, sanitizeDocument } from "../../db/dynamic-model.js";
import { buildLotTraceabilityDossier } from "./traceability-dossier.js";
import { buildGenealogyFromDossier } from "./genealogy-builder.js";
import { lotLifecycleService } from "../trust/lot-lifecycle.service.js";
import { lotLedgerService } from "../trust/lot-ledger.service.js";
import { ccpGateMode, evaluateFumigationCcp } from "../trust/ccp-evidence.js";
import { assertSignaturePin } from "../auth/numeric-signature.js";
import {
  assertMassBalanceClosed,
  loadConfiguredMassBalanceTolerancePct,
} from "../trust/mass-balance.js";
import { allocateCostByWeight, absorbStandardCosts } from "../costing/cost-allocation.js";
import { loadCostingRates } from "../costing/costing-rates.js";
import { emitNotification } from "../notifications/notification-emitter.js";
import { SettlementService } from "../settlement/settlement.service.js";
import { consumeStockLotKg, creditStockLotKg } from "../stock/stock-quantity.js";
import { isAtomicTransaction, runInTransaction } from "../../db/transaction.js";
import { applyCleaningStock, manufacturingInput, money, stockUnitCost } from "../stock/manufacturing-stock.js";

const pushNotif = (arr: NotificationRow[], row: NotificationRow | null) => {
  if (row) arr.push(row);
};

type FumigationChamber = "FU-01" | "FU-02";
type FumigationProtocol = "FUM-PH3-72" | "FUM-CO2-96" | "FUM-THERM-04";
type FumigationCycleStatus =
  | "PREPARATION"
  | "CHARGEMENT"
  | "EN_COURS"
  | "VENTILATION"
  | "VALIDATION"
  | "TERMINE"
  | "INTERROMPU"
  | "ECHEC";

type CleaningProgram = "A" | "B" | "C" | "D";
type WasteCategory = "ORGANIQUE" | "INERTE" | "MAUVAISES_DATTES";
type CleaningCycleStatus = "EN_COURS" | "TERMINE" | "INCIDENT";

type HydrationProgram = "HYD-LONG" | "HYD-COURT" | "SKIP" | "SEC-COURT" | "SEC-LONG";
type HydrationChamber = "HY-01" | "HY-02" | "HY-03";
type HydrationConformity = "VERT" | "JAUNE" | "ROUGE";
type HydrationCycleStatus = "EN_COURS" | "TERMINE" | "NON_CONFORME";
type HydrationNonConformityAction = "REFAIRE" | "ACCEPTER" | "REJETER";

type TriageLine = "L1" | "L2" | "L3" | "L4";
type TapeSpeed = "LENT" | "STANDARD" | "RAPIDE";
type TriageSessionStatus = "EN_COURS" | "PAUSE" | "TERMINE" | "INCIDENT";
type TriageGrade = "EXTRA" | "CATEGORIE_I" | "CATEGORIE_II" | "REJETE";
type SubLotDestination =
  | "CONDITIONNEMENT_PREMIUM"
  | "CONDITIONNEMENT_STANDARD"
  | "TRANSFORMATION"
  | "DESTRUCTION";

type Phase2LotRef = {
  reception_id: string;
  lot_number: string;
  variety: string | null;
  weight_kg: number;
  is_bio: boolean;
};

type AvailableLotRow = Record<string, unknown> & {
  id?: string;
  reception_number?: string | null;
  variety?: string | null;
  quantity_total?: number | null;
  unit?: string | null;
  status?: string | null;
  qc_grade?: string | null;
  storage_zone_code?: string | null;
  actual_arrival_date?: string | null;
  is_bio?: boolean | null;
  supplier_id?: string | null;
  supplier_name_snapshot?: string | null;
};

type SupplierRow = Record<string, unknown> & {
  id?: string;
  name?: string | null;
};

type ReceptionRow = Record<string, unknown> & {
  id?: string;
  reception_number?: string | null;
  status?: string | null;
  variety?: string | null;
  quantity_total?: number | null;
  unit?: string | null;
  actual_arrival_date?: string | null;
  qc_grade?: string | null;
  supplier_id?: string | null;
  supplier_name_snapshot?: string | null;
};

type FumigationCycleRow = Record<string, unknown> & {
  id?: string;
  cycle_number?: string | null;
  chamber?: FumigationChamber | null;
  protocol?: FumigationProtocol | null;
  status?: FumigationCycleStatus | null;
  lot_refs?: Phase2LotRef[] | null;
  total_weight_kg?: number | null;
  fill_rate_percent?: number | null;
  has_bio_lots?: boolean | null;
  dose_calculated_g?: number | null;
  dose_applied_g?: number | null;
  dose_variance_percent?: number | null;
  product_lot_number?: string | null;
  product_expiry_date?: string | null;
  photo_disposition_urls?: string[] | null;
  t0_start?: string | null;
  t_end_real?: string | null;
  duration_minutes?: number | null;
  minimum_duration_minutes?: number | null;
  duration_compliant?: boolean | null;
  parameters_compliant?: boolean | null;
  residual_concentration_ppm?: number | null;
  residual_tlv_compliant?: boolean | null;
  operator_id?: string | null;
  operator_name?: string | null;
  operator_signed_at?: string | null;
  quality_inspector_id?: string | null;
  quality_inspector_name?: string | null;
  quality_signed_at?: string | null;
  certificate_pdf_url?: string | null;
  certificate_generated_at?: string | null;
  created_by?: string | null;
  created_at?: string | null;
};

type FumigationSensorReadingRow = Record<string, unknown> & {
  id?: string;
  cycle_id?: string | null;
  read_at?: string | null;
  concentration_avg_gm3?: number | null;
  external_leak_ppm?: number | null;
  door_locked?: boolean | null;
  created_by?: string | null;
  source?: string | null;
  signature_verified?: boolean | null;
};

type CleaningCycleRow = Record<string, unknown> & {
  id?: string;
  cycle_number?: string | null;
  reception_id?: string | null;
  lot_number?: string | null;
  variety?: string | null;
  status?: CleaningCycleStatus | null;
  program?: CleaningProgram | null;
  yield_percent?: number | null;
  created_at?: string | null;
};

type HydrationCycleRow = Record<string, unknown> & {
  id?: string;
  cycle_number?: string | null;
  chamber?: HydrationChamber | null;
  lot_refs?: Phase2LotRef[] | null;
  status?: HydrationCycleStatus | null;
  humidity_in_percent?: number | null;
  humidity_out_avg?: number | null;
  conformity?: HydrationConformity | null;
  program_suggested?: HydrationProgram | null;
  program_applied?: HydrationProgram | null;
  additional_cycle_count?: number | null;
};

type TriageSessionRow = Record<string, unknown> & {
  id?: string;
  session_number?: string | null;
  line?: TriageLine | null;
  parent_reception_id?: string | null;
  parent_lot_number?: string | null;
  variety?: string | null;
  parent_weight_kg?: number | null;
  status?: TriageSessionStatus | null;
  worker_count?: number | null;
  worker_ids?: string[] | null;
  chef_ligne?: string | null;
  tape_speed?: TapeSpeed | null;
  weight_extra_kg?: number | null;
  weight_cat1_kg?: number | null;
  weight_cat2_kg?: number | null;
  weight_reject_kg?: number | null;
  total_sorted_kg?: number | null;
  extra_percent?: number | null;
  cat1_percent?: number | null;
  cat2_percent?: number | null;
  reject_percent?: number | null;
  yield_kg_per_hour?: number | null;
  quality_score_percent?: number | null;
  started_at?: string | null;
  duration_minutes?: number | null;
  created_by?: string | null;
};

type TriageQualityCheckRow = Record<string, unknown> & {
  id?: string;
  session_id?: string | null;
  checked_at?: string | null;
  inspector_name?: string | null;
  sample_weight_kg?: number | null;
  extra_error_count?: number | null;
  cat1_error_count?: number | null;
  cat2_error_count?: number | null;
  reject_error_count?: number | null;
  error_rate_percent?: number | null;
  notes?: string | null;
};

type TriageSubLotRow = Record<string, unknown> & {
  id?: string;
  session_id?: string | null;
  parent_reception_id?: string | null;
  parent_lot_number?: string | null;
  grade?: TriageGrade | null;
  lot_number?: string | null;
  weight_kg?: number | null;
  percent_of_parent?: number | null;
  destination?: SubLotDestination | null;
};

type NotificationRow = Record<string, unknown> & {
  id?: string;
  notification_type?: string | null;
  type?: string | null;
};

const Receptions = () => getCollectionModel("receptions_v2");
const Suppliers = () => getCollectionModel("suppliers");
const FumigationCycles = () => getCollectionModel("fumigation_cycles");
const FumigationSensorReadings = () => getCollectionModel("fumigation_sensor_readings");
const CleaningCycles = () => getCollectionModel("cleaning_cycles");
const HydrationCycles = () => getCollectionModel("hydration_cycles");
const TriageSessions = () => getCollectionModel("triage_sessions");
const TriageQualityChecks = () => getCollectionModel("triage_quality_checks");
const TriageSublots = () => getCollectionModel("triage_sublots");
const StockLots = () => getCollectionModel("stock_lots");
const StockMovements = () => getCollectionModel("stock_movements");
const Notifications = () => getCollectionModel("system_notifications");

const ELIGIBLE_PHASE2_RECEPTION_STATUSES = ["LIBERE", "VALIDE", "ACCEPTE", "EN_ATTENTE_TRAITEMENT"];

const SUBLOT_SUFFIX: Record<TriageGrade, string> = {
  EXTRA: "-EX",
  CATEGORIE_I: "-C1",
  CATEGORIE_II: "-C2",
  REJETE: "-RJ",
};

const SUBLOT_DESTINATION: Record<TriageGrade, SubLotDestination> = {
  EXTRA: "CONDITIONNEMENT_PREMIUM",
  CATEGORIE_I: "CONDITIONNEMENT_STANDARD",
  CATEGORIE_II: "TRANSFORMATION",
  REJETE: "DESTRUCTION",
};

const PHASE2_ALERT_CODES = [
  "AL-FUM-01",
  "AL-FUM-02",
  "AL-FUM-03",
  "AL-FUM-04",
  "AL-FUM-05",
  "AL-FUM-06",
  "AL-FUM-07",
  "AL-NET-01",
  "AL-NET-02",
  "AL-NET-03",
  "AL-HYD-01",
  "AL-HYD-02",
  "AL-TRI-01",
  "AL-TRI-02",
  "AL-TRI-03",
  "AL-GLB-01",
  "AL-GLB-02",
  "AL-GLB-03",
  "AL-PKG-01",
  "AL-PKG-02",
  "AL-PKG-05",
] as const;

const FUMIGATION_PROTOCOL_CONFIG: Record<
  FumigationProtocol,
  {
    min_duration_min: number;
    allows_bio: boolean;
  }
> = {
  "FUM-PH3-72": {
    min_duration_min: 4320,
    allows_bio: false,
  },
  "FUM-CO2-96": {
    min_duration_min: 5760,
    allows_bio: true,
  },
  "FUM-THERM-04": {
    min_duration_min: 240,
    allows_bio: true,
  },
};

const nowIso = () => new Date().toISOString();
const todayIsoDate = () => nowIso().slice(0, 10);
const todayCompact = () => todayIsoDate().replace(/-/g, "");

const readNumber = (value: unknown, fallback = 0) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const readNullableNumber = (value: unknown) => {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const readString = (...values: unknown[]) => {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }
  return "";
};

const cleanPatch = (patch: Record<string, unknown>, blocked: string[] = []) => {
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch || {})) {
    if (value === undefined) continue;
    if (blocked.includes(key)) continue;
    next[key] = value;
  }
  return next;
};

const round1 = (value: number) => Math.round(value * 10) / 10;
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const suggestHydrationProgram = (humidityPercent: number): HydrationProgram => {
  if (humidityPercent < 18) return "HYD-LONG";
  if (humidityPercent < 20) return "HYD-COURT";
  if (humidityPercent <= 26) return "SKIP";
  if (humidityPercent <= 28) return "SEC-COURT";
  return "SEC-LONG";
};

const nextFumigationCycleNumber = async (chamber: FumigationChamber) => {
  const prefix = `FUM-${chamber.replace("-", "")}-${todayCompact()}-`;
  const count = await FumigationCycles().countDocuments({
    cycle_number: { $regex: `^${escapeRegex(prefix)}` },
  }).exec();
  return `${prefix}${String(count + 1).padStart(3, "0")}`;
};

const nextCleaningCycleNumber = async () => {
  const prefix = `NET-${todayCompact()}-`;
  const count = await CleaningCycles().countDocuments({
    cycle_number: { $regex: `^${escapeRegex(prefix)}` },
  }).exec();
  return `${prefix}${String(count + 1).padStart(3, "0")}`;
};

const nextHydrationCycleNumber = async (chamber: HydrationChamber) => {
  const prefix = `HYD-${chamber.replace("-", "")}-${todayCompact()}-`;
  const count = await HydrationCycles().countDocuments({
    cycle_number: { $regex: `^${escapeRegex(prefix)}` },
  }).exec();
  return `${prefix}${String(count + 1).padStart(3, "0")}`;
};

const nextTriageSessionNumber = async (line: TriageLine) => {
  const prefix = `TRI-${line}-${todayCompact()}-`;
  const count = await TriageSessions().countDocuments({
    session_number: { $regex: `^${escapeRegex(prefix)}` },
  }).exec();
  return `${prefix}${String(count + 1).padStart(3, "0")}`;
};

const buildStatusFilter = <T extends string>(raw?: string): T[] => {
  const values = String(raw || "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  return values as T[];
};

const buildSupplierMap = async (ids: string[]) => {
  const uniqueIds = Array.from(new Set(ids.map((id) => id.trim()).filter(Boolean)));
  if (uniqueIds.length === 0) {
    return new Map<string, SupplierRow>();
  }

  const rows = sanitizeDocument(
    await Suppliers().find({ id: { $in: uniqueIds } }).select("id name").lean().exec(),
  ) as SupplierRow[];

  return new Map(rows.map((row) => [String(row.id || ""), row]));
};

const createPhase2Notification = async (input: {
  code: string;
  title: string;
  message: string;
  severity: "info" | "warning" | "error" | "success";
  entityType?: string | null;
  entityId?: string | null;
  metadata?: Record<string, unknown> | null;
}) => {
  const row = await emitNotification({
    notificationType: input.code,
    category: "phase2",
    space: "production",
    title: input.title,
    message: input.message,
    severity: input.severity,
    entityType: input.entityType ?? null,
    entityId: input.entityId ?? null,
    metadata: input.metadata ?? null,
  });
  return (row || null) as NotificationRow | null;
};

@Injectable()
export class Phase2Service {
  constructor(private readonly settlementService: SettlementService) {}
  async listAvailableLots() {
    const rows = sanitizeDocument(
      await Receptions()
        .find({ status: { $in: ELIGIBLE_PHASE2_RECEPTION_STATUSES } })
        .select("id reception_number variety quantity_total unit status qc_grade storage_zone_code actual_arrival_date is_bio supplier_id supplier_name_snapshot")
        .sort({ actual_arrival_date: -1 })
        .limit(200)
        .lean()
        .exec(),
    ) as AvailableLotRow[];

    const suppliers = await buildSupplierMap(rows.map((row) => readString(row.supplier_id)));

    return rows.map((row) => ({
      id: String(row.id || ""),
      reception_number: readString(row.reception_number),
      variety: readString(row.variety) || null,
      quantity_total: readNullableNumber(row.quantity_total),
      unit: readString(row.unit) || null,
      status: readString(row.status),
      qc_grade: readString(row.qc_grade) || null,
      storage_zone_code: readString(row.storage_zone_code) || null,
      actual_arrival_date: readString(row.actual_arrival_date) || null,
      is_bio: Boolean(row.is_bio),
      supplier_name:
        readString(row.supplier_name_snapshot)
        || readString(suppliers.get(readString(row.supplier_id))?.name)
        || null,
    }));
  }

  async listFumigationCycles(rawStatus?: string) {
    const statuses = buildStatusFilter<FumigationCycleStatus>(rawStatus);
    const filter = statuses.length > 0 ? { status: { $in: statuses } } : {};
    return sanitizeDocument(
      await FumigationCycles().find(filter).sort({ created_at: -1 }).limit(100).lean().exec(),
    ) as FumigationCycleRow[];
  }

  async getFumigationCycle(id: string) {
    const row = sanitizeDocument(await FumigationCycles().findOne({ id }).lean().exec()) as FumigationCycleRow | null;
    if (!row) throw notFound("FUMIGATION_CYCLE_NOT_FOUND", "Cycle de fumigation introuvable.");
    return row;
  }

  async listFumigationSensorReadings(cycleId: string) {
    return sanitizeDocument(
      await FumigationSensorReadings()
        .find({ cycle_id: cycleId })
        .sort({ read_at: 1 })
        .limit(2000)
        .lean()
        .exec(),
    ) as FumigationSensorReadingRow[];
  }

  async createFumigationCycle(payload: Record<string, unknown>) {
    const chamber = readString(payload.chamber) as FumigationChamber;
    const protocol = readString(payload.protocol) as FumigationProtocol;
    const lotRefs = Array.isArray(payload.lot_refs) ? payload.lot_refs : [];

    if (!chamber) throw badRequest("CHAMBER_REQUIRED", "La chambre de fumigation est requise.");
    if (!protocol) throw badRequest("PROTOCOL_REQUIRED", "Le protocole de fumigation est requis.");
    if (lotRefs.length === 0) throw badRequest("LOT_REFS_REQUIRED", "Au moins un lot est requis.");

    const hasBioLots = lotRefs.some((lot) => Boolean((lot as Phase2LotRef)?.is_bio));
    if (hasBioLots && !FUMIGATION_PROTOCOL_CONFIG[protocol]?.allows_bio) {
      throw badRequest(
        "BIO_PROTOCOL_FORBIDDEN",
        `Le protocole ${protocol} est interdit pour les lots biologiques. Utilisez FUM-CO2-96 ou FUM-THERM-04.`,
      );
    }

    const now = nowIso();
    const cycle = await prepareInsertDocument("fumigation_cycles", {
      cycle_number: await nextFumigationCycleNumber(chamber),
      chamber,
      protocol,
      status: "PREPARATION" as FumigationCycleStatus,
      lot_refs: lotRefs,
      total_weight_kg: readNumber(payload.total_weight_kg),
      fill_rate_percent: readNumber(payload.fill_rate_percent),
      has_bio_lots: hasBioLots,
      dose_calculated_g: null,
      dose_applied_g: null,
      dose_variance_percent: null,
      product_lot_number: null,
      product_expiry_date: null,
      photo_disposition_urls: [],
      t0_start: null,
      t_end_real: null,
      duration_minutes: null,
      minimum_duration_minutes: FUMIGATION_PROTOCOL_CONFIG[protocol]?.min_duration_min ?? null,
      duration_compliant: null,
      parameters_compliant: null,
      residual_concentration_ppm: null,
      residual_tlv_compliant: null,
      operator_id: null,
      operator_name: null,
      operator_signed_at: null,
      quality_inspector_id: null,
      quality_inspector_name: null,
      quality_signed_at: null,
      certificate_pdf_url: null,
      certificate_generated_at: null,
      created_by: readString(payload.created_by) || null,
      created_at: now,
      updated_at: now,
    });

    await FumigationCycles().create([cycle]);
    return sanitizeDocument(cycle) as FumigationCycleRow;
  }

  async updateFumigationCycle(id: string, payload: Record<string, unknown>) {
    const existing = sanitizeDocument(await FumigationCycles().findOne({ id }).lean().exec()) as FumigationCycleRow | null;
    if (!existing) throw notFound("FUMIGATION_CYCLE_NOT_FOUND", "Cycle de fumigation introuvable.");

    const nextPatch = cleanPatch(payload, ["id", "cycle_number", "created_at", "readings"]);
    if ("protocol" in nextPatch || "lot_refs" in nextPatch) {
      const nextProtocol = readString(nextPatch.protocol, existing.protocol) as FumigationProtocol;
      const nextLotRefs = Array.isArray(nextPatch.lot_refs) ? nextPatch.lot_refs : existing.lot_refs || [];
      const hasBioLots = nextLotRefs.some((lot) => Boolean((lot as Phase2LotRef)?.is_bio));
      if (hasBioLots && !FUMIGATION_PROTOCOL_CONFIG[nextProtocol]?.allows_bio) {
        throw badRequest(
          "BIO_PROTOCOL_FORBIDDEN",
          `Le protocole ${nextProtocol} est interdit pour les lots biologiques. Utilisez FUM-CO2-96 ou FUM-THERM-04.`,
        );
      }
      nextPatch.has_bio_lots = hasBioLots;
      nextPatch.minimum_duration_minutes =
        readNullableNumber(nextPatch.minimum_duration_minutes)
        ?? FUMIGATION_PROTOCOL_CONFIG[nextProtocol]?.min_duration_min
        ?? existing.minimum_duration_minutes
        ?? null;
    }

    nextPatch.updated_at = nowIso();
    await FumigationCycles().updateOne({ id }, { $set: nextPatch }).exec();
    return sanitizeDocument(await FumigationCycles().findOne({ id }).lean().exec()) as FumigationCycleRow | null;
  }

  async startFumigationCycle(id: string) {
    const current = sanitizeDocument(
      await FumigationCycles()
        .findOne({ id })
        .select("status photo_disposition_urls dose_applied_g product_lot_number")
        .lean()
        .exec(),
    ) as FumigationCycleRow | null;

    if (!current) throw notFound("FUMIGATION_CYCLE_NOT_FOUND", "Cycle de fumigation introuvable.");
    if (current.status !== "CHARGEMENT") {
      throw badRequest("INVALID_FUMIGATION_STATUS", `Impossible de démarrer: statut actuel est ${current.status}.`);
    }
    if (!readNullableNumber(current.dose_applied_g)) {
      throw badRequest("DOSE_APPLIED_REQUIRED", "Dose appliquée obligatoire avant démarrage.");
    }
    if (!readString(current.product_lot_number)) {
      throw badRequest("PRODUCT_LOT_REQUIRED", "N° lot produit obligatoire avant démarrage.");
    }
    if (!Array.isArray(current.photo_disposition_urls) || current.photo_disposition_urls.length === 0) {
      throw badRequest("PHOTO_REQUIRED", "Au moins une photo de disposition est requise avant démarrage.");
    }

    const now = nowIso();
    await FumigationCycles().updateOne(
      { id },
      { $set: { status: "EN_COURS", t0_start: now, updated_at: now } },
    ).exec();

    return sanitizeDocument(await FumigationCycles().findOne({ id }).lean().exec()) as FumigationCycleRow | null;
  }

  async signFumigationCycle(id: string, payload: Record<string, unknown>) {
    const current = sanitizeDocument(
      await FumigationCycles()
        .findOne({ id })
        .lean()
        .exec(),
    ) as FumigationCycleRow | null;

    if (!current) throw notFound("FUMIGATION_CYCLE_NOT_FOUND", "Cycle de fumigation introuvable.");
    if (current.status !== "VALIDATION") {
      throw badRequest(
        "SIGNATURE_NOT_AVAILABLE",
        `Signatures disponibles uniquement en phase VALIDATION (actuel: ${current.status}).`,
      );
    }

    const role = readString(payload.role);
    const signerName = readString(payload.signerName, payload.signer_name);
    const signerId = readString(payload.signerId, payload.signer_id);
    const pin = readString(payload.pin, payload.signature_pin);
    if (!role || !signerName || !signerId) {
      throw badRequest("SIGNATURE_FIELDS_REQUIRED", "Le rôle, le nom et l'identifiant du signataire sont requis.");
    }

    const pinResult = await assertSignaturePin(signerId, pin || null, {
      action: `fumigation_sign_${role}`,
      entityId: id,
      displayName: signerName,
    });
    const resolvedName = pinResult.fullName || signerName;

    const now = nowIso();
    const patch = role === "operator"
      ? {
          operator_id: pinResult.userId,
          operator_name: resolvedName,
          operator_signed_at: now,
          operator_pin_verified: pinResult.verified === true,
        }
      : role === "quality"
        ? {
            quality_inspector_id: pinResult.userId,
            quality_inspector_name: resolvedName,
            quality_signed_at: now,
            quality_pin_verified: pinResult.verified === true,
          }
        : null;

    if (!patch) {
      throw badRequest("INVALID_SIGNATURE_ROLE", "Le rôle de signature doit être operator ou quality.");
    }

    await FumigationCycles().updateOne(
      { id },
      { $set: { ...patch, updated_at: now } },
    ).exec();

    const refreshed = sanitizeDocument(await FumigationCycles().findOne({ id }).lean().exec()) as FumigationCycleRow | null;
    if (refreshed?.operator_signed_at && refreshed?.quality_signed_at) {
      const readings = sanitizeDocument(
        await FumigationSensorReadings().find({ cycle_id: id }).sort({ read_at: 1 }).lean().exec(),
      ) as FumigationSensorReadingRow[];
      const protocol = String(refreshed.protocol || "") as FumigationProtocol;
      const evidence = evaluateFumigationCcp({
        protocol,
        t0Start: refreshed.t0_start ? String(refreshed.t0_start) : null,
        readings,
        protocolConfig: FUMIGATION_PROTOCOL_CONFIG[protocol]
          ? {
              min_duration_min: FUMIGATION_PROTOCOL_CONFIG[protocol].min_duration_min,
              min_avg_concentration_gm3: protocol === "FUM-THERM-04" ? 0.1 : 0.5,
              max_external_leak_ppm: 0.3,
            }
          : null,
        now,
      });

      const gate = ccpGateMode();
      if (!evidence.compliant) {
        const message = `CCP evidence insufficient: ${evidence.missing.join(", ") || "duration/concentration/leak"}.`;
        if (gate === "enforce") {
          throw badRequest("CCP_EVIDENCE_INSUFFICIENT", message, evidence);
        }
        if (gate === "warn") {
          console.warn(`[ccp-gate] ${message}`, evidence);
        }
      }

      await FumigationCycles().updateOne(
        { id },
        {
          $set: {
            status: "TERMINE",
            duration_compliant: evidence.durationCompliant,
            parameters_compliant: evidence.parametersCompliant,
            residual_tlv_compliant: evidence.residualCompliant,
            updated_at: now,
          },
        },
      ).exec();

      const lotRefs = Array.isArray(refreshed.lot_refs) ? refreshed.lot_refs : [];
      for (const ref of lotRefs) {
        const lotId = await lotLifecycleService.resolveReceptionLotId({
          lotNumber: readString((ref as Phase2LotRef)?.lot_number),
          receptionId: readString((ref as Phase2LotRef)?.reception_id),
        });
        if (!lotId) continue;
        await lotLifecycleService.recordStageSafe({
          lotId,
          toStage: "FUMIGATION_CCP",
          collection: "fumigation_cycles",
          actorId: pinResult.userId,
          payload: {
            cycle_id: id,
            cycle_number: refreshed.cycle_number ?? null,
            protocol: refreshed.protocol ?? null,
            dual_signed: true,
            operator_pin_verified: refreshed.operator_pin_verified === true,
            quality_pin_verified: refreshed.quality_pin_verified === true || (role === "quality" && pinResult.verified),
            evidence_compliant: evidence.compliant,
            ct_product: evidence.ctProduct,
            min_concentration_gm3: evidence.minConcentrationGm3,
            avg_concentration_gm3: evidence.avgConcentrationGm3,
            duration_minutes: evidence.durationMinutes,
            reading_count: evidence.readingCount,
            device_verified_count: evidence.deviceVerifiedCount,
            readings_digest: evidence.readingsDigest,
            evidence_source: evidence.deviceVerifiedCount > 0 ? "DEVICE" : "MANUAL",
          },
          route: "PREMIUM_WHOLE",
        });
      }
    }

    return sanitizeDocument(await FumigationCycles().findOne({ id }).lean().exec()) as FumigationCycleRow | null;
  }

  async addFumigationSensorReading(payload: Record<string, unknown>) {
    const cycleId = readString(payload.cycle_id);
    if (!cycleId) throw badRequest("CYCLE_ID_REQUIRED", "Le cycle de fumigation est requis.");

    const cycle = sanitizeDocument(
      await FumigationCycles().findOne({ id: cycleId }).select("id status").lean().exec(),
    ) as FumigationCycleRow | null;
    if (!cycle) throw notFound("FUMIGATION_CYCLE_NOT_FOUND", "Cycle de fumigation introuvable.");

    const reading = await prepareInsertDocument("fumigation_sensor_readings", {
      ...payload,
      cycle_id: cycleId,
      read_at: readString(payload.read_at) || nowIso(),
      created_by: readString(payload.created_by) || "system",
      source: readString(payload.source) || "MANUAL",
      signature_verified: payload.signature_verified === true,
      reading_key: readString(payload.reading_key) || null,
      device_code: readString(payload.device_code, payload.deviceCode) || null,
    });

    await FumigationSensorReadings().create([reading]);
    const sanitizedReading = sanitizeDocument(reading) as FumigationSensorReadingRow;
    const notifications: NotificationRow[] = [];

    if (
      cycle.status === "EN_COURS"
      && readNullableNumber(sanitizedReading.external_leak_ppm) != null
      && readNumber(sanitizedReading.external_leak_ppm) > 0.3
    ) {
      pushNotif(notifications, await createPhase2Notification({
        code: "AL-FUM-03",
        title: "Fuite gaz externe détectée",
        message: `Cycle ${cycleId} — fuite externe: ${readNumber(sanitizedReading.external_leak_ppm)} ppm > seuil 0.3 ppm. Evacuation immédiate.`,
        severity: "error",
        entityType: "fumigation_cycle",
        entityId: cycleId,
        metadata: { external_leak_ppm: readNumber(sanitizedReading.external_leak_ppm) },
      }));
    }

    const liveCycle = sanitizeDocument(
      await FumigationCycles().findOne({ id: cycleId }).lean().exec(),
    ) as FumigationCycleRow | null;
    const lotRefs = Array.isArray(liveCycle?.lot_refs) ? liveCycle.lot_refs : [];
    for (const ref of lotRefs) {
      const lotId = await lotLifecycleService.resolveReceptionLotId({
        lotNumber: readString((ref as Phase2LotRef)?.lot_number),
        receptionId: readString((ref as Phase2LotRef)?.reception_id),
      });
      if (!lotId) continue;
      await lotLedgerService.append({
        lotId,
        eventType: "CCP_SENSOR_ATTESTED",
        collection: "fumigation_sensor_readings",
        action: "INSERT",
        actorId: readString(payload.created_by) || null,
        payload: {
          cycle_id: cycleId,
          reading_id: sanitizedReading.id ?? null,
          concentration_avg_gm3: sanitizedReading.concentration_avg_gm3 ?? null,
          external_leak_ppm: sanitizedReading.external_leak_ppm ?? null,
          source: sanitizedReading.source ?? "MANUAL",
          signature_verified: sanitizedReading.signature_verified === true,
        },
        relatedIds: [cycleId],
      }).catch(() => undefined);
    }

    return {
      data: sanitizedReading,
      notifications,
    };
  }

  async getFumigationKpis() {
    const rows = sanitizeDocument(
      await FumigationCycles()
        .find({})
        .select("status duration_compliant parameters_compliant total_weight_kg")
        .sort({ created_at: -1 })
        .limit(200)
        .lean()
        .exec(),
    ) as FumigationCycleRow[];

    const active = rows.filter((row) =>
      row.status === "EN_COURS" || row.status === "VENTILATION" || row.status === "VALIDATION"
    );
    const completed = rows.filter((row) => row.status === "TERMINE");
    const compliancePct = completed.length > 0
      ? Math.round(
        (completed.filter((row) => row.duration_compliant && row.parameters_compliant).length / completed.length) * 100,
      )
      : null;

    return {
      active_count: active.length,
      completed_count: completed.length,
      compliance_pct: compliancePct,
      total_kg_treated: rows.reduce((sum, row) => sum + readNumber(row.total_weight_kg), 0),
    };
  }

  async listCleaningCycles(rawStatus?: string) {
    const statuses = buildStatusFilter<CleaningCycleStatus>(rawStatus);
    const filter = statuses.length > 0 ? { status: { $in: statuses } } : {};
    return sanitizeDocument(
      await CleaningCycles().find(filter).sort({ created_at: -1 }).limit(100).lean().exec(),
    ) as CleaningCycleRow[];
  }

  async getCleaningCycle(id: string) {
    const row = sanitizeDocument(await CleaningCycles().findOne({ id }).lean().exec()) as CleaningCycleRow | null;
    if (!row) throw notFound("CLEANING_CYCLE_NOT_FOUND", "Cycle de nettoyage introuvable.");
    return row;
  }

  async listCleaningSourceLots() {
    const stockLots = sanitizeDocument(
      await getCollectionModel("stock_lots")
        .find({
          current_quantity: { $gt: 0 },
          status: { $in: ["VALIDATED", "RELEASED", "STOCK_LIBERE", "LIBERE"] },
          source_stage: { $nin: ["TRIAGE", "PACKAGING"] },
        })
        .select("id lot_number current_quantity unit variety source_reception_id reception_lot_id status source_stage created_at")
        .sort({ created_at: -1 })
        .limit(200)
        .lean()
        .exec(),
    ) as Array<Record<string, unknown>>;

    const receptionLotIds = Array.from(
      new Set(stockLots.map((row) => readString(row.reception_lot_id)).filter(Boolean)),
    );
    const receptionLots = receptionLotIds.length > 0
      ? (sanitizeDocument(
          await getCollectionModel("reception_lots")
            .find({ id: { $in: receptionLotIds } })
            .select("id stock_status reception_id")
            .lean()
            .exec(),
        ) as Array<Record<string, unknown>>)
      : [];
    const lotMap = new Map(receptionLots.map((lot) => [readString(lot.id), lot]));

    return stockLots
      .filter((row) => {
        const receptionLotId = readString(row.reception_lot_id);
        if (!receptionLotId) return true;
        const root = lotMap.get(receptionLotId);
        return root ? readString(root.stock_status) === "STOCK_LIBERE" : false;
      })
      .map((row) => {
        const root = lotMap.get(readString(row.reception_lot_id));
        return {
          id: readString(row.id),
          lot_number: readString(row.lot_number),
          current_quantity: readNumber(row.current_quantity),
          unit: readString(row.unit) || "kg",
          variety: readString(row.variety) || null,
          source_reception_id: readString(row.source_reception_id, root?.reception_id) || null,
        };
      });
  }

  async createCleaningCycle(payload: Record<string, unknown>) {
    const program = readString(payload.program) as CleaningProgram;
    if (!program) {
      throw badRequest("PROGRAM_REQUIRED", "Le programme de nettoyage est requis.");
    }

    const lotNumber = readString(payload.lot_number);
    if (!lotNumber) {
      throw badRequest("LOT_NUMBER_REQUIRED", "Le numero de lot est requis.");
    }

    const stockLotId = readString(payload.stock_lot_id, payload.source_stock_lot_id) || null;
    const now = nowIso();
    const cycle = await prepareInsertDocument("cleaning_cycles", {
      cycle_number: await nextCleaningCycleNumber(),
      stock_lot_id: stockLotId,
      reception_id: readString(payload.reception_id) || "",
      lot_number: lotNumber,
      variety: readString(payload.variety) || null,
      status: "EN_COURS" as CleaningCycleStatus,
      program,
      program_forced_reason: readString(payload.program_forced_reason) || null,
      weight_in_kg: null,
      weight_out_kg: null,
      yield_percent: null,
      water_volume_liters: null,
      water_recycled_percent: null,
      water_temperature_c: null,
      turbidity_ntu: null,
      ph_water: null,
      waste_weight_kg: null,
      waste_category: null,
      waste_photo_urls: [],
      started_at: now,
      ended_at: null,
      operator_name: readString(payload.operator_name) || null,
      created_by: readString(payload.created_by) || null,
      created_at: now,
      updated_at: now,
    });

    await CleaningCycles().create([cycle]);
    return sanitizeDocument(cycle) as CleaningCycleRow;
  }

  async closeCleaningCycle(id: string, payload: Record<string, unknown>) {
    return runInTransaction(() => this.closeCleaningCycleAtomic(id, payload), { requireTransactions: true });
  }

  private async closeCleaningCycleAtomic(id: string, payload: Record<string, unknown>) {
    const existing = sanitizeDocument(await CleaningCycles().findOne({ id }).lean().exec()) as CleaningCycleRow | null;
    if (!existing) throw notFound("CLEANING_CYCLE_NOT_FOUND", "Cycle de nettoyage introuvable.");
    if (existing.status === 'TERMINE') {
      if ((existing as Record<string, unknown>).stock_effects_version !== 1) throw badRequest('CLEANING_RECONCILIATION_REQUIRED', 'Ce nettoyage historique doit être réconcilié avant toute nouvelle opération.');
      for (const field of ['weight_in_kg', 'weight_out_kg', 'waste_weight_kg']) {
        if (payload[field] !== undefined && Number(payload[field]) !== Number((existing as Record<string, unknown>)[field])) throw badRequest('CLEANING_PAYLOAD_MISMATCH', 'Le nettoyage est déjà clôturé avec d’autres quantités.');
      }
      return { data: { yield_percent: existing.yield_percent, replayed: true, output_stock_lot_id: (existing as Record<string, unknown>).output_stock_lot_id }, cycle: existing, notifications: [] };
    }
    if (existing.status !== 'EN_COURS') throw badRequest('CLEANING_NOT_CLOSABLE', 'Seul un nettoyage en cours peut être clôturé.');

    const weightInKg = readNumber(payload.weight_in_kg, Number.NaN);
    const weightOutKg = readNumber(payload.weight_out_kg, Number.NaN);
    const wasteWeightKg = readNumber(payload.waste_weight_kg, Number.NaN);
    const wasteCategory = readString(payload.waste_category) as WasteCategory;

    if (!Number.isFinite(weightInKg) || !Number.isFinite(weightOutKg)) {
      throw badRequest("WEIGHTS_REQUIRED", "Les poids d'entree et de sortie sont requis.");
    }
    if (!Number.isFinite(wasteWeightKg) || !wasteCategory) {
      throw badRequest("WASTE_REQUIRED", "Les donnees de dechets sont requises pour cloturer le cycle.");
    }
    if (weightInKg <= 0 || weightOutKg <= 0 || wasteWeightKg < 0 || weightOutKg > weightInKg) throw badRequest('CLEANING_WEIGHTS_INVALID', 'Les poids doivent être positifs et les déchets non négatifs.');
    if (Math.abs(weightInKg - weightOutKg - wasteWeightKg) > 0.001) throw badRequest('MASS_BALANCE_UNBALANCED', 'Le poids entrant doit correspondre au poids sortant plus les déchets.');

    const balance = assertMassBalanceClosed(
      { inputKg: weightInKg, outputsKg: [weightOutKg], wasteKg: wasteWeightKg },
      { tolerancePct: await loadConfiguredMassBalanceTolerancePct(), mode: 'enforce', context: `nettoyage ${id}` },
    );
    if (balance.action === "warn") {
      console.warn("[mass-balance] cleaning cycle unbalanced:", balance);
      await emitNotification({
        notificationType: "MASS_BALANCE_WARN",
        category: "traceability",
        space: "production",
        severity: "warning",
        title: "Bilan matière nettoyage hors tolérance",
        message: `Cycle ${id}: écart ${balance.variancePct}% (tolérance ±${balance.tolerancePct}%).`,
        entityType: "cleaning_cycles",
        entityId: id,
        metadata: balance as unknown as Record<string, unknown>,
      });
    }

    const yieldPercent = weightInKg > 0 ? round1((weightOutKg / weightInKg) * 100) : null;
    const now = nowIso();
    const stockEffect = await applyCleaningStock({ ...existing, waste_category: wasteCategory }, weightInKg, weightOutKg, wasteWeightKg, now);

    await CleaningCycles().updateOne(
      { id, status: 'EN_COURS' },
      {
        $set: {
          status: "TERMINE",
          stock_effects_version: 1,
          input_stock_lot_id: stockEffect.source.id,
          output_stock_lot_id: stockEffect.output.id,
          output_lot_number: stockEffect.output.lot_number,
          material_cost_tnd: stockEffect.carriedValue,
          weight_in_kg: weightInKg,
          weight_out_kg: weightOutKg,
          yield_percent: yieldPercent,
          waste_weight_kg: wasteWeightKg,
          waste_category: wasteCategory,
          mass_balance_variance_pct: balance.variancePct,
          water_volume_liters: readNullableNumber(payload.water_volume_liters),
          water_recycled_percent: readNullableNumber(payload.water_recycled_percent),
          water_temperature_c: readNullableNumber(payload.water_temperature_c),
          turbidity_ntu: readNullableNumber(payload.turbidity_ntu),
          ph_water: readNullableNumber(payload.ph_water),
          ended_at: now,
          updated_at: now,
        },
      },
    ).exec();

    const cycle = sanitizeDocument(await CleaningCycles().findOne({ id }).lean().exec()) as CleaningCycleRow | null;
    const notifications: NotificationRow[] = [];

    const cleaningLotId = String(stockEffect.root.id);
    if (cleaningLotId) {
      await lotLifecycleService.recordMassBalanceSafe({
        lotId: cleaningLotId,
        collection: "cleaning_cycles",
        balance,
        context: `nettoyage ${readString(existing.cycle_number, id)}`,
      });
    }

    if (yieldPercent != null && yieldPercent < 92) {
      pushNotif(notifications, await createPhase2Notification({
        code: "AL-NET-01",
        title: "Rendement nettoyage < 92%",
        message: `Cycle ${readString(existing.cycle_number, id)} — rendement: ${yieldPercent}% (seuil: 92%). Verifier reglage tapis.`,
        severity: "warning",
        entityType: "cleaning_cycle",
        entityId: id,
        metadata: { yield_percent: yieldPercent },
      }));
    }

    const turbidity = readNullableNumber(payload.turbidity_ntu);
    if (turbidity != null && turbidity > 200) {
      pushNotif(notifications, await createPhase2Notification({
        code: "AL-NET-02",
        title: "Turbidite eau excessive",
        message: `Cycle ${readString(existing.cycle_number, id)} — turbidite: ${turbidity} NTU > 200 NTU. Changer l'eau.`,
        severity: "warning",
        entityType: "cleaning_cycle",
        entityId: id,
        metadata: { turbidity_ntu: turbidity },
      }));
    }

    const phWater = readNullableNumber(payload.ph_water);
    if (phWater != null && (phWater < 6.5 || phWater > 8.5)) {
      pushNotif(notifications, await createPhase2Notification({
        code: "AL-NET-03",
        title: "pH eau hors plage",
        message: `Cycle ${readString(existing.cycle_number, id)} — pH: ${phWater} (plage autorisee: 6.5–8.5).`,
        severity: "warning",
        entityType: "cleaning_cycle",
        entityId: id,
        metadata: { ph_water: phWater },
      }));
    }

    return {
      data: { yield_percent: yieldPercent, output_stock_lot_id: stockEffect.output.id, output_lot_number: stockEffect.output.lot_number, waste_kg: wasteWeightKg },
      cycle,
      notifications,
    };
  }

  async updateCleaningCycle(id: string, payload: Record<string, unknown>) {
    const existing = await CleaningCycles().findOne({ id }).lean().exec();
    if (!existing) throw notFound("CLEANING_CYCLE_NOT_FOUND", "Cycle de nettoyage introuvable.");
    if (existing.status === 'TERMINE') throw badRequest('CLEANING_CLOSED', 'Un nettoyage clôturé ne peut plus être modifié.');
    if (['status', 'lot_number', 'reception_id', 'stock_lot_id', 'weight_in_kg', 'weight_out_kg', 'waste_weight_kg', 'stock_effects_version', 'output_stock_lot_id'].some((field) => field in payload)) throw badRequest('CLEANING_DOMAIN_ONLY', 'Les quantités et le statut se modifient uniquement à la clôture du nettoyage.');

    await CleaningCycles().updateOne(
      { id },
      {
        $set: {
          ...cleanPatch(payload, ["id", "cycle_number", "created_at"]),
          updated_at: nowIso(),
        },
      },
    ).exec();

    return sanitizeDocument(await CleaningCycles().findOne({ id }).lean().exec()) as CleaningCycleRow | null;
  }

  async getCleaningKpis() {
    const rows = sanitizeDocument(
      await CleaningCycles()
        .find({})
        .select("status yield_percent program")
        .sort({ created_at: -1 })
        .limit(200)
        .lean()
        .exec(),
    ) as CleaningCycleRow[];

    const active = rows.filter((row) => row.status === "EN_COURS").length;
    const completed = rows.filter((row) => row.status === "TERMINE");
    const avgYield = completed.length > 0
      ? round1(completed.reduce((sum, row) => sum + readNumber(row.yield_percent), 0) / completed.length)
      : null;
    const programCounts = rows.reduce<Record<string, number>>((acc, row) => {
      const program = readString(row.program);
      if (program) acc[program] = (acc[program] || 0) + 1;
      return acc;
    }, {});

    return {
      active_count: active,
      completed_count: completed.length,
      avg_yield_pct: avgYield,
      program_counts: programCounts,
    };
  }

  async listHydrationCycles(rawStatus?: string) {
    const statuses = buildStatusFilter<HydrationCycleStatus>(rawStatus);
    const filter = statuses.length > 0 ? { status: { $in: statuses } } : {};
    return sanitizeDocument(
      await HydrationCycles().find(filter).sort({ created_at: -1 }).limit(100).lean().exec(),
    ) as HydrationCycleRow[];
  }

  async getHydrationCycle(id: string) {
    const row = sanitizeDocument(await HydrationCycles().findOne({ id }).lean().exec()) as HydrationCycleRow | null;
    if (!row) throw notFound("HYDRATION_CYCLE_NOT_FOUND", "Cycle d'hydratation introuvable.");
    return row;
  }

  async createHydrationCycle(payload: Record<string, unknown>) {
    const chamber = readString(payload.chamber) as HydrationChamber;
    if (!chamber) {
      throw badRequest("CHAMBER_REQUIRED", "La chambre est requise.");
    }

    const lotRefs = Array.isArray(payload.lot_refs) ? payload.lot_refs : [];
    if (lotRefs.length === 0) {
      throw badRequest("LOT_REFS_REQUIRED", "Au moins un lot est requis.");
    }

    const humidityIn = readNullableNumber(payload.humidity_in_percent);
    const suggested = humidityIn != null ? suggestHydrationProgram(humidityIn) : "SKIP";
    const applied = (readString(payload.program_override, payload.program_applied) as HydrationProgram) || suggested;
    const overrideReason = readString(payload.program_override_reason);

    if (applied !== suggested && overrideReason.length < 20) {
      throw badRequest(
        "OVERRIDE_REASON_REQUIRED",
        `La raison de derogation doit comporter au moins 20 caracteres (programme suggere: ${suggested}).`,
      );
    }

    const now = nowIso();
    const cycle = await prepareInsertDocument("hydration_cycles", {
      cycle_number: await nextHydrationCycleNumber(chamber),
      chamber,
      lot_refs: lotRefs,
      status: "EN_COURS" as HydrationCycleStatus,
      humidity_in_percent: humidityIn,
      program_suggested: suggested,
      program_applied: applied,
      program_override_reason: applied !== suggested ? overrideReason || null : null,
      temperature_t1_c: null,
      temperature_t2_c: null,
      air_humidity_percent: null,
      steam_injected_kg: null,
      energy_kwh: null,
      humidity_out_1: null,
      humidity_out_2: null,
      humidity_out_3: null,
      humidity_out_avg: null,
      conformity: null,
      additional_cycle_count: 0,
      non_conformity_action: null,
      started_at: now,
      ended_at: null,
      operator_name: readString(payload.operator_name) || null,
      inspector_name: null,
      created_by: readString(payload.created_by) || null,
      created_at: now,
      updated_at: now,
    });

    await HydrationCycles().create([cycle]);
    return sanitizeDocument(cycle) as HydrationCycleRow;
  }

  async recordHydrationExit(id: string, payload: Record<string, unknown>) {
    const existing = sanitizeDocument(await HydrationCycles().findOne({ id }).lean().exec()) as HydrationCycleRow | null;
    if (!existing) throw notFound("HYDRATION_CYCLE_NOT_FOUND", "Cycle d'hydratation introuvable.");

    const humidityOut1 = readNumber(payload.humidity_out_1, Number.NaN);
    const humidityOut2 = readNumber(payload.humidity_out_2, Number.NaN);
    const humidityOut3 = readNumber(payload.humidity_out_3, Number.NaN);
    if (!Number.isFinite(humidityOut1) || !Number.isFinite(humidityOut2) || !Number.isFinite(humidityOut3)) {
      throw badRequest("EXIT_HUMIDITY_REQUIRED", "Les trois mesures de sortie sont requises.");
    }

    const avg = round1((humidityOut1 + humidityOut2 + humidityOut3) / 3);
    let conformity: HydrationConformity;
    if (avg >= 20 && avg <= 26) conformity = "VERT";
    else if ((avg >= 18 && avg < 20) || (avg > 26 && avg <= 28)) conformity = "JAUNE";
    else conformity = "ROUGE";

    const now = nowIso();
    await HydrationCycles().updateOne(
      { id },
      {
        $set: {
          humidity_out_1: humidityOut1,
          humidity_out_2: humidityOut2,
          humidity_out_3: humidityOut3,
          humidity_out_avg: avg,
          conformity,
          inspector_name: readString(payload.inspector_name) || null,
          updated_at: now,
        },
      },
    ).exec();

    const cycle = sanitizeDocument(await HydrationCycles().findOne({ id }).lean().exec()) as HydrationCycleRow | null;
    const notifications: NotificationRow[] = [];

    if (conformity === "ROUGE") {
      pushNotif(notifications, await createPhase2Notification({
        code: "AL-HYD-01",
        title: "Humidite sortie hors plage critique",
        message: `Cycle ${readString(existing.cycle_number, id)} — humidite moy: ${avg}% (plage: 20–26%). Action requise.`,
        severity: "error",
        entityType: "hydration_cycle",
        entityId: id,
        metadata: { humidity_out_avg: avg, conformity },
      }));
    }

    return {
      data: { avg, conformity },
      cycle,
      notifications,
    };
  }

  async closeHydrationCycle(id: string, payload: Record<string, unknown>) {
    const current = sanitizeDocument(
      await HydrationCycles()
        .findOne({ id })
        .select("id conformity additional_cycle_count humidity_out_avg lot_refs steam_injected_kg energy_kwh")
        .lean()
        .exec(),
    ) as HydrationCycleRow | null;

    if (!current) throw notFound("HYDRATION_CYCLE_NOT_FOUND", "Cycle d'hydratation introuvable.");
    if (current.humidity_out_avg == null) {
      throw badRequest("EXIT_HUMIDITY_REQUIRED", "Enregistrer les mesures humidite sortie avant de cloturer.");
    }

    const action = readString(payload.non_conformity_action) as HydrationNonConformityAction;
    const isNonConform = current.conformity === "ROUGE" || current.conformity === "JAUNE";
    if (isNonConform && !action) {
      throw badRequest("NON_CONFORMITY_ACTION_REQUIRED", "Action de non-conformite obligatoire.");
    }

    if (action === "REFAIRE" && readNumber(current.additional_cycle_count) >= 1) {
      throw badRequest(
        "ADDITIONAL_CYCLE_LIMIT_REACHED",
        "Limite de 1 cycle additionnel atteinte. Action ACCEPTER ou REJETER obligatoire.",
      );
    }

    const now = nowIso();
    const status: HydrationCycleStatus =
      isNonConform && action !== "ACCEPTER" ? "NON_CONFORME" : "TERMINE";

    const weightInKg = readNumber(payload.weight_in_kg, Number.NaN);
    const weightOutKg = readNumber(payload.weight_out_kg, Number.NaN);
    const wasteKg = readNumber(payload.waste_kg, 0);
    const steamKg = readNumber(
      payload.steam_injected_kg,
      readNumber(current.steam_injected_kg, 0),
    );
    const energyKwh = readNullableNumber(payload.energy_kwh);

    let massBalanceVariance: number | null = null;
    let hydrationBalance: Awaited<ReturnType<typeof assertMassBalanceClosed>> | null = null;
    if (Number.isFinite(weightInKg) && Number.isFinite(weightOutKg) && weightInKg > 0) {
      // Steam adds mass — count it on the input side of the closed balance.
      hydrationBalance = assertMassBalanceClosed(
        {
          inputKg: weightInKg + steamKg,
          outputsKg: [weightOutKg],
          wasteKg,
        },
        {
          tolerancePct: await loadConfiguredMassBalanceTolerancePct(),
          context: `hydratation ${id}`,
        },
      );
      massBalanceVariance = hydrationBalance.variancePct;
      if (hydrationBalance.action === "warn") {
        console.warn("[mass-balance] hydration cycle unbalanced:", hydrationBalance);
        await emitNotification({
          notificationType: "MASS_BALANCE_WARN",
          category: "traceability",
          space: "production",
          severity: "warning",
          title: "Bilan matière hydratation hors tolérance",
          message: `Cycle ${id}: écart ${hydrationBalance.variancePct}% (tolérance ±${hydrationBalance.tolerancePct}%).`,
          entityType: "hydration_cycles",
          entityId: id,
          metadata: hydrationBalance as unknown as Record<string, unknown>,
        });
      }
    }

    await HydrationCycles().updateOne(
      { id },
      {
        $set: {
          status,
          non_conformity_action: action || null,
          additional_cycle_count: action === "REFAIRE"
            ? readNumber(current.additional_cycle_count) + 1
            : readNumber(current.additional_cycle_count),
          weight_in_kg: Number.isFinite(weightInKg) ? weightInKg : null,
          weight_out_kg: Number.isFinite(weightOutKg) ? weightOutKg : null,
          waste_kg: wasteKg > 0 ? wasteKg : null,
          steam_injected_kg: steamKg > 0 ? steamKg : current.steam_injected_kg ?? null,
          energy_kwh: energyKwh ?? current.energy_kwh ?? null,
          mass_balance_variance_pct: massBalanceVariance,
          ended_at: now,
          updated_at: now,
        },
      },
    ).exec();

    if (hydrationBalance) {
      const lotRefs = Array.isArray(current.lot_refs) ? current.lot_refs : [];
      for (const ref of lotRefs) {
        const lotId = await lotLifecycleService.resolveReceptionLotId({
          lotNumber: readString((ref as Phase2LotRef)?.lot_number),
          receptionId: readString((ref as Phase2LotRef)?.reception_id),
        });
        if (lotId) {
          await lotLifecycleService.recordMassBalanceSafe({
            lotId,
            collection: "hydration_cycles",
            balance: hydrationBalance,
            context: `hydratation ${id}`,
          });
        }
      }
    }

    return sanitizeDocument(await HydrationCycles().findOne({ id }).lean().exec()) as HydrationCycleRow | null;
  }

  async updateHydrationSensors(id: string, payload: Record<string, unknown>) {
    const existing = await HydrationCycles().findOne({ id }).lean().exec();
    if (!existing) throw notFound("HYDRATION_CYCLE_NOT_FOUND", "Cycle d'hydratation introuvable.");

    await HydrationCycles().updateOne(
      { id },
      {
        $set: {
          ...cleanPatch(payload, ["id", "cycle_number", "created_at"]),
          updated_at: nowIso(),
        },
      },
    ).exec();

    return sanitizeDocument(await HydrationCycles().findOne({ id }).lean().exec()) as HydrationCycleRow | null;
  }

  async getHydrationKpis() {
    const rows = sanitizeDocument(
      await HydrationCycles()
        .find({})
        .select("status conformity program_applied program_suggested")
        .sort({ created_at: -1 })
        .limit(200)
        .lean()
        .exec(),
    ) as HydrationCycleRow[];

    const active = rows.filter((row) => row.status === "EN_COURS").length;
    const completed = rows.filter((row) => row.status === "TERMINE" || row.status === "NON_CONFORME");
    const conformPct = completed.length > 0
      ? Math.round((completed.filter((row) => row.conformity === "VERT").length / completed.length) * 100)
      : null;
    const overrideCount = rows.filter((row) => row.program_applied !== row.program_suggested).length;

    return {
      active_count: active,
      completed_count: completed.length,
      conform_pct: conformPct,
      override_count: overrideCount,
    };
  }

  async listTriageSessions(rawStatus?: string) {
    const statuses = buildStatusFilter<TriageSessionStatus>(rawStatus);
    const filter = statuses.length > 0 ? { status: { $in: statuses } } : {};
    return sanitizeDocument(
      await TriageSessions().find(filter).sort({ created_at: -1 }).limit(100).lean().exec(),
    ) as TriageSessionRow[];
  }

  async getTriageSession(id: string) {
    const row = sanitizeDocument(await TriageSessions().findOne({ id }).lean().exec()) as TriageSessionRow | null;
    if (!row) throw notFound("TRIAGE_SESSION_NOT_FOUND", "Session de triage introuvable.");
    return row;
  }

  async listTriageQualityChecks(sessionId: string) {
    return sanitizeDocument(
      await TriageQualityChecks()
        .find({ session_id: sessionId })
        .sort({ checked_at: -1 })
        .limit(50)
        .lean()
        .exec(),
    ) as TriageQualityCheckRow[];
  }

  async listTriageSublots(sessionId: string) {
    return sanitizeDocument(
      await TriageSublots()
        .find({ session_id: sessionId })
        .sort({ created_at: 1 })
        .limit(10)
        .lean()
        .exec(),
    ) as TriageSubLotRow[];
  }

  async createTriageSession(payload: Record<string, unknown>) {
    const workerCount = readNumber(payload.worker_count, Number.NaN);
    if (!Number.isFinite(workerCount) || workerCount < 1) {
      throw badRequest("WORKER_COUNT_REQUIRED", "Au moins 1 operateur requis.");
    }
    if (workerCount > 12) {
      throw badRequest("WORKER_COUNT_TOO_HIGH", "Maximum 12 operateurs par ligne.");
    }

    const line = readString(payload.line) as TriageLine;
    if (!line) throw badRequest("LINE_REQUIRED", "La ligne de triage est requise.");

    const lotNumber = readString(payload.parent_lot_number);
    if (!lotNumber) throw badRequest("LOT_NUMBER_REQUIRED", "Le numero de lot parent est requis.");

    const now = nowIso();
    const session = await prepareInsertDocument("triage_sessions", {
      session_number: await nextTriageSessionNumber(line),
      line,
      parent_reception_id: readString(payload.parent_reception_id) || "",
      parent_lot_number: lotNumber,
      variety: readString(payload.variety) || null,
      parent_weight_kg: readNumber(payload.parent_weight_kg),
      status: "EN_COURS" as TriageSessionStatus,
      worker_count: workerCount,
      worker_ids: Array.isArray(payload.worker_ids) ? payload.worker_ids : [],
      chef_ligne: readString(payload.chef_ligne) || null,
      tape_speed: readString(payload.tape_speed) || "STANDARD",
      weight_extra_kg: 0,
      weight_cat1_kg: 0,
      weight_cat2_kg: 0,
      weight_reject_kg: 0,
      total_sorted_kg: 0,
      extra_percent: 0,
      cat1_percent: 0,
      cat2_percent: 0,
      reject_percent: 0,
      yield_kg_per_hour: null,
      quality_score_percent: null,
      started_at: now,
      ended_at: null,
      duration_minutes: null,
      created_by: readString(payload.created_by) || null,
      created_at: now,
      updated_at: now,
    });

    await TriageSessions().create([session]);
    return sanitizeDocument(session) as TriageSessionRow;
  }

  async updateTriageWeights(id: string, payload: Record<string, unknown>) {
    const existing = sanitizeDocument(await TriageSessions().findOne({ id }).lean().exec()) as TriageSessionRow | null;
    if (!existing) throw notFound("TRIAGE_SESSION_NOT_FOUND", "Session de triage introuvable.");

    const weightExtraKg = readNumber(payload.weight_extra_kg);
    const weightCat1Kg = readNumber(payload.weight_cat1_kg);
    const weightCat2Kg = readNumber(payload.weight_cat2_kg);
    const weightRejectKg = readNumber(payload.weight_reject_kg);
    const total = weightExtraKg + weightCat1Kg + weightCat2Kg + weightRejectKg;
    const extraPercent = total > 0 ? round1((weightExtraKg / total) * 100) : 0;
    const cat1Percent = total > 0 ? round1((weightCat1Kg / total) * 100) : 0;
    const cat2Percent = total > 0 ? round1((weightCat2Kg / total) * 100) : 0;
    const rejectPercent = total > 0 ? round1((weightRejectKg / total) * 100) : 0;
    const startedAt = readString(payload.started_at, existing.started_at);
    const durationHours = startedAt ? (Date.now() - new Date(startedAt).getTime()) / 3_600_000 : 0;
    const yieldKgPerHour = durationHours > 0 ? round1(total / durationHours) : null;
    const now = nowIso();

    await TriageSessions().updateOne(
      { id },
      {
        $set: {
          weight_extra_kg: weightExtraKg,
          weight_cat1_kg: weightCat1Kg,
          weight_cat2_kg: weightCat2Kg,
          weight_reject_kg: weightRejectKg,
          total_sorted_kg: total,
          extra_percent: extraPercent,
          cat1_percent: cat1Percent,
          cat2_percent: cat2Percent,
          reject_percent: rejectPercent,
          yield_kg_per_hour: yieldKgPerHour,
          updated_at: now,
        },
      },
    ).exec();

    const session = sanitizeDocument(await TriageSessions().findOne({ id }).lean().exec()) as TriageSessionRow | null;
    const notifications: NotificationRow[] = [];

    if (rejectPercent > 10 && total > 50) {
      pushNotif(notifications, await createPhase2Notification({
        code: "AL-TRI-01",
        title: "Taux de rejet > 10%",
        message: `Session ${readString(existing.session_number, id)} — rejet: ${rejectPercent}% (${weightRejectKg} kg). Verifier calibrage tapis.`,
        severity: "warning",
        entityType: "triage_session",
        entityId: id,
        metadata: { reject_percent: rejectPercent, weight_reject_kg: weightRejectKg },
      }));
    }

    return {
      data: session,
      session,
      notifications,
    };
  }

  async addTriageQualityCheck(payload: Record<string, unknown>) {
    const sessionId = readString(payload.session_id);
    if (!sessionId) throw badRequest("SESSION_ID_REQUIRED", "La session de triage est requise.");

    const session = sanitizeDocument(await TriageSessions().findOne({ id: sessionId }).lean().exec()) as TriageSessionRow | null;
    if (!session) throw notFound("TRIAGE_SESSION_NOT_FOUND", "Session de triage introuvable.");

    const sampleWeightKg = readNumber(payload.sample_weight_kg, Number.NaN);
    if (!Number.isFinite(sampleWeightKg) || sampleWeightKg <= 0) {
      throw badRequest("SAMPLE_WEIGHT_REQUIRED", "Le poids d'echantillon est requis.");
    }

    const totalItemsChecked = sampleWeightKg * 40;
    const totalErrors =
      readNumber(payload.extra_error_count)
      + readNumber(payload.cat1_error_count)
      + readNumber(payload.cat2_error_count)
      + readNumber(payload.reject_error_count);
    const errorRatePercent = totalItemsChecked > 0
      ? round1(((totalItemsChecked - totalErrors) / totalItemsChecked) * 100)
      : 100;

    const now = nowIso();
    const check = await prepareInsertDocument("triage_quality_checks", {
      session_id: sessionId,
      checked_at: now,
      inspector_name: readString(payload.inspector_name) || null,
      sample_weight_kg: sampleWeightKg,
      extra_error_count: readNumber(payload.extra_error_count),
      cat1_error_count: readNumber(payload.cat1_error_count),
      cat2_error_count: readNumber(payload.cat2_error_count),
      reject_error_count: readNumber(payload.reject_error_count),
      error_rate_percent: errorRatePercent,
      notes: readString(payload.notes) || null,
    });

    await TriageQualityChecks().create([check]);
    await TriageSessions().updateOne(
      { id: sessionId },
      { $set: { quality_score_percent: errorRatePercent, updated_at: now } },
    ).exec();

    const notifications: NotificationRow[] = [];
    if (errorRatePercent < 90) {
      pushNotif(notifications, await createPhase2Notification({
        code: "AL-TRI-03",
        title: "Score qualite triage < 90%",
        message: `Session ${readString(session.session_number, sessionId)} — score: ${errorRatePercent}%. Pause et re-calibrage requis.`,
        severity: "warning",
        entityType: "triage_session",
        entityId: sessionId,
        metadata: { quality_score_percent: errorRatePercent },
      }));
    }

    return {
      data: sanitizeDocument(check) as TriageQualityCheckRow,
      session: sanitizeDocument(await TriageSessions().findOne({ id: sessionId }).lean().exec()) as TriageSessionRow | null,
      notifications,
    };
  }

  async closeTriageSession(id: string, payload: Record<string, unknown> = {}) {
    return runInTransaction(() => this.closeTriageSessionAtomic(id, payload), { requireTransactions: true });
  }

  private async closeTriageSessionAtomic(id: string, payload: Record<string, unknown> = {}) {
    const session = sanitizeDocument(await TriageSessions().findOne({ id }).lean().exec()) as TriageSessionRow | null;
    if (!session) throw notFound("TRIAGE_SESSION_NOT_FOUND", "Session de triage introuvable.");

    // Idempotent close: a successful TERMINE with sublots/stock must not re-consume parent.
    if (session.status === "TERMINE") {
      const existingSublots = sanitizeDocument(
        await TriageSublots().find({ session_id: id }).lean().exec(),
      ) as TriageSubLotRow[];
      const existingStock = sanitizeDocument(
        await StockLots().find({ source_stage: "TRIAGE", triage_session_id: id }).lean().exec(),
      ) as Record<string, unknown>[];
      return {
        data: {
          session_number: readString(session.session_number, id),
          sub_lots_created: existingSublots.length,
          duration_minutes: readNumber(session.duration_minutes),
          settlement_id: null,
          replayed: true,
        },
        session,
        subLots: existingSublots,
        stockLots: existingStock,
        stockMovements: [],
        settlement: null,
      };
    }

    if (session.status !== "EN_COURS" && session.status !== "PAUSE") {
      throw badRequest("TRIAGE_SESSION_NOT_CLOSABLE", "Seule une session EN_COURS ou en PAUSE peut etre cloturee.");
    }

    const parentWeightKg = readNumber(session.parent_weight_kg);
    const weightExtraKg = readNumber(session.weight_extra_kg);
    const weightCat1Kg = readNumber(session.weight_cat1_kg);
    const weightCat2Kg = readNumber(session.weight_cat2_kg);
    const weightRejectKg = readNumber(session.weight_reject_kg);
    // Unaccounted process loss (not REJETE grade). Defaults to session.waste_kg or 0.
    const wasteKg = readNumber(payload.waste_kg, readNumber((session as Record<string, unknown>).waste_kg, 0));
    if ([weightExtraKg, weightCat1Kg, weightCat2Kg, weightRejectKg, wasteKg].some((value) => value < 0)) throw badRequest('TRIAGE_WEIGHTS_INVALID', 'Les quantités de triage doivent être non négatives.');

    if (parentWeightKg <= 0) {
      throw badRequest(
        "TRIAGE_PARENT_WEIGHT_REQUIRED",
        "Le poids parent est requis pour clôturer le triage avec un bilan matière.",
      );
    }

    // REJETE is a graded output stream (destination DESTRUCTION), not
    // unaccounted waste — counting it as both would double-count for costing.
    // Gate 2: triage close enforces mass balance at the domain boundary.
    const balance = assertMassBalanceClosed(
      {
        inputKg: parentWeightKg,
        outputsKg: [weightExtraKg, weightCat1Kg, weightCat2Kg, weightRejectKg],
        wasteKg,
      },
      {
        tolerancePct: await loadConfiguredMassBalanceTolerancePct(),
        mode: "enforce",
        context: `triage ${id}`,
      },
    );

    const now = nowIso();
    const durationMinutes = session.started_at
      ? Math.round((Date.now() - new Date(session.started_at).getTime()) / 60_000)
      : 0;
    const yieldKgPerHour = durationMinutes > 0
      ? round1(readNumber(session.total_sorted_kg, balance.accountedKg) / (durationMinutes / 60))
      : null;

    const parentLotId = await lotLifecycleService.resolveReceptionLotId({
      lotNumber: readString(session.parent_lot_number),
      receptionId: readString(session.parent_reception_id),
    });
    const parentLot = parentLotId
      ? (sanitizeDocument(
          await getCollectionModel("reception_lots").findOne({ id: parentLotId }).lean().exec(),
        ) as Record<string, unknown> | null)
      : null;
    const parentStock = await manufacturingInput(readString(session.parent_lot_number), readString((session as Record<string, unknown>).stock_lot_id) || undefined);
    const parentUnitCost = stockUnitCost(parentStock, parentLot);
    const materialCostTnd = parentUnitCost === null ? 0 : money(parentUnitCost * parentWeightKg);
    const rates = await loadCostingRates();
    const absorbed = absorbStandardCosts({
      materialCostTnd,
      workerCount: readNumber(session.worker_count),
      durationMinutes,
      energyKwh: readNumber((session as Record<string, unknown>).energy_kwh),
      outputKg: weightExtraKg + weightCat1Kg + weightCat2Kg,
      rates,
    });
    const inputCostTnd = absorbed.totalCostTnd;
    const costAllocation = allocateCostByWeight({
      inputCostTnd,
      outputs: [
        { id: "EXTRA", weightKg: weightExtraKg, valueWeight: 1 },
        { id: "CATEGORIE_I", weightKg: weightCat1Kg, valueWeight: 1 },
        { id: "CATEGORIE_II", weightKg: weightCat2Kg, valueWeight: 1 },
        { id: "REJETE", weightKg: weightRejectKg, valueWeight: 0 },
      ],
    });
    const costByGrade = Object.fromEntries(
      costAllocation.streams.map((stream) => [stream.id, stream]),
    );

    const claimed = await TriageSessions()
      .updateOne(
        { id, status: { $in: ["EN_COURS", "PAUSE"] } },
        {
          $set: {
            status: "TERMINE",
            ended_at: now,
            duration_minutes: durationMinutes,
            yield_kg_per_hour: yieldKgPerHour,
            total_sorted_kg: readNumber(session.total_sorted_kg, balance.accountedKg),
            waste_kg: wasteKg > 0 ? wasteKg : 0,
            mass_balance_variance_pct: balance.variancePct,
            input_cost_tnd: parentUnitCost === null ? null : inputCostTnd,
            material_cost_tnd: parentUnitCost === null ? null : absorbed.materialCostTnd,
            cost_coverage: parentUnitCost === null ? 'MISSING_MATERIAL' : 'COMPLETE',
            input_stock_lot_id: parentStock.id,
            labour_cost_tnd: absorbed.labourCostTnd > 0 ? absorbed.labourCostTnd : null,
            overhead_cost_tnd: absorbed.overheadCostTnd > 0 ? absorbed.overheadCostTnd : null,
            cost_basis: "standard",
            updated_at: now,
          },
        },
      )
      .exec();
    if (Number(claimed.modifiedCount || 0) !== 1) {
      return this.closeTriageSession(id, payload);
    }

    // Gate 2: consume parent MP projection before minting graded WIP.
    const parentLotNumber = readString(session.parent_lot_number);
    if (!parentStock?.id) {
      await TriageSessions()
        .updateOne({ id }, { $set: { status: session.status, ended_at: null, updated_at: now } })
        .exec();
      throw badRequest(
        "TRIAGE_PARENT_STOCK_NOT_FOUND",
        `Aucun lot de stock parent disponible pour ${parentLotNumber || parentLotId || id}.`,
        { parentLotId, parentLotNumber },
      );
    }

    let parentConsumed = false;
    const stockLots: Record<string, unknown>[] = [];
    const stockMovements: Record<string, unknown>[] = [];
    const subLots: TriageSubLotRow[] = [];
    let sublotsInserted = false;

    try {
      await consumeStockLotKg(String(parentStock.id), parentWeightKg, now);
      parentConsumed = true;

      const consumeMovement = await prepareInsertDocument("stock_movements", {
        movement_type: "CONSOMMATION",
        lot_id: parentStock.id,
        product_id: parentStock.product_id ?? null,
        quantity: parentWeightKg,
        unit: parentStock.unit ?? "kg",
        document_type: "TRIAGE_CLOSE",
        document_reference: readString(session.session_number, id),
        request_id: `triage:${id}:consume`,
        performed_by: readString(session.created_by) || null,
        notes: `Consommation parent triage ${parentWeightKg} kg — ${readString(session.session_number, id)}`,
        created_at: now,
      });
      stockMovements.push(sanitizeDocument(consumeMovement));

      const gradeMap: Array<{ grade: TriageGrade; weight_kg: number }> = [
        { grade: "EXTRA", weight_kg: weightExtraKg },
        { grade: "CATEGORIE_I", weight_kg: weightCat1Kg },
        { grade: "CATEGORIE_II", weight_kg: weightCat2Kg },
        { grade: "REJETE", weight_kg: weightRejectKg },
      ];

      for (const item of gradeMap.filter((entry) => entry.weight_kg > 0)) {
        const allocated = costByGrade[item.grade];
        const subLot = await prepareInsertDocument("triage_sublots", {
          session_id: id,
          parent_reception_id: readString(session.parent_reception_id) || "",
          parent_lot_number: readString(session.parent_lot_number),
          grade: item.grade,
          lot_number: `${readString(session.parent_lot_number)}-${readString(session.session_number, id)}${SUBLOT_SUFFIX[item.grade]}`,
          weight_kg: item.weight_kg,
          percent_of_parent: readNumber(session.parent_weight_kg) > 0
            ? round1((item.weight_kg / readNumber(session.parent_weight_kg)) * 100)
            : 0,
          destination: SUBLOT_DESTINATION[item.grade],
          qr_label_url: null,
          cost_tnd: parentUnitCost === null ? null : allocated?.costTnd ?? null,
          cost_tnd_per_kg: parentUnitCost === null ? null : allocated?.costTndPerKg ?? null,
          cost_coverage: parentUnitCost === null ? 'MISSING_MATERIAL' : 'COMPLETE',
          created_at: now,
        });
        subLots.push(sanitizeDocument(subLot) as TriageSubLotRow);
      }

      if (subLots.length > 0) {
        await TriageSublots().create(subLots);
        sublotsInserted = true;
      }

      // Graded packaging streams are released by the triage decision itself.
      for (const subLot of subLots.filter((entry) => entry.destination !== "DESTRUCTION")) {
        const stockLot = await prepareInsertDocument("stock_lots", {
          lot_number: subLot.lot_number,
          product_id: null,
          source_reception_id: readString(subLot.parent_reception_id) || null,
          source_lot_internal: readString(subLot.parent_lot_number) || null,
          reception_lot_id: parentLotId || null,
          triage_session_id: id,
          triage_sublot_id: subLot.id ?? null,
          source_stage: "TRIAGE",
          parent_stock_lot_id: parentStock.id,
          category: "WIP",
          variety: readString(session.variety) || null,
          origin_country: "TN",
          initial_quantity: readNumber(subLot.weight_kg),
          current_quantity: readNumber(subLot.weight_kg),
          unit: "kg",
          status: "VALIDATED",
          reception_date: now.slice(0, 10),
          location_id: null,
          batch_id: null,
          cost_tnd_per_kg: (subLot as Record<string, unknown>).cost_tnd_per_kg ?? null,
          cost_tnd: (subLot as Record<string, unknown>).cost_tnd ?? null,
          created_by: readString(session.created_by) || null,
          created_at: now,
          updated_at: now,
        });
        stockLots.push(sanitizeDocument(stockLot));
      }

      if (stockLots.length > 0) {
        await StockLots().create(stockLots);
      }

      for (const stockLot of stockLots) {
        const movement = await prepareInsertDocument("stock_movements", {
          movement_type: "RECEPTION",
          lot_id: stockLot.id,
          product_id: null,
          quantity: readNumber(stockLot.initial_quantity),
          unit: readString(stockLot.unit) || "kg",
          document_type: "TRIAGE_CLOSE",
          document_reference: readString(session.session_number, id),
          request_id: `triage:${id}:output:${String(stockLot.lot_number || stockLot.id)}`,
          performed_by: readString(session.created_by) || null,
          notes: `Entree stock triage — ${readString(session.session_number, id)}`,
          created_at: now,
        });
        stockMovements.push(sanitizeDocument(movement));
      }

      if (stockMovements.length > 0) {
        await StockMovements().create(stockMovements);
      }
    } catch (error) {
      if (isAtomicTransaction()) throw error;
      if (stockMovements.length > 0) {
        await StockMovements()
          .deleteMany({ id: { $in: stockMovements.map((row) => row.id).filter(Boolean) } })
          .exec();
      }
      if (stockLots.length > 0) {
        await StockLots()
          .deleteMany({ id: { $in: stockLots.map((row) => row.id).filter(Boolean) } })
          .exec();
      }
      if (sublotsInserted) {
        await TriageSublots().deleteMany({ session_id: id }).exec();
      }
      if (parentConsumed) {
        await creditStockLotKg(String(parentStock.id), parentWeightKg, now);
      }
      await TriageSessions()
        .updateOne({ id }, { $set: { status: session.status, ended_at: null, updated_at: now } })
        .exec();
      throw error;
    }

    if (parentLotId) {
      await lotLifecycleService.recordStageSafe({
        lotId: parentLotId,
        toStage: "TRIAGE",
        collection: "triage_sessions",
        actorId: readString(session.created_by) || null,
        payload: {
          session_id: id,
          session_number: readString(session.session_number, id),
          sub_lots: subLots.map((row) => row.lot_number),
          input_cost_tnd: inputCostTnd > 0 ? inputCostTnd : null,
          mass_balance_variance_pct: balance.variancePct,
        },
        relatedIds: stockLots.map((row) => String(row.id || "")).filter(Boolean),
        route: "PREMIUM_WHOLE",
      });
      await lotLifecycleService.recordMassBalanceSafe({
        lotId: parentLotId,
        collection: "triage_sessions",
        actorId: readString(session.created_by) || null,
        balance,
        context: `triage ${readString(session.session_number, id)}`,
      });
    }

    const settlement = await this.settlementService.createFromTriageSafe(
      id,
      readString(session.created_by) || null,
    );

    return {
      data: {
        session_number: readString(session.session_number, id),
        sub_lots_created: subLots.length,
        duration_minutes: durationMinutes,
        settlement_id: settlement?.id ?? null,
      },
      session: sanitizeDocument(await TriageSessions().findOne({ id }).lean().exec()) as TriageSessionRow | null,
      subLots,
      stockLots,
      stockMovements,
      settlement,
    };
  }

  async toggleTriageRunState(id: string, payload: Record<string, unknown>) {
    const session = sanitizeDocument(await TriageSessions().findOne({ id }).lean().exec()) as TriageSessionRow | null;
    if (!session) throw notFound("TRIAGE_SESSION_NOT_FOUND", "Session de triage introuvable.");

    const action = readString(payload.action);
    const nextStatus: TriageSessionStatus =
      action === "PAUSE"
        ? "PAUSE"
        : action === "RESUME"
          ? "EN_COURS"
          : session.status === "EN_COURS"
            ? "PAUSE"
            : "EN_COURS";

    await TriageSessions().updateOne(
      { id },
      { $set: { status: nextStatus, updated_at: nowIso() } },
    ).exec();

    return {
      data: { status: nextStatus },
      session: sanitizeDocument(await TriageSessions().findOne({ id }).lean().exec()) as TriageSessionRow | null,
    };
  }

  async getTriageKpis() {
    const rows = sanitizeDocument(
      await TriageSessions()
        .find({})
        .select("status extra_percent cat1_percent cat2_percent reject_percent yield_kg_per_hour quality_score_percent total_sorted_kg")
        .sort({ created_at: -1 })
        .limit(200)
        .lean()
        .exec(),
    ) as TriageSessionRow[];

    const active = rows.filter((row) => row.status === "EN_COURS" || row.status === "PAUSE").length;
    const completed = rows.filter((row) => row.status === "TERMINE");
    const avgExtra = completed.length > 0
      ? round1(completed.reduce((sum, row) => sum + readNumber(row.extra_percent), 0) / completed.length)
      : null;
    const avgReject = completed.length > 0
      ? round1(completed.reduce((sum, row) => sum + readNumber(row.reject_percent), 0) / completed.length)
      : null;
    const totalSortedKg = rows.reduce((sum, row) => sum + readNumber(row.total_sorted_kg), 0);

    return {
      active_count: active,
      completed_count: completed.length,
      avg_extra_pct: avgExtra,
      avg_reject_pct: avgReject,
      total_sorted_kg: totalSortedKg,
    };
  }

  async getLotTraceability(lotNumber: string) {
    return buildLotTraceabilityDossier(lotNumber);
  }

  async getLotGenealogy(lotNumber: string) {
    const dossier = await buildLotTraceabilityDossier(lotNumber);
    return buildGenealogyFromDossier(dossier as Record<string, unknown>);
  }

  async acknowledgePhase2Alert(id: string, readBy: string) {
    const notification = sanitizeDocument(await Notifications().findOne({ id }).lean().exec()) as NotificationRow | null;
    if (!notification) throw notFound("PHASE2_ALERT_NOT_FOUND", "Alerte Phase 2 introuvable.");

    const code = readString(notification.notification_type, notification.type);
    if (!PHASE2_ALERT_CODES.includes(code as (typeof PHASE2_ALERT_CODES)[number])) {
      throw badRequest("NOT_PHASE2_ALERT", "Cette notification n'appartient pas au centre d'alertes Phase 2.");
    }

    const readAt = nowIso();
    await Notifications().updateOne(
      { id },
      {
        $set: {
          is_read: true,
          read_at: readAt,
          read_by: readString(readBy) || "operator",
          updated_at: readAt,
        },
      },
    ).exec();

    return sanitizeDocument(await Notifications().findOne({ id }).lean().exec()) as NotificationRow | null;
  }

  async acknowledgeAllPhase2Alerts(readBy: string) {
    const filter = {
      is_read: { $ne: true },
      $or: [
        { notification_type: { $in: PHASE2_ALERT_CODES } },
        { type: { $in: PHASE2_ALERT_CODES } },
      ],
    };

    const unread = sanitizeDocument(await Notifications().find(filter).lean().exec()) as NotificationRow[];
    const ids = unread.map((row) => String(row.id || "")).filter(Boolean);
    if (ids.length === 0) {
      return {
        data: [] as string[],
        notifications: [] as NotificationRow[],
      };
    }

    const readAt = nowIso();
    await Notifications().updateMany(
      { id: { $in: ids } },
      {
        $set: {
          is_read: true,
          read_at: readAt,
          read_by: readString(readBy) || "operator",
          updated_at: readAt,
        },
      },
    ).exec();

    return {
      data: ids,
      notifications: sanitizeDocument(
        await Notifications().find({ id: { $in: ids } }).lean().exec(),
      ) as NotificationRow[],
    };
  }
}
