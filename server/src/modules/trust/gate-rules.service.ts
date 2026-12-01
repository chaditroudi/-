import { Injectable } from "@nestjs/common";

import { badRequest } from "../../core/app-error.js";
import { getCollectionModel, sanitizeDocument } from "../../db/dynamic-model.js";
import {
  assertLotsReleasedForProduction,
  assertNoOrganicConventionalMix,
  assertShipmentDossierComplete,
  evaluateShipmentDossierFromChain,
  isLotReleasedForProduction,
  isShipmentClosingStatus,
  type LotReleaseStatus,
} from "./gate-rules.js";
import { lotLedgerService } from "./lot-ledger.service.js";
import { resolveStickyRoute, routeRequiresFumigationCcp } from "./lot-state-machine.js";

/** Used-up stock says nothing about quality; any stock row still held holds the lot. */
const stockSideStatus = (rows: LotReleaseStatus[]) => {
  const active = rows.filter((row) => String(row.status || "").toUpperCase() !== "CONSUMED");
  return (active.find((row) => !isLotReleasedForProduction({ id: row.id, status: row.status })) ?? active[0])?.status;
};

/** A reception lot and its stock lot are one lot: each row carries both statuses, so the gate sees both. */
const loadLotsByIds = async (ids: string[]): Promise<LotReleaseStatus[]> => {
  if (ids.length === 0) return [];

  const stockLots = sanitizeDocument(
    await getCollectionModel("stock_lots").find({ id: { $in: ids } }).lean().exec(),
  ) as Array<LotReleaseStatus & { reception_lot_id?: string }>;

  const found = new Set(stockLots.map((lot) => lot.id));
  const missing = ids.filter((id) => !found.has(id));

  const pairedIds = stockLots.map((lot) => lot.reception_lot_id).filter(Boolean) as string[];
  const receptionLots = sanitizeDocument(
    await getCollectionModel("reception_lots").find({ id: { $in: [...missing, ...pairedIds] } }).lean().exec(),
  ) as LotReleaseStatus[];
  const receptionById = new Map(receptionLots.map((lot) => [lot.id, lot]));

  const requestedReceptionLots = receptionLots.filter((lot) => missing.includes(lot.id));
  const stockRows = sanitizeDocument(
    await getCollectionModel("stock_lots")
      .find({ reception_lot_id: { $in: [...pairedIds, ...requestedReceptionLots.map((lot) => lot.id)] } })
      .lean()
      .exec(),
  ) as Array<LotReleaseStatus & { reception_lot_id?: string }>;
  const stockSide = (receptionLotId: string) =>
    stockSideStatus(stockRows.filter((row) => row.reception_lot_id === receptionLotId));

  return [
    ...stockLots.map((lot) => {
      const paired = receptionById.get(String(lot.reception_lot_id || ""));
      return paired ? { ...lot, status: stockSide(paired.id) ?? lot.status, stock_status: paired.stock_status } : lot;
    }),
    ...requestedReceptionLots.map((lot) => ({
      ...lot,
      status: stockSide(lot.id),
    })),
  ];
};

const pushId = (ids: Set<string>, value: unknown) => {
  const id = String(value || "").trim();
  if (id) ids.add(id);
};

const collectShipmentLotIds = (before: Record<string, unknown> | null, next: Record<string, unknown>) => {
  const ids = new Set<string>();

  for (const source of [next, before]) {
    if (!source) continue;
    pushId(ids, source.lot_id);
    pushId(ids, source.reception_lot_id);
    pushId(ids, source.stock_lot_id);
    if (Array.isArray(source.lot_ids)) {
      for (const id of source.lot_ids) pushId(ids, id);
    }
    for (const key of ["lignes", "lines"] as const) {
      const entries = source[key];
      if (!Array.isArray(entries)) continue;
      for (const ligne of entries) {
        const row = (ligne || {}) as Record<string, unknown>;
        pushId(ids, row.stock_lot_id);
        pushId(ids, row.lot_id);
        pushId(ids, row.reception_lot_id);
      }
    }
  }

  return Array.from(ids);
};

const resolveReceptionLotId = async (lotId: string): Promise<string> => {
  const stock = sanitizeDocument(
    await getCollectionModel("stock_lots").findOne({ id: lotId }).lean().exec(),
  ) as { reception_lot_id?: string; entry_lot_id?: string } | null;
  if (stock?.reception_lot_id) return String(stock.reception_lot_id);
  if (stock?.entry_lot_id) return String(stock.entry_lot_id);
  return lotId;
};

