import { beforeEach, describe, expect, it, vi } from "vitest";
import { createInMemoryModel, type TestRow } from "../../test/in-memory-collection.js";
import { Phase2Service } from "./phase2.service.js";
import { SettlementService } from "../settlement/settlement.service.js";

const store: Record<string, TestRow[]> = {};

vi.mock("../../db/dynamic-model.js", () => ({
  sanitizeDocument: <T>(value: T) => value,
  getCollectionModel: (collection: string) => createInMemoryModel(collection, store),
}));

vi.mock("../../db/defaults.js", () => ({
  prepareInsertDocument: async (_: string, row: TestRow) => ({ id: row.id ?? "doc-1", ...row }),
}));

const service = new Phase2Service(new SettlementService());

describe("Phase2 cleaning source lots and cycle creation", () => {
  beforeEach(() => {
    store.stock_lots = [
      {
        id: "sl-1",
        lot_number: "LOT-OK-01",
        current_quantity: 500,
        unit: "kg",
        variety: "Deglet Nour",
        status: "VALIDATED",
        source_stage: "RECEPTION",
        reception_lot_id: "rl-1",
        source_reception_id: "rec-1",
        created_at: "2026-12-01T10:00:00.000Z",
      },
      {
        id: "sl-2",
        lot_number: "LOT-QUAR-02",
        current_quantity: 300,
        unit: "kg",
        status: "VALIDATED",
        source_stage: "RECEPTION",
        reception_lot_id: "rl-2",
        source_reception_id: "rec-2",
        created_at: "2026-12-01T10:01:00.000Z",
      },
      {
        id: "sl-3",
        lot_number: "LOT-TRI-03",
        current_quantity: 200,
        unit: "kg",
        status: "VALIDATED",
        source_stage: "TRIAGE",
        reception_lot_id: "rl-1",
        created_at: "2026-12-01T10:02:00.000Z",
      },
    ];
    store.reception_lots = [
      { id: "rl-1", stock_status: "STOCK_LIBERE", reception_id: "rec-1" },
      { id: "rl-2", stock_status: "EN_QUARANTAINE", reception_id: "rec-2" },
    ];
    store.cleaning_cycles = [];
  });

  it("returns only released non-triage/non-packaging active stock lots for cleaning", async () => {
    const lots = await service.listCleaningSourceLots();
    expect(lots).toEqual([
      {
        id: "sl-1",
        lot_number: "LOT-OK-01",
        current_quantity: 500,
        unit: "kg",
        variety: "Deglet Nour",
        source_reception_id: "rec-1",
      },
    ]);
  });

  it("persists stock_lot_id from source_stock_lot_id when creating a cleaning cycle", async () => {
    const cycle = await service.createCleaningCycle({
      source_stock_lot_id: "sl-1",
      reception_id: "rec-1",
      lot_number: "LOT-OK-01",
      program: "B",
      operator_name: "Nettoyage",
    });
    expect(cycle).toMatchObject({
      stock_lot_id: "sl-1",
      lot_number: "LOT-OK-01",
      program: "B",
      status: "EN_COURS",
    });
  });
});
