import { Injectable } from "@nestjs/common";

import { badRequest, notFound } from "../../core/app-error.js";
import { getCollectionModel, sanitizeDocument } from "../../db/dynamic-model.js";
import { prepareInsertDocument } from "../../db/defaults.js";
import { buildMongoFilter, buildSort } from "../../db/query.js";
import { removeReceptionLotsFromStock, syncReceptionLotsToStock } from "../receptions/reception-stock-sync.js";
import { appendSupplierPerformanceSnapshot, normalizeSupplierDocument } from "../suppliers/supplier-domain.js";
import { gateRulesService } from "../trust/gate-rules.service.js";
import { lotLedgerService } from "../trust/lot-ledger.service.js";
import { isRegulatedCollection } from "../trust/regulated-collections.js";
import { assertCoreSchema, assertGenericDbMutationAllowed, assertBatchWrite, assertStockLotWrite } from "../trust/write-guard.js";

const findRows = async (collection: string, filter: Record<string, unknown>, orderBy?: any, limit?: number) => {
  const Model = getCollectionModel(collection);
  let query = Model.find(filter).lean();
  const sort = buildSort(orderBy);
  if (sort) query = query.sort(sort);
  if (limit) query = query.limit(Number(limit));
  return sanitizeDocument(await query.exec());
};

const syncCollectionSideEffects = async (collection: string, rows: any[], action: "insert" | "update" | "delete") => {
  if (collection === "reception_lots") {
    if (action === "delete") {
      await removeReceptionLotsFromStock(rows.map((row) => row.id));
      return;
    }

    const receptionIds = Array.from(new Set(rows.map((row) => row.reception_id).filter(Boolean)));
    const Receptions = getCollectionModel("receptions_v2");

    for (const receptionId of receptionIds) {
      const reception = sanitizeDocument(await Receptions.findOne({ id: receptionId }).lean().exec());
      const lots = sanitizeDocument(await getCollectionModel("reception_lots").find({ reception_id: receptionId }).lean().exec());
      await syncReceptionLotsToStock(lots, { reception, actorId: null });
    }
  }
};

const appendLedgerSafe = async (
  collection: string,
  action: "INSERT" | "UPDATE" | "DELETE",
  rows: any[],
  actorId?: string | null,
) => {
  if (!isRegulatedCollection(collection) || collection === "lot_events") return;
  if (!rows?.length) return;
  // Ledger must not silently fail for regulated writes.
  await lotLedgerService.appendForMutation({ collection, action, rows, actorId });
};

const assertDomainGates = async (
  table: string,
  action: "insert" | "update",
  docs: Record<string, unknown>[],
  beforeRows: Record<string, unknown>[] = [],
  options: { trustedInternal?: boolean } = {},
) => {
  if (table === "production_orders") {
    for (const doc of docs) {
      await gateRulesService.assertProductionOrderWritable(doc);
    }
  }

  if (table === "shipment_preparations" || table === "bon_expeditions") {
    for (let i = 0; i < docs.length; i += 1) {
      const before = beforeRows[i] || beforeRows[0] || null;
      await gateRulesService.assertShipmentWritable(before, docs[i], {
        collection: table,
      });
    }
  }

  // QC and stock verdicts are owned by the reception domain endpoints (QC
  // decision, lot quality status, cancellation) — never a generic write.
  if (table === "reception_lots" && !options.trustedInternal) {
    docs.forEach((doc, index) => {
      const before = beforeRows[index];
      const next = String(doc.stock_status ?? "EN_QUARANTAINE");
      const changed = action === "insert"
        ? !["EN_QUARANTAINE", "NON_STOCKE"].includes(next)
        : before !== undefined && doc.stock_status !== before.stock_status;
      if (changed) {
        throw badRequest(
          "QUALITY_STATUS_DOMAIN_ONLY",
          "Le statut qualité d'un lot se modifie par la décision QC ou POST /api/reception-lots/:lotId/quality-status.",
        );
      }
    });
  }

  if (table === "batches" && !options.trustedInternal) {
    docs.forEach((doc, index) => assertBatchWrite(doc, beforeRows[index]));
  }

  if (table === "stock_lots" && !options.trustedInternal) {
    docs.forEach((doc, index) => assertStockLotWrite(action, doc, beforeRows[index]));
  }

  if (table === "receptions_v2" && !options.trustedInternal) {
    docs.forEach((doc, index) => {
      const before = beforeRows[index];
      const changed = action === "insert"
        ? !["BROUILLON", "EN_ATTENTE_QC"].includes(String(doc.status ?? "BROUILLON")) || Boolean(doc.qc_decision)
        : before !== undefined && (doc.status !== before.status || doc.qc_decision !== before.qc_decision);
      if (changed) {
        throw badRequest(
          "RECEPTION_STATUS_DOMAIN_ONLY",
          "Le statut d'une réception se modifie par le contrôle qualité, l'annulation ou la soumission du brouillon.",
        );
      }
    });
  }

  if (table === "production_lot_allocations") {
    for (const doc of docs) {
      const lotId = String(doc.lot_id || "");
      if (!lotId) continue;
      await gateRulesService.assertProductionOrderWritable({
        status: "RELEASED",
        input_lot_ids: [lotId],
      });
    }
  }
};

