import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { BATCH_WRITE_ROLES, PRODUCTION_ROLES, STAFF_READ_ROLES } from "../../middleware/authorization.js";
import { Roles } from "../../nest/route-metadata.js";
import { RequireAuthGuard } from "../../nest/route-guards.js";
import { getCollectionModel, sanitizeDocument } from "../../db/dynamic-model.js";
import { prepareInsertDocument } from "../../db/defaults.js";
import { notFound } from "../../core/app-error.js";

const cleanFluxPatch = (body: Record<string, unknown>, extraOmit: string[] = []) => {
  const blocked = new Set(["_id", "id", "created_at", "created_by", ...extraOmit]);
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body || {})) {
    if (!blocked.has(key) && !key.startsWith("$")) clean[key] = value;
  }
  return clean;
};

@Controller("api/flux")
@UseGuards(RequireAuthGuard)
export class FluxController {

  // ── Flux Production Runs ──────────────────────────────────────────────────────

  @Get("runs")
  @Roles(...STAFF_READ_ROLES)
  async listRuns(
    @Query("flux_code") fluxCode?: string,
    @Query("status") status?: string,
    @Query("since") since?: string,
    @Query("limit") limit?: string,
    @Query("order_id") orderId?: string,
  ) {
    const filter: Record<string, unknown> = {};
    if (fluxCode) filter.flux_code = fluxCode;
    if (status) filter.status = status;
    if (since) filter.started_at = { $gte: since };
    if (orderId) filter.order_id = orderId;

    const query = getCollectionModel("flux_runs")
      .find(filter)
      .sort({ started_at: -1 });

    const parsedLimit = Number(limit);
    if (Number.isFinite(parsedLimit) && parsedLimit > 0) {
      query.limit(Math.min(Math.trunc(parsedLimit), 500));
    }

    const raw = await query.lean().exec();
    return { data: sanitizeDocument(raw) };
  }

  @Post("runs")
  @Roles(...PRODUCTION_ROLES)
  async createRun(@Body() body: Record<string, unknown>) {
    const doc = await prepareInsertDocument("flux_runs", cleanFluxPatch(body));
    await getCollectionModel("flux_runs").create([doc]);
    return { data: sanitizeDocument(doc) };
  }

  @Patch("runs/:id")
  @Roles(...PRODUCTION_ROLES)
  async updateRun(@Param("id") id: string, @Body() body: Record<string, unknown>) {
    const now = new Date().toISOString();
    const update: Record<string, unknown> = { ...cleanFluxPatch(body), updated_at: now };

    const raw = await getCollectionModel("flux_runs")
      .findOneAndUpdate({ id }, { $set: update }, { returnDocument: "after" })
      .lean()
      .exec();

    if (!raw) throw notFound("FLUX_RUN_NOT_FOUND", `Flux run ${id} not found`);
    return { data: sanitizeDocument(raw) };
  }

  @Delete("runs/:id")
  @Roles(...PRODUCTION_ROLES)
  async deleteRun(@Param("id") id: string) {
    const raw = await getCollectionModel("flux_runs")
      .findOneAndDelete({ id })
      .lean()
      .exec();

    if (!raw) throw notFound("FLUX_RUN_NOT_FOUND", `Flux run ${id} not found`);
    return { data: sanitizeDocument(raw) };
  }

  // ── HACCP States ──────────────────────────────────────────────────────────────

  @Get("haccp-states")
  @Roles(...STAFF_READ_ROLES)
  async listHaccpStates() {
    const raw = await getCollectionModel("haccp_states")
      .find()
      .sort({ ccp_code: 1 })
      .lean()
      .exec();
    return { data: sanitizeDocument(raw) };
  }

  @Post("haccp-states")
  @Roles(...BATCH_WRITE_ROLES)
  async upsertHaccpState(@Body() body: Record<string, unknown>) {
    const ccpCode = body.ccp_code;

    if (ccpCode) {
      const existing = await getCollectionModel("haccp_states")
        .findOne({ ccp_code: ccpCode })
        .lean()
        .exec();

      if (existing) {
        const now = new Date().toISOString();
        const update: Record<string, unknown> = { ...cleanFluxPatch(body), updated_at: now };
        const updated = await getCollectionModel("haccp_states")
          .findOneAndUpdate({ ccp_code: ccpCode }, { $set: update }, { returnDocument: "after" })
          .lean()
          .exec();
        return { data: sanitizeDocument(updated) };
      }
    }

    const doc = await prepareInsertDocument("haccp_states", cleanFluxPatch(body));
    await getCollectionModel("haccp_states").create([doc]);
    return { data: sanitizeDocument(doc) };
  }

  @Patch("haccp-states/:id")
  @Roles(...BATCH_WRITE_ROLES)
  async updateHaccpState(@Param("id") id: string, @Body() body: Record<string, unknown>) {
    const now = new Date().toISOString();
    const update: Record<string, unknown> = { ...cleanFluxPatch(body), updated_at: now };

    const raw = await getCollectionModel("haccp_states")
      .findOneAndUpdate({ id }, { $set: update }, { returnDocument: "after" })
      .lean()
      .exec();

    if (!raw) throw notFound("HACCP_STATE_NOT_FOUND", `HACCP state ${id} not found`);
    return { data: sanitizeDocument(raw) };
  }
}
