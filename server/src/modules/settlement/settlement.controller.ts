import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from "@nestjs/common";

import { forbidden } from "../../core/app-error.js";
import { SUPPLIER_PORTAL_ROLE } from "../../middleware/authorization.js";
import { Roles } from "../../nest/route-metadata.js";
import { RequireAuthGuard, RolesGuard } from "../../nest/route-guards.js";
import { isSupplierPortalUser, ownSupplierId } from "../suppliers/supplier-portal-scope.js";
import { ExportMarginService } from "./export-margin.service.js";
import { SettlementService } from "./settlement.service.js";

const SETTLEMENT_ROLES = [
  "administrateur_systeme",
  "directeur_general",
  "directeur_usine",
  "daf",
  "directeur_financier",
  "responsable_achats",
  "directeur_achat",
  "responsable_production",
  "responsable_qualite",
] as const;

const SETTLEMENT_FINANCE_WRITE_ROLES = [
  "administrateur_systeme",
  "directeur_general",
  "directeur_usine",
  "daf",
  "directeur_financier",
  "responsable_achats",
  "directeur_achat",
] as const;

@Controller()
@UseGuards(RequireAuthGuard, RolesGuard)
export class SettlementController {
  constructor(
    private readonly settlements: SettlementService,
    private readonly exportMargin: ExportMarginService,
  ) {}

  @Get("api/settlements")
  @Roles(...SETTLEMENT_ROLES, SUPPLIER_PORTAL_ROLE)
  async list(
    @Req() req: any,
    @Query("supplier_id") supplierId?: string,
    @Query("status") status?: string,
  ) {
    if (isSupplierPortalUser(req)) {
      const ownId = await ownSupplierId(req);
      return { data: ownId ? await this.settlements.list({ supplierId: ownId, status }) : [] };
    }
    return { data: await this.settlements.list({ supplierId, status }) };
  }

  @Get("api/settlements/:id")
  @Roles(...SETTLEMENT_ROLES, SUPPLIER_PORTAL_ROLE)
  async get(@Req() req: any, @Param("id") id: string) {
    const row = await this.settlements.get(id);
    if (isSupplierPortalUser(req)) {
      const ownId = await ownSupplierId(req);
      if (!ownId || String(row.supplier_id || "") !== ownId) {
        throw forbidden("Ce règlement ne correspond pas à votre compte fournisseur.");
      }
    }
    return { data: row };
  }

  @Post("api/settlements/from-triage/:sessionId")
  @Roles(...SETTLEMENT_ROLES)
  async fromTriage(@Req() req: any, @Param("sessionId") sessionId: string) {
    const actorId = req.auth?.user?.id || null;
    return { data: await this.settlements.createFromTriageSession(sessionId, actorId) };
  }

  @Post("api/settlements/:id/approve")
  @Roles(...SETTLEMENT_FINANCE_WRITE_ROLES)
  async approve(@Req() req: any, @Param("id") id: string) {
    return { data: await this.settlements.transition(id, "APPROVED", req.auth?.user?.id || null) };
  }

  @Post("api/settlements/:id/pay")
  @Roles(...SETTLEMENT_FINANCE_WRITE_ROLES)
  async pay(@Req() req: any, @Param("id") id: string) {
    return { data: await this.settlements.transition(id, "PAID", req.auth?.user?.id || null) };
  }

  @Post("api/settlements/:id/cancel")
  @Roles(...SETTLEMENT_FINANCE_WRITE_ROLES)
  async cancel(@Req() req: any, @Param("id") id: string) {
    return { data: await this.settlements.transition(id, "CANCELLED", req.auth?.user?.id || null) };
  }

  @Get("api/export-orders/:id/margin")
  @Roles(...SETTLEMENT_ROLES)
  async exportMarginForOrder(@Param("id") id: string) {
    return { data: await this.exportMargin.getOrderMargin(id) };
  }
}