const duplicateIdentityClauses = (row: any) => {
  const clauses = [];
  const caseInsensitive = (field: string, value: string) => ({
    [field]: { $regex: `^${value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" },
  });
  if (row.code) clauses.push(caseInsensitive("code", String(row.code).trim()));
  if (row.fiscal_identifier) clauses.push(caseInsensitive("fiscal_identifier", String(row.fiscal_identifier).trim()));
  if (row.id_document_number) clauses.push(caseInsensitive("id_document_number", String(row.id_document_number).trim()));
  // The email links a supplier portal account to its record: one email, one supplier.
  if (String(row.email || "").trim()) clauses.push(caseInsensitive("email", String(row.email).trim()));
  return clauses;
};

export const assertUniqueSuppliers = async (rows: any[], excludedIds: string[] = []) => {
  const seen = new Set<string>();
  for (const row of rows) {
    for (const field of ["code", "fiscal_identifier", "id_document_number", "email"]) {
      const value = String(row[field] || "").trim().toLowerCase();
      if (!value) continue;
      const key = `${field}:${value}`;
      if (seen.has(key)) throw badRequest("SUPPLIER_DUPLICATE_IDENTITY", `Duplicate supplier ${field}.`);
      seen.add(key);
    }
  }

  const clauses = rows.flatMap(duplicateIdentityClauses);
  if (clauses.length === 0) return;

  const existing = await getCollectionModel("suppliers")
    .find({ $or: clauses, id: { $nin: excludedIds } })
    .lean()
    .exec();
  if (existing.length > 0) throw badRequest("SUPPLIER_DUPLICATE_IDENTITY", "Supplier code, email or identity document already exists.");
};

@Injectable()
export class CollectionsService {
  async query(payload: any) {
    const table = String(payload.table || "");
    if (!table) throw badRequest("TABLE_REQUIRED", "Table is required.");
    return findRows(table, buildMongoFilter(payload.filters || []), payload.orderBy, payload.limit);
  }

  async insert(payload: any) {
    const table = String(payload.table || "");
    if (!table) throw badRequest("TABLE_REQUIRED", "Table is required.");

    assertGenericDbMutationAllowed(table, "insert", { trustedInternal: Boolean(payload.trustedInternal) });

    const values = Array.isArray(payload.values) ? payload.values : [payload.values];
    const prepared = [];
    for (const value of values) {
      prepared.push(await prepareInsertDocument(table, value || {}));
    }

    assertCoreSchema(table, prepared);
    await assertDomainGates(table, "insert", prepared, [], { trustedInternal: Boolean(payload.trustedInternal) });

    if (table === "suppliers") await assertUniqueSuppliers(prepared);

    if (prepared.length > 0) await getCollectionModel(table).insertMany(prepared);

    await syncCollectionSideEffects(table, prepared, "insert");
    await appendLedgerSafe(table, "INSERT", prepared, payload.actorId || null);
    return sanitizeDocument(prepared);
  }

  async update(payload: any) {
    const table = String(payload.table || "");
    if (!table) throw badRequest("TABLE_REQUIRED", "Table is required.");

    assertGenericDbMutationAllowed(table, "update", { trustedInternal: Boolean(payload.trustedInternal) });

    const query = buildMongoFilter(payload.filters || []);
    const Model = getCollectionModel(table);
    const before = sanitizeDocument(await Model.find(query).lean().exec());

    if (table === "suppliers") {
      if (before.length === 0) return { before, after: [] };

      const actorId = payload.actorId || null;
      const normalizedRows = before.map((row: any) => {
        const next = normalizeSupplierDocument(payload.values || {}, row);
        next.id = row.id;
        next.created_at = row.created_at;
        next.updated_at = new Date().toISOString();
        next.performance_history = appendSupplierPerformanceSnapshot(row, next, actorId);
        return sanitizeDocument(next);
      });

      await assertUniqueSuppliers(normalizedRows, before.map((row: any) => row.id).filter(Boolean));

      for (const row of normalizedRows) {
        const id = row.id;
        const updateValues = { ...row };
        delete updateValues._id;
        await Model.updateOne({ id }, { $set: updateValues }).exec();
      }

      await syncCollectionSideEffects(table, normalizedRows, "update");
      return { before, after: normalizedRows };
    }

    const updateValues = sanitizeDocument({
      ...(payload.values || {}),
      updated_at: new Date().toISOString(),
    });
    delete updateValues.id;
    delete updateValues.created_at;

    const projectedAfter = before.map((row: any) => sanitizeDocument({ ...row, ...updateValues }));
    assertCoreSchema(table, projectedAfter);
    await assertDomainGates(table, "update", projectedAfter, before, { trustedInternal: Boolean(payload.trustedInternal) });

    await Model.updateMany(query, { $set: updateValues }).exec();

    const ids = before.map((row: any) => row.id).filter(Boolean);
    const after = ids.length > 0
      ? sanitizeDocument(await Model.find({ id: { $in: ids } }).lean().exec())
      : [];

    await syncCollectionSideEffects(table, after, "update");
    await appendLedgerSafe(table, "UPDATE", after, payload.actorId || null);
    return { before, after };
  }

  async remove(payload: any) {
    const table = String(payload.table || "");
    if (!table) throw badRequest("TABLE_REQUIRED", "Table is required.");

    assertGenericDbMutationAllowed(table, "delete", { trustedInternal: Boolean(payload.trustedInternal) });

    const query = buildMongoFilter(payload.filters || []);
    const Model = getCollectionModel(table);
    const rows = sanitizeDocument(await Model.find(query).lean().exec());
    if (rows.length === 0) throw notFound("ROWS_NOT_FOUND", "No rows matched the delete request.");

    await Model.deleteMany(query).exec();
    await syncCollectionSideEffects(table, rows, "delete");
    await appendLedgerSafe(table, "DELETE", rows, payload.actorId || null);
    return rows;
  }
}

export const collectionsService = new CollectionsService();
