import { describe, expect, it } from "vitest";
import { buildMongoFilter, buildSort } from "./query.js";

describe("buildMongoFilter & buildSort", () => {
  it("keeps safe equality and range filters", () => {
    expect(
      buildMongoFilter([
        { type: "eq", column: "status", value: "VALIDATED" },
        { type: "gte", column: "created_at", value: "2026-01-01" },
      ]),
    ).toEqual({
      $and: [{ status: "VALIDATED" }, { created_at: { $gte: "2026-01-01" } }],
    });
  });

  it("drops unsafe column names and strips Mongo $-operators from object values", () => {
    expect(
      buildMongoFilter([
        { type: "eq", column: "$where", value: "1" },
        { type: "eq", column: "email", value: { $ne: null, safe: "ok" } },
      ]),
    ).toEqual({
      email: { safe: "ok" },
    });
  });

  it("rejects unsafe sort columns", () => {
    expect(buildSort({ column: "$natural", ascending: true })).toBeUndefined();
    expect(buildSort({ column: "created_at", ascending: false })).toEqual({ created_at: -1 });
  });
});