const appendGateBlocked = async (input: {
  lotId: string;
  collection: string;
  actorId?: string | null;
  code: string;
  message: string;
  payload?: Record<string, unknown>;
}) => {
  try {
    await lotLedgerService.append({
      lotId: input.lotId,
      eventType: "GATE_BLOCKED",
      collection: input.collection,
      action: "GATE",
      actorId: input.actorId,
      payload: {
        code: input.code,
        message: input.message,
        ...(input.payload || {}),
      },
    });
  } catch (error) {
    console.error("[W0] GATE_BLOCKED append failed:", error);
  }
};

@Injectable()
export class GateRulesService {
  async assertProductionOrderWritable(doc: Record<string, unknown>) {
    const inputLotIds = Array.isArray(doc.input_lot_ids)
      ? doc.input_lot_ids.map((id) => String(id)).filter(Boolean)
      : [];

    const status = String(doc.status || "DRAFT").toUpperCase();
    const requiresReleasedLots = !["DRAFT", "CANCELLED", "CANCELED", "PLANIFIE", "PLANNED"].includes(status);

    if (!requiresReleasedLots) {
      if (inputLotIds.length > 1) {
        const lots = await loadLotsByIds(inputLotIds);
        assertNoOrganicConventionalMix(lots);
      }
      return;
    }

    const lots = await loadLotsByIds(inputLotIds);
    try {
      assertLotsReleasedForProduction(lots, inputLotIds);
      assertNoOrganicConventionalMix(lots);
    } catch (error) {
      const code = (error as { code?: string })?.code || "PRODUCTION_GATE_BLOCKED";
      const message = error instanceof Error ? error.message : String(error);
      for (const lotId of inputLotIds) {
        await appendGateBlocked({
          lotId,
          collection: "production_orders",
          code,
          message,
          payload: { attempted_status: status },
        });
      }
      throw error;
    }
  }

  async assertShipmentWritable(
    before: Record<string, unknown> | null,
    next: Record<string, unknown>,
    options: { collection?: string; actorId?: string | null } = {},
  ) {
    const nextStatus = next.status ?? next.statut ?? before?.status ?? before?.statut;
    if (!isShipmentClosingStatus(typeof nextStatus === "string" ? nextStatus : null)) {
      return;
    }

    const collection = options.collection || "shipment_preparations";
    const explicitCcp = next.requires_ccp ?? before?.requires_ccp;
    const lotIds = collectShipmentLotIds(before, next);
    const shipmentId = String(next.id || before?.id || "").trim();
    if (lotIds.length === 0 && collection === "shipment_preparations" && shipmentId) {
      const linkedLines = sanitizeDocument(
        await getCollectionModel("shipment_lines").find({ shipment_id: shipmentId }).lean().exec(),
      ) as Array<Record<string, unknown>>;
      for (const row of linkedLines) {
        const lid = String(row.stock_lot_id || row.lot_id || row.reception_lot_id || "").trim();
        if (lid && !lotIds.includes(lid)) lotIds.push(lid);
      }
    }

    if (lotIds.length === 0) {
      throw badRequest(
        "SHIPMENT_DOSSIER_INCOMPLETE",
        "Shipment cannot close while the export dossier is incomplete.",
        { missing: ["genealogy"] },
      );
    }

    for (const rawLotId of lotIds) {
      const lotId = await resolveReceptionLotId(rawLotId);
      const chain = await lotLedgerService.getChain(lotId);
      const requiresCcp =
        explicitCcp === undefined || explicitCcp === null
          ? routeRequiresFumigationCcp(resolveStickyRoute(chain))
          : Boolean(explicitCcp);
      const dossier = evaluateShipmentDossierFromChain(chain, { requiresCcp });

      if (dossier.missing.length > 0) {
        await appendGateBlocked({
          lotId,
          collection,
          actorId: options.actorId,
          code: "SHIPMENT_DOSSIER_INCOMPLETE",
          message: "Shipment cannot close while the export dossier is incomplete.",
          payload: {
            attempted_status: nextStatus,
            missing: dossier.missing,
            source_lot_id: rawLotId,
          },
        });
        assertShipmentDossierComplete(dossier);
      }
    }
  }
}

export const gateRulesService = new GateRulesService();
