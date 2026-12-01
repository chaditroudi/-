import { Injectable } from "@nestjs/common";

import { badRequest, conflict, notFound } from "../../core/app-error.js";
import { prepareInsertDocument } from "../../db/defaults.js";
import { getCollectionModel, sanitizeDocument } from "../../db/dynamic-model.js";
import { lotLifecycleService } from "../trust/lot-lifecycle.service.js";
import {
  assertMassBalanceClosed,
  loadConfiguredMassBalanceTolerancePct,
} from "../trust/mass-balance.js";
import { absorbStandardCosts } from "../costing/cost-allocation.js";
import { loadCostingRates } from "../costing/costing-rates.js";
import { emitNotification } from "../notifications/notification-emitter.js";
import { autoReorderOnStockChange } from "../purchasing/stock-reorder.service.js";
import { consumeStockLotKg, creditStockLotKg } from "../stock/stock-quantity.js";
import {
  PLACEHOLDER_GS1_COMPANY_PREFIX,
  generateSSCC,
  normalizeGs1Prefix,
} from "./gs1-sscc.js";

type LabelStatus = "BROUILLON" | "VALIDE" | "ARCHIVE";
type PackagingOrderStatus = "PLANIFIE" | "EN_COURS" | "PAUSE" | "TERMINE" | "ANNULE";

type PackagingBomRow = Record<string, unknown> & {
  id?: string;
  is_active?: boolean | null;
};

type LabelTemplateRow = Record<string, unknown> & {
  id?: string;
  status?: LabelStatus | null;
  is_active?: boolean | null;
};

type PrivateLabelClientRow = Record<string, unknown> & {
  id?: string;
  active?: boolean | null;
};

type PackagingOrderRow = Record<string, unknown> & {
  id?: string;
  order_number?: string;
  status?: PackagingOrderStatus | null;
  source_sublot_id?: string | null;
  source_lot_number?: string | null;
  target_units?: number | null;
  produced_units?: number | null;
  created_by?: string | null;
  bom_name?: string | null;
  grade?: string | null;
  label_template_id?: string | null;
};

type PackagingPaletteRow = Record<string, unknown> & {
  id?: string;
  order_id?: string | null;
  palette_number?: string | null;
  status?: string | null;
  net_weight_kg?: number | null;
  storage_location_id?: string | null;
};

type TriageSubLotRow = Record<string, unknown> & {
  id?: string;
  lot_number?: string | null;
  grade?: string | null;
  weight_kg?: number | null;
  destination?: string | null;
  origin_country?: string | null;
  parent_reception_id?: string | null;
  parent_lot_number?: string | null;
  variety?: string | null;
};

const PackagingBoms = () => getCollectionModel("packaging_bom");
const LabelTemplates = () => getCollectionModel("label_templates");
const PrivateLabelClients = () => getCollectionModel("private_label_clients");
const PackagingOrders = () => getCollectionModel("packaging_orders");
const PackagingPalettes = () => getCollectionModel("packaging_palettes");
const TriageSublots = () => getCollectionModel("triage_sublots");
const StockLots = () => getCollectionModel("stock_lots");
const StockMovements = () => getCollectionModel("stock_movements");
const AuditLogs = () => getCollectionModel("system_audit_logs");

/** Statuses that may be consumed into a packaging order. Quarantine and rejection stay blocked. */
const PACKAGING_CONSUMABLE_STATUSES = new Set([
  "RELEASED",
  "VALIDATED",
  "STOCK_LIBERE",
  "LIBERE",
]);

const readNumber = (value: unknown, fallback = 0) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const readString = (...values: unknown[]) => {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }
  return "";
};

const computeTargetUnits = (sourceWeightKg: number, netWeightG: number) =>
  Math.floor((sourceWeightKg * 1000) / netWeightG);

const computePaletteGrossWeightKg = (
  boxCount: number,
  grossWeightG: number,
  palletWeightKg = 25,
) => Number((((boxCount * grossWeightG) / 1000) + palletWeightKg).toFixed(2));

const loadGs1CompanyPrefix = async () => {
  try {
    const { SiteSettingsModel } = await import("../../models/site-settings.model.js");
    const doc = (await SiteSettingsModel.findOne({ id: "global" }).lean().exec()) as {
      documents?: { gs1_company_prefix?: string | null };
    } | null;
    return normalizeGs1Prefix(doc?.documents?.gs1_company_prefix);
  } catch {
    return normalizeGs1Prefix(null);
  }
};

const nowIso = () => new Date().toISOString();
const todayIsoDate = () => nowIso().slice(0, 10);
const todayCompact = () => todayIsoDate().replace(/-/g, "");

const nextPackagingOrderNumber = async () => {
  const dayStart = `${todayIsoDate()}T00:00:00.000Z`;
  const seq = (await PackagingOrders().countDocuments({ created_at: { $gte: dayStart } }).exec()) + 1;
  return `PKG-${todayCompact()}-${String(seq).padStart(3, "0")}`;
};

