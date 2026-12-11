import { beforeEach, describe, expect, it, vi } from "vitest";

import { createInMemoryModel, type TestRow } from "../../test/in-memory-collection.js";
import { assertUniqueSuppliers } from "./collections.service.js";

const store: Record<string, TestRow[]> = {};

vi.mock("../../db/dynamic-model.js", () => ({
  sanitizeDocument: <T>(value: T) => value,
  getCollectionModel: (collection: string) => createInMemoryModel(collection, store),
}));

// The supplier email is what links a supplier portal account to its record,
// so two suppliers must never share one.
describe("supplier identity", () => {
  beforeEach(() => {
    store.suppliers = [{ id: "s-1", code: "SUP-0001", email: "owner@farm.test" }];
  });

  it("refuses a new supplier with an email another supplier uses, whatever the case", async () => {
    await expect(assertUniqueSuppliers([{ code: "SUP-0002", email: " Owner@Farm.TEST " }]))
      .rejects.toMatchObject({ statusCode: 400, code: "SUPPLIER_DUPLICATE_IDENTITY" });
  });

  it("refuses two new suppliers with the same email in one request", async () => {
    await expect(assertUniqueSuppliers([
      { code: "SUP-0002", email: "new@farm.test" },
      { code: "SUP-0003", email: "NEW@farm.test" },
    ])).rejects.toMatchObject({ code: "SUPPLIER_DUPLICATE_IDENTITY" });
  });

  it("lets a supplier keep its own email when it is edited", async () => {
    await expect(assertUniqueSuppliers([{ id: "s-1", code: "SUP-0001", email: "owner@farm.test" }], ["s-1"]))
      .resolves.toBeUndefined();
  });

  it("accepts a different email and suppliers without one", async () => {
    await expect(assertUniqueSuppliers([{ code: "SUP-0002", email: "other@farm.test" }])).resolves.toBeUndefined();
    await expect(assertUniqueSuppliers([{ code: "SUP-0003" }, { code: "SUP-0004", email: "" }])).resolves.toBeUndefined();
  });
});
