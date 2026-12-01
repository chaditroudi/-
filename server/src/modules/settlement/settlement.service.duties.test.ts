import { beforeEach, describe, expect, it, vi } from "vitest";

import { createInMemoryModel, type TestRow } from "../../test/in-memory-collection.js";
import { SettlementService } from "./settlement.service.js";

const store: Record<string, TestRow[]> = {};

vi.mock("../../db/dynamic-model.js", () => ({
  sanitizeDocument: <T>(value: T) => value,
  getCollectionModel: (collection: string) => createInMemoryModel(collection, store),
}));

vi.mock("../../db/defaults.js", () => ({ prepareInsertDocument: async (_: string, row: TestRow) => row }));

const service = new SettlementService();

describe("settlement separation of duties", () => {
  beforeEach(() => {
    store.supplier_settlements = [{ id: "st-1", status: "DRAFT", created_by: "maker", total_amount_tnd: 100 }];
  });

  it("refuses approval by the person who created the settlement", async () => {
    await expect(service.transition("st-1", "APPROVED", "maker")).rejects.toMatchObject({
      statusCode: 403,
      code: "SEPARATION_OF_DUTIES",
    });
    expect(store.supplier_settlements[0].status).toBe("DRAFT");
  });

  it("refuses approval with no identified approver", async () => {
    await expect(service.transition("st-1", "APPROVED", null)).rejects.toMatchObject({ code: "SEPARATION_OF_DUTIES" });
  });

  it("allows approval by someone else", async () => {
    const row = await service.transition("st-1", "APPROVED", "checker");
    expect(row).toMatchObject({ status: "APPROVED", approved_by: "checker" });
  });

  it("pays an APPROVED settlement atomically and refuses double payment", async () => {
    store.supplier_settlements = [{ id: "st-2", supplier_id: "sup-1", status: "APPROVED", created_by: "maker", total_amount_tnd: 250 }];
    store.suppliers = [{ id: "sup-1", total_paid_amount_tnd: 100 }];

    const paid = await service.transition("st-2", "PAID", "payer");
    expect(paid).toMatchObject({ status: "PAID", paid_by: "payer" });

    await expect(service.transition("st-2", "PAID", "payer")).rejects.toMatchObject({
      code: "INVALID_SETTLEMENT_TRANSITION",
    });
  });
});