const nextPaletteNumber = async () => {
  const dayStart = `${todayIsoDate()}T00:00:00.000Z`;
  const seq = (await PackagingPalettes().countDocuments({ created_at: { $gte: dayStart } }).exec()) + 1;
  return `PAL-${todayCompact()}-${String(seq).padStart(3, "0")}`;
};

const createPackagingNotification = async (input: {
  notification_type: string;
  title: string;
  message: string;
  severity: "info" | "warning" | "error" | "success";
  entity_type?: string | null;
  entity_id?: string | null;
  metadata?: Record<string, unknown> | null;
}) => {
  await emitNotification({
    notificationType: input.notification_type,
    category: "packaging",
    space: "packaging",
    title: input.title,
    message: input.message,
    severity: input.severity,
    entityType: input.entity_type ?? null,
    entityId: input.entity_id ?? null,
    metadata: input.metadata ?? null,
  });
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

@Injectable()
export class PackagingService {
  async listBoms() {
    return sanitizeDocument(
      await PackagingBoms().find({}).sort({ name: 1 }).lean().exec(),
    ) as PackagingBomRow[];
  }

  async createBom(payload: Record<string, unknown>) {
    const now = nowIso();
    const bom = await prepareInsertDocument("packaging_bom", {
      ...payload,
      is_active: true,
      created_at: now,
      updated_at: now,
    });
    await PackagingBoms().create([bom]);
    return sanitizeDocument(bom);
  }

  async updateBom(id: string, payload: Record<string, unknown>) {
    const existing = await PackagingBoms().findOne({ id }).lean().exec();
    if (!existing) throw notFound("PACKAGING_BOM_NOT_FOUND", "Nomenclature introuvable.");

    await PackagingBoms().updateOne(
      { id },
      {
        $set: {
          ...cleanPatch(payload, ["id", "created_at"]),
          updated_at: nowIso(),
        },
      },
    ).exec();

    return sanitizeDocument(await PackagingBoms().findOne({ id }).lean().exec());
  }

  async toggleBomActive(id: string, isActive: boolean) {
    const existing = await PackagingBoms().findOne({ id }).lean().exec();
    if (!existing) throw notFound("PACKAGING_BOM_NOT_FOUND", "Nomenclature introuvable.");

    await PackagingBoms().updateOne(
      { id },
      { $set: { is_active: !isActive, updated_at: nowIso() } },
    ).exec();

    return sanitizeDocument(await PackagingBoms().findOne({ id }).lean().exec());
  }

  async listLabelTemplates(status?: LabelStatus) {
    const query = status ? { status } : {};
    return sanitizeDocument(
      await LabelTemplates().find(query).sort({ name: 1 }).lean().exec(),
    ) as LabelTemplateRow[];
  }

  async createLabelTemplate(payload: Record<string, unknown>) {
    const now = nowIso();
    const template = await prepareInsertDocument("label_templates", {
      ...payload,
      status: "BROUILLON" as LabelStatus,
      approved_by: null,
      approved_at: null,
      is_active: false,
      created_at: now,
      updated_at: now,
    });
    await LabelTemplates().create([template]);
    return sanitizeDocument(template);
  }

  async updateLabelTemplate(id: string, payload: Record<string, unknown>) {
    const existing = await LabelTemplates().findOne({ id }).lean().exec();
    if (!existing) throw notFound("LABEL_TEMPLATE_NOT_FOUND", "Modèle d'étiquette introuvable.");

    await LabelTemplates().updateOne(
      { id },
      {
        $set: {
          ...cleanPatch(payload, ["id", "created_at"]),
          updated_at: nowIso(),
        },
      },
    ).exec();

    return sanitizeDocument(await LabelTemplates().findOne({ id }).lean().exec());
  }

  async approveLabelTemplate(id: string, approvedBy: string) {
    if (!readString(approvedBy)) {
      throw badRequest("APPROVER_REQUIRED", "approved_by est requis.");
    }

    const existing = await LabelTemplates().findOne({ id }).lean().exec();
    if (!existing) throw notFound("LABEL_TEMPLATE_NOT_FOUND", "Modèle d'étiquette introuvable.");

    await LabelTemplates().updateOne(
      { id },
      {
        $set: {
          status: "VALIDE",
          approved_by: approvedBy,
          approved_at: nowIso(),
          is_active: true,
          updated_at: nowIso(),
        },
      },
    ).exec();

    return sanitizeDocument(await LabelTemplates().findOne({ id }).lean().exec());
  }

  async archiveLabelTemplate(id: string) {
    const existing = await LabelTemplates().findOne({ id }).lean().exec();
    if (!existing) throw notFound("LABEL_TEMPLATE_NOT_FOUND", "Modèle d'étiquette introuvable.");

    await LabelTemplates().updateOne(
      { id },
      { $set: { status: "ARCHIVE", is_active: false, updated_at: nowIso() } },
    ).exec();

    return sanitizeDocument(await LabelTemplates().findOne({ id }).lean().exec());
  }

  async listPrivateLabelClients() {
    return sanitizeDocument(
      await PrivateLabelClients().find({}).sort({ name: 1 }).lean().exec(),
    ) as PrivateLabelClientRow[];
  }

  async createPrivateLabelClient(payload: Record<string, unknown>) {
    const now = nowIso();
    const client = await prepareInsertDocument("private_label_clients", {
      ...payload,
      active: true,
      created_at: now,
      updated_at: now,
    });
    await PrivateLabelClients().create([client]);
    return sanitizeDocument(client);
  }

  async togglePrivateLabelClient(id: string, active: boolean) {
    const existing = await PrivateLabelClients().findOne({ id }).lean().exec();
    if (!existing) throw notFound("PRIVATE_LABEL_CLIENT_NOT_FOUND", "Client marque blanche introuvable.");

    await PrivateLabelClients().updateOne(
      { id },
      { $set: { active: !active, updated_at: nowIso() } },
    ).exec();

    return sanitizeDocument(await PrivateLabelClients().findOne({ id }).lean().exec());
  }

  async listAvailableSublots() {
    const [sublots, orders] = await Promise.all([
      sanitizeDocument(
        await TriageSublots()
          .find({ destination: { $in: ["CONDITIONNEMENT_PREMIUM", "CONDITIONNEMENT_STANDARD"] } })
          .sort({ created_at: -1 })
          .lean()
          .exec(),
      ) as Promise<TriageSubLotRow[]>,
      sanitizeDocument(
        await PackagingOrders().find({}).sort({ created_at: -1 }).lean().exec(),
      ) as Promise<PackagingOrderRow[]>,
    ]);

    const usedIds = new Set(
      orders
        .filter((order) => String(order.status || "") !== "ANNULE")
        .map((order) => String(order.source_sublot_id || ""))
        .filter(Boolean),
    );

    return sublots.filter((sublot) => !usedIds.has(String(sublot.id || "")));
  }

  async listOrders(status?: PackagingOrderStatus) {
    const rows = sanitizeDocument(
      await PackagingOrders().find({}).sort({ created_at: -1 }).limit(200).lean().exec(),
    ) as PackagingOrderRow[];

    return status ? rows.filter((row) => row.status === status) : rows;
  }

  async createOrder(payload: Record<string, unknown>) {
    const clientRequestId = readString(payload.client_request_id);
    if (clientRequestId) {
      const existing = sanitizeDocument(
        await PackagingOrders().findOne({ client_request_id: clientRequestId }).lean().exec(),
      ) as PackagingOrderRow | null;
      if (existing?.id) {
        const movement = sanitizeDocument(
          await StockMovements().findOne({
            request_id: `packaging:${clientRequestId}`,
            movement_type: "CONSOMMATION",
          }).lean().exec(),
        ) as Record<string, unknown> | null;
        if (!movement?.id) {
          throw badRequest(
            "PACKAGING_CONSUMPTION_INCOMPLETE",
            "A previous packaging request created an order without a stock movement. Retry is blocked until that order is reconciled.",
            { orderId: existing.id, clientRequestId },
          );
        }
        return existing;
      }
    }

    const sourceLotNumber = readString(payload.source_lot_number);
    const consumeKg = readNumber(payload.source_weight_kg);
    if (!sourceLotNumber) {
      throw badRequest("SOURCE_LOT_REQUIRED", "Un ordre de conditionnement exige un lot triage source.");
    }
    if (consumeKg <= 0) {
      throw badRequest(
        "SOURCE_WEIGHT_REQUIRED",
        "source_weight_kg doit être > 0 pour consommer le lot triage.",
      );
    }

    const stockLot = sanitizeDocument(
      await StockLots()
        .findOne({ lot_number: sourceLotNumber, source_stage: "TRIAGE" })
        .lean()
        .exec(),
    ) as Record<string, unknown> | null;
    if (!stockLot?.id) {
      throw badRequest(
        "TRIAGE_STOCK_NOT_FOUND",
        `Aucun lot de stock triage pour ${sourceLotNumber}. L'ordre n'est pas créé.`,
        { sourceLotNumber },
      );
    }

    const lotStatus = readString(stockLot.status).toUpperCase();
    if (!PACKAGING_CONSUMABLE_STATUSES.has(lotStatus)) {
      throw badRequest(
        "LOT_NOT_CONSUMABLE",
        `Le lot ${sourceLotNumber} n'est pas libéré pour le conditionnement (statut: ${lotStatus || "inconnu"}).`,
        { lotId: stockLot.id, status: lotStatus },
      );
    }

    const availableKg = readNumber(stockLot.current_quantity);
    if (consumeKg > availableKg + 0.001) {
      throw badRequest(
        "INSUFFICIENT_STOCK",
        `Poids demandé (${consumeKg} kg) supérieur au stock disponible (${availableKg} kg) sur ${sourceLotNumber}.`,
        { consumeKg, availableKg, lotId: stockLot.id },
      );
    }

    const orderNumber = await nextPackagingOrderNumber();
    const targetUnits = computeTargetUnits(consumeKg, readNumber(payload.bom_net_weight_g));
    const now = nowIso();

    const order = await prepareInsertDocument("packaging_orders", {
      client_request_id: clientRequestId || null,
      order_number: orderNumber,
      status: "PLANIFIE" as PackagingOrderStatus,
      source_sublot_id: payload.source_sublot_id,
      source_lot_number: payload.source_lot_number,
      source_weight_kg: readNumber(payload.source_weight_kg),
      grade: payload.grade,
      bom_id: payload.bom_id,
      bom_name: payload.bom_name,
      bom_format: payload.bom_format,
      label_template_id: payload.label_template_id,
      label_template_name: payload.label_template_name,
      target_units: targetUnits,
      produced_units: 0,
      rejected_units: 0,
      checkweigher_count: 0,
      checkweigher_failures: 0,
      metal_detector_failures: 0,
      line: payload.line,
      planned_at: payload.planned_at,
      operator_name: payload.operator_name,
      chef_ligne: payload.chef_ligne ?? null,
      worker_count: readNumber(payload.worker_count),
      notes: payload.notes ?? null,
      started_at: null,
      ended_at: null,
      duration_minutes: null,
      created_by: payload.created_by ?? null,
      created_at: now,
      updated_at: now,
    });

    let orderInserted = false;
    let stockApplied = false;
    let consumedAfter = availableKg;
    let movementId: string | null = null;

    const rollbackConsumption = async () => {
      if (movementId) {
        await StockMovements().deleteMany({ id: movementId }).exec();
      }
      if (stockApplied) {
        await creditStockLotKg(String(stockLot.id), consumeKg, now);
      }
      if (orderInserted) {
        await PackagingOrders().deleteMany({ id: order.id }).exec();
        await AuditLogs().deleteMany({ entity_id: order.id, action: "PACKAGING_CONSUMPTION" }).exec();
      }
    };

    try {
      await PackagingOrders().create([order]);
      orderInserted = true;

      // Gate 2: CAS consumption — concurrent packaging cannot double-spend the triage lot.
      const change = await consumeStockLotKg(String(stockLot.id), consumeKg, now);
      stockApplied = true;
      consumedAfter = change.after;

      const movement = await prepareInsertDocument("stock_movements", {
        movement_type: "CONSOMMATION",
        lot_id: stockLot.id,
        product_id: stockLot.product_id ?? null,
        quantity: consumeKg,
        unit: stockLot.unit ?? "kg",
        document_type: "PACKAGING_ORDER",
        document_reference: order.order_number,
        request_id: clientRequestId ? `packaging:${clientRequestId}` : null,
        performed_by: order.created_by ?? null,
        notes: `Consommation ${consumeKg} kg par OF ${order.order_number}`,
        created_at: now,
      });
      movementId = String(movement.id || "");
      await StockMovements().create([movement]);

      const audit = await prepareInsertDocument("system_audit_logs", {
        action: "PACKAGING_CONSUMPTION",
        entity_type: "packaging_order",
        entity_id: order.id,
        actor_id: order.created_by ?? null,
        summary: `OF ${order.order_number} consomme ${consumeKg} kg du lot ${sourceLotNumber}.`,
        metadata: {
          lot_id: stockLot.id,
          movement_id: movementId,
          quantity_kg: consumeKg,
          remaining_kg: consumedAfter,
          client_request_id: clientRequestId || null,
        },
        created_at: now,
      });
      await AuditLogs().create([audit]);
    } catch (error) {
      await rollbackConsumption();
      throw error;
    }

    try {
      await autoReorderOnStockChange([readString(stockLot.product_id)], readString(order.created_by) || null);
    } catch (error) {
      console.error("[Packaging] threshold reorder after consumption failed:", error);
    }

    return sanitizeDocument(order);
  }

  async startOrder(id: string, labelStatus: LabelStatus) {
    const existing = await PackagingOrders().findOne({ id }).lean().exec();
    if (!existing) throw notFound("PACKAGING_ORDER_NOT_FOUND", "Ordre de conditionnement introuvable.");

    if (labelStatus !== "VALIDE") {
      await createPackagingNotification({
        notification_type: "AL-PKG-03",
        title: "Démarrage OF avec étiquette non validée",
        message: `Tentative de démarrage de l'OF ${String((existing as any)?.order_number || id)} avec une étiquette non validée.`,
        severity: "warning",
        entity_type: "packaging_order",
        entity_id: id,
      });
      throw badRequest("LABEL_NOT_VALIDATED", "L'étiquette doit être validée (statut VALIDE) avant le démarrage.");
    }

    await PackagingOrders().updateOne(
      { id },
      { $set: { status: "EN_COURS", started_at: nowIso(), updated_at: nowIso() } },
    ).exec();

    return sanitizeDocument(await PackagingOrders().findOne({ id }).lean().exec());
  }

  async updateProgress(id: string, payload: Record<string, unknown>) {
    const existing = sanitizeDocument(await PackagingOrders().findOne({ id }).lean().exec()) as PackagingOrderRow | null;
    if (!existing) throw notFound("PACKAGING_ORDER_NOT_FOUND", "Ordre de conditionnement introuvable.");

    const checkweigherCount = readNumber(payload.checkweigher_count);
    const checkweigherFailures = readNumber(payload.checkweigher_failures);
    const metalDetectorFailures = readNumber(payload.metal_detector_failures);
    const orderNumber = readString(payload.order_number, existing.order_number, id);

    if (metalDetectorFailures > 0) {
      await createPackagingNotification({
        notification_type: "AL-PKG-02",
        title: `Détection métal — OF ${orderNumber}`,
        message: `Détection métal enregistrée sur l'OF ${orderNumber}. Arrêt immédiat requis.`,
        severity: "error",
        entity_type: "packaging_order",
        entity_id: id,
        metadata: { metal_detector_failures: metalDetectorFailures },
      });
    }

    if (checkweigherCount > 0 && checkweigherFailures / checkweigherCount > 0.02) {
      await createPackagingNotification({
        notification_type: "AL-PKG-01",
        title: `Taux d'échec pondéral élevé — OF ${orderNumber}`,
        message: `Taux d'échec pondéral ${((checkweigherFailures / checkweigherCount) * 100).toFixed(1)}% sur l'OF ${orderNumber}.`,
        severity: "warning",
        entity_type: "packaging_order",
        entity_id: id,
        metadata: {
          checkweigher_count: checkweigherCount,
          checkweigher_failures: checkweigherFailures,
        },
      });
    }

    await PackagingOrders().updateOne(
      { id },
      {
        $set: {
          produced_units: readNumber(payload.produced_units),
          rejected_units: readNumber(payload.rejected_units),
          checkweigher_count: checkweigherCount,
          checkweigher_failures: checkweigherFailures,
          metal_detector_failures: metalDetectorFailures,
          updated_at: nowIso(),
        },
      },
    ).exec();

    return sanitizeDocument(await PackagingOrders().findOne({ id }).lean().exec());
  }

  async toggleRunState(id: string, currentStatus: PackagingOrderStatus) {
    const existing = await PackagingOrders().findOne({ id }).lean().exec();
    if (!existing) throw notFound("PACKAGING_ORDER_NOT_FOUND", "Ordre de conditionnement introuvable.");

    const nextStatus = currentStatus === "EN_COURS" ? "PAUSE" : "EN_COURS";
    await PackagingOrders().updateOne(
      { id },
      { $set: { status: nextStatus, updated_at: nowIso() } },
    ).exec();

    return { status: nextStatus };
  }

  async closeOrder(id: string, payload: Record<string, unknown>) {
    const existing = sanitizeDocument(await PackagingOrders().findOne({ id }).lean().exec()) as PackagingOrderRow | null;
    if (!existing) throw notFound("PACKAGING_ORDER_NOT_FOUND", "Ordre de conditionnement introuvable.");

    const startedAt = readString(payload.started_at, existing.started_at);
    if (!startedAt) {
      throw badRequest("START_TIME_REQUIRED", "started_at est requis pour clôturer l'ordre.");
    }

    const producedUnits = readNumber(payload.produced_units, Number(existing.produced_units ?? 0));
    const rejectedUnits = readNumber(payload.rejected_units, Number(existing.rejected_units ?? 0));
    const targetUnits = readNumber(payload.target_units, Number(existing.target_units ?? 0));
    const orderNumber = readString(payload.order_number, existing.order_number, id);
    const sourceWeightKg = readNumber(payload.source_weight_kg, Number(existing.source_weight_kg ?? 0));
    const bomNetWeightG = readNumber(payload.bom_net_weight_g, Number(existing.bom_net_weight_g ?? 0));
    const now = new Date();
    const durationMinutes = Math.round((now.getTime() - new Date(startedAt).getTime()) / 60_000);

    const palettes = sanitizeDocument(
      await PackagingPalettes().find({ order_id: id }).lean().exec(),
    ) as Array<Record<string, unknown>>;
    const producedKg = palettes.reduce((sum, row) => sum + readNumber(row.net_weight_kg), 0);
    const wasteFromRejected =
      bomNetWeightG > 0 ? Number(((rejectedUnits * bomNetWeightG) / 1000).toFixed(3)) : 0;
    const wasteKg = readNumber(payload.waste_kg, wasteFromRejected);

    // Gate 2: packaging close enforces mass balance (legitimate waste must be recorded).
    const balance = assertMassBalanceClosed(
      {
        inputKg: sourceWeightKg,
        outputsKg: [producedKg],
        wasteKg,
      },
      {
        tolerancePct: await loadConfiguredMassBalanceTolerancePct(),
        mode: "enforce",
        context: `OF ${orderNumber}`,
      },
    );

    if (targetUnits > 0 && producedUnits / targetUnits < 0.95) {
      await createPackagingNotification({
        notification_type: "AL-PKG-04",
        title: `Rendement faible — OF ${orderNumber}`,
        message: `Rendement ${((producedUnits / targetUnits) * 100).toFixed(1)}% inférieur à 95% sur l'OF ${orderNumber}.`,
        severity: "warning",
        entity_type: "packaging_order",
        entity_id: id,
      });
    }

    const sourceLot = sanitizeDocument(
      await StockLots()
        .findOne({
          lot_number: readString(existing.source_lot_number),
          source_stage: "TRIAGE",
        })
        .lean()
        .exec(),
    ) as Record<string, unknown> | null;
    const sourceCostPerKg = readNumber(sourceLot?.cost_tnd_per_kg);
    const materialCostTnd = Number((sourceCostPerKg * sourceWeightKg).toFixed(4));

    const bom = existing.bom_id
      ? (sanitizeDocument(
          await PackagingBoms().findOne({ id: existing.bom_id }).lean().exec(),
        ) as Record<string, unknown> | null)
      : null;
    const bomUnitCost = readNumber(bom?.unit_cost_tnd);
    const packagingCostTnd = Number((bomUnitCost * producedUnits).toFixed(4));

    const rates = await loadCostingRates();
    const absorbed = absorbStandardCosts({
      materialCostTnd: materialCostTnd + packagingCostTnd,
      workerCount: readNumber(existing.worker_count),
      durationMinutes,
      energyKwh: 0,
      outputKg: producedKg,
      rates,
    });
    const costTndPerKg =
      producedKg > 0 ? Number((absorbed.totalCostTnd / producedKg).toFixed(4)) : null;

    await PackagingOrders().updateOne(
      { id },
      {
        $set: {
          status: "TERMINE",
          produced_units: producedUnits,
          rejected_units: rejectedUnits,
          produced_kg: producedKg,
          waste_kg: wasteKg,
          mass_balance_variance_pct: balance.variancePct,
          material_cost_tnd: materialCostTnd > 0 ? materialCostTnd : null,
          packaging_cost_tnd: packagingCostTnd > 0 ? packagingCostTnd : null,
          labour_cost_tnd: absorbed.labourCostTnd > 0 ? absorbed.labourCostTnd : null,
          overhead_cost_tnd: absorbed.overheadCostTnd > 0 ? absorbed.overheadCostTnd : null,
          total_cost_tnd: absorbed.totalCostTnd > 0 ? absorbed.totalCostTnd : null,
          cost_tnd_per_kg: costTndPerKg,
          cost_basis: "standard",
          ended_at: now.toISOString(),
          duration_minutes: durationMinutes,
          updated_at: now.toISOString(),
        },
      },
    ).exec();

    const parentLotId = await lotLifecycleService.resolveReceptionLotId({
      lotNumber:
        readString(sourceLot?.source_lot_internal) ||
        readString(existing.source_lot_number),
      receptionId: readString(sourceLot?.source_reception_id),
    });
    if (parentLotId) {
      await lotLifecycleService.recordMassBalanceSafe({
        lotId: parentLotId,
        collection: "packaging_orders",
        balance,
        context: `OF packaging ${orderNumber}`,
      });
    }

    return sanitizeDocument(await PackagingOrders().findOne({ id }).lean().exec());
  }

  async listPalettes(orderId?: string) {
    const query = orderId ? { order_id: orderId } : {};
    const cursor = PackagingPalettes().find(query);
    if (orderId) {
      cursor.sort({ created_at: 1 });
    } else {
      cursor.sort({ created_at: -1 }).limit(500);
    }
    return sanitizeDocument(await cursor.lean().exec()) as PackagingPaletteRow[];
  }

  async createPalette(payload: Record<string, unknown>) {
    const paletteNumber = await nextPaletteNumber();
    const boxCount = readNumber(payload.box_count);
    const grossWeightPerBoxG = readNumber(payload.gross_weight_per_box_g);
    const now = nowIso();
    const grossWeightKg = computePaletteGrossWeightKg(boxCount, grossWeightPerBoxG);
    const netWeightKg = Number((((boxCount * (grossWeightPerBoxG - 50)) / 1000)).toFixed(2));

    const palette = await prepareInsertDocument("packaging_palettes", {
      palette_number: paletteNumber,
      order_id: payload.order_id,
      order_number: payload.order_number,
      status: "EN_COURS",
      bom_id: payload.bom_id,
      box_count: boxCount,
      gross_weight_kg: grossWeightKg,
      net_weight_kg: netWeightKg,
      seal_number: null,
      sealed_by: null,
      sealed_at: null,
      sscc: null,
      storage_location_id: null,
      created_at: now,
      updated_at: now,
    });

    await PackagingPalettes().create([palette]);
    return sanitizeDocument(palette);
  }

  async sealPalette(id: string, payload: Record<string, unknown>, attempt = 0) {
    const existing = sanitizeDocument(await PackagingPalettes().findOne({ id }).lean().exec()) as PackagingPaletteRow | null;
    if (!existing) throw notFound("PACKAGING_PALETTE_NOT_FOUND", "Palette introuvable.");

    const orderId = readString(payload.order_id, existing.order_id);
    const paletteNumber = readString(payload.palette_number, existing.palette_number, id);
    const sealNumber = readString(payload.seal_number, payload.sealNumber);
    const sealedBy = readString(payload.sealed_by, payload.sealedBy);
    const serialCounter = readNumber(payload.serial_counter, Date.now() % 100_000_000);
    const companyPrefix = await loadGs1CompanyPrefix();
    const placeholderPrefix = companyPrefix === PLACEHOLDER_GS1_COMPANY_PREFIX;
    const sscc = placeholderPrefix ? null : generateSSCC(serialCounter, companyPrefix);
    const now = nowIso();
    const previousStatus = readString(existing.status) || "EN_COURS";

    // Idempotent seal: already sealed with finished-goods stock must not mint a second lot.
    if (String(existing.status || "").toUpperCase() === "SCELLE") {
      const lotRef = readString(existing.sscc, existing.palette_number, paletteNumber);
      const existingFg = sanitizeDocument(
        await StockLots()
          .findOne({
            source_stage: "PACKAGING",
            $or: [{ lot_number: lotRef }, { packaging_palette_id: id }],
          })
          .lean()
          .exec(),
      ) as Record<string, unknown> | null;
      if (existingFg?.id) {
        const sealed = sanitizeDocument(await PackagingPalettes().findOne({ id }).lean().exec()) as PackagingPaletteRow;
        return {
          sscc: sealed?.sscc ?? existing.sscc ?? null,
          palette_number: readString(sealed?.palette_number, paletteNumber),
          replayed: true,
        };
      }
      throw badRequest(
        "PALETTE_SEAL_STOCK_MISSING",
        `La palette ${paletteNumber} est SCELLE sans lot PF. Réconciliez le stock avant un nouveau sceau.`,
        { paletteId: id },
      );
    }

    if (sscc) {
      const duplicate = sanitizeDocument(
        await PackagingPalettes().findOne({ sscc }).lean().exec(),
      ) as PackagingPaletteRow | null;
      if (duplicate?.id && duplicate.id !== id) {
        throw badRequest("SSCC_DUPLICATE", `SSCC ${sscc} est déjà utilisé par la palette ${duplicate.palette_number || duplicate.id}.`);
      }
    }

    if (!sealNumber) {
      await createPackagingNotification({
        notification_type: "AL-PKG-05",
        title: `Palette ${paletteNumber} scellée sans numéro d'emballage`,
        message: `La palette ${paletteNumber} a été scellée sans numéro de sceau renseigné.`,
        severity: "warning",
        entity_type: "packaging_palette",
        entity_id: id,
      });
    }

    const claimed = await PackagingPalettes()
      .updateOne(
        { id, status: { $ne: "SCELLE" } },
        {
          $set: {
            status: "SCELLE",
            seal_number: sealNumber || null,
            sealed_by: sealedBy || null,
            sealed_at: now,
            sscc,
            sscc_status: placeholderPrefix ? "NON_PRODUCTION_PLACEHOLDER" : "ISSUED",
            sscc_blocked_reason: placeholderPrefix ? "GS1_PREFIX_PLACEHOLDER" : null,
            updated_at: now,
          },
        },
      )
      .exec();
    if (Number(claimed.modifiedCount || 0) !== 1) {
      if (attempt >= 1) {
        throw conflict("PALETTE_SEAL_CONFLICT", "La palette vient d'être modifiée par une autre requête.");
      }
      return this.sealPalette(id, payload, attempt + 1);
    }

    let createdLotId: string | null = null;
    let createdMovementId: string | null = null;

    try {
      const [palette, order] = await Promise.all([
        sanitizeDocument(await PackagingPalettes().findOne({ id }).lean().exec()) as Promise<PackagingPaletteRow | null>,
        sanitizeDocument(await PackagingOrders().findOne({ id: orderId }).lean().exec()) as Promise<PackagingOrderRow | null>,
      ]);

      if (!palette || !order) {
        throw badRequest("PALETTE_SEAL_CONTEXT_MISSING", "Palette ou ordre de conditionnement introuvable pour la synchronisation stock.");
      }

      let variety: string | null = order.grade ? `Grade ${order.grade}` : null;
      let originCountry = "TN";
      let sourceReceptionId: string | null = null;
      let parentStockLotId: string | null = null;
      let receptionLotId: string | null = null;

      if (order.source_sublot_id) {
        const sublot = sanitizeDocument(
          await TriageSublots()
            .findOne({ id: order.source_sublot_id })
            .lean()
            .exec(),
        ) as TriageSubLotRow | null;
        if (sublot) {
          variety = readString(sublot.variety) || variety;
          originCountry = readString(sublot.origin_country) || "TN";
          sourceReceptionId = readString(sublot.parent_reception_id) || null;
        }
      }

      const sourceStockLot = order.source_lot_number
        ? sanitizeDocument(
            await StockLots()
              .findOne({ lot_number: order.source_lot_number, source_stage: "TRIAGE" })
              .lean()
              .exec(),
          ) as Record<string, unknown> | null
        : null;
      if (sourceStockLot) {
        parentStockLotId = readString(sourceStockLot.id) || null;
        receptionLotId = readString(sourceStockLot.reception_lot_id) || null;
        sourceReceptionId = sourceReceptionId || readString(sourceStockLot.source_reception_id) || null;
      }
      if (!receptionLotId) {
        receptionLotId = await lotLifecycleService.resolveReceptionLotId({
          lotNumber: readString(sourceStockLot?.source_lot_internal, order.source_lot_number),
          receptionId: sourceReceptionId,
        });
      }

      const netKg = readNumber(palette.net_weight_kg);
      if (netKg <= 0) {
        throw badRequest("PALETTE_NET_WEIGHT_REQUIRED", "Le poids net de la palette est requis pour créer le stock PF.");
      }

      const orderRecord = order as Record<string, unknown>;
      const orderCostPerKg = readNumber(orderRecord.cost_tnd_per_kg);
      const orderTotalCost = readNumber(orderRecord.total_cost_tnd);
      const orderProducedKg = readNumber(orderRecord.produced_kg);
      const pfCostPerKg =
        orderCostPerKg > 0
          ? orderCostPerKg
          : orderTotalCost > 0 && orderProducedKg > 0
            ? Number((orderTotalCost / orderProducedKg).toFixed(4))
            : null;

      const newLot = await prepareInsertDocument("stock_lots", {
        lot_number: sscc || paletteNumber,
        product_id: null,
        source_stage: "PACKAGING",
        packaging_palette_id: id,
        parent_stock_lot_id: parentStockLotId,
        reception_lot_id: receptionLotId,
        source_lot_internal: order.source_lot_number ?? null,
        variety,
        origin_country: originCountry,
        initial_quantity: netKg,
        current_quantity: netKg,
        unit: "kg",
        status: "VALIDATED",
        category: "PF",
        reception_date: now.slice(0, 10),
        packaging_date: now.slice(0, 10),
        source_reception_id: sourceReceptionId,
        cost_tnd_per_kg: pfCostPerKg,
        cost_basis: pfCostPerKg != null ? (readString(orderRecord.cost_basis) || "standard") : null,
        location_id: palette.storage_location_id ?? null,
        batch_id: null,
        created_by: sealedBy || null,
        created_at: now,
        updated_at: now,
        quality_notes: `${readString(order.bom_name)} · Grade ${readString(order.grade)}`.trim() || null,
      });
      await StockLots().create([newLot]);
      createdLotId = String(newLot.id || "");

      const movement = await prepareInsertDocument("stock_movements", {
        movement_type: "RECEPTION",
        lot_id: newLot.id,
        product_id: null,
        quantity: netKg,
        unit: "kg",
        document_type: "PALETTE_SEAL",
        document_reference: sscc || paletteNumber,
        request_id: `palette:${id}:seal`,
        performed_by: sealedBy || null,
        notes: `Entrée stock PF — palette ${paletteNumber} scellée`,
        created_at: now,
      });
      await StockMovements().create([movement]);
      createdMovementId = String(movement.id || "");
    } catch (error) {
      // Gate 2: never leave SCELLE without inventory commit.
      if (createdMovementId) await StockMovements().deleteMany({ id: createdMovementId }).exec();
      if (createdLotId) await StockLots().deleteMany({ id: createdLotId }).exec();
      await PackagingPalettes()
        .updateOne(
          { id },
          { $set: { status: previousStatus, sealed_at: null, sealed_by: null, sscc: null, updated_at: now } },
        )
        .exec();
      throw error;
    }

    try {
      const order = sanitizeDocument(
        await PackagingOrders().findOne({ id: orderId }).lean().exec(),
      ) as PackagingOrderRow | null;
      const sourceLotNumber = readString(order?.source_lot_number);
      let parentLotId: string | null = null;

      if (order?.source_sublot_id) {
        const sublot = sanitizeDocument(
          await TriageSublots().findOne({ id: order.source_sublot_id }).lean().exec(),
        ) as TriageSubLotRow | null;
        parentLotId = await lotLifecycleService.resolveReceptionLotId({
          lotNumber: readString(sublot?.parent_lot_number, sourceLotNumber),
          receptionId: readString(sublot?.parent_reception_id),
        });
      } else if (sourceLotNumber) {
        parentLotId = await lotLifecycleService.resolveReceptionLotId({ lotNumber: sourceLotNumber });
      }

      if (parentLotId) {
        await lotLifecycleService.recordStageSafe({
          lotId: parentLotId,
          toStage: "PACKED",
          collection: "packaging_palettes",
          actorId: sealedBy || null,
          payload: {
            palette_id: id,
            palette_number: paletteNumber,
            sscc,
            seal_number: sealNumber || null,
          },
          route: "PREMIUM_WHOLE",
        });
      }
    } catch (error) {
      console.error("[W1] packaging golden-thread stage failed:", error);
    }

    return { sscc, palette_number: paletteNumber, replayed: false };
  }
}
