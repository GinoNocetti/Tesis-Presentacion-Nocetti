import {
  readApplications,
  readBalance,
  readCreditDetail,
  readMovements,
  readStatementPage,
  simulate,
} from "../f05/application/account-queries.js";
import type { Kysely } from "kysely";
import type { DatabaseSchema } from "../../database/types.js";
import type {
  AccountBalance,
  AccountStatement,
  PortalBalance,
  PortalCredit,
  PortalMovements,
  PortalStatement,
  PortalStatementQuery,
  PortalApplications,
  SimulationRequest,
} from "@reinventarse/contracts";
import { readPortalPurchasedProducts } from "./details.js";

function ownOrigin(
  origin:
    AccountBalance["origins"][number] | AccountStatement["origins"][number],
) {
  return {
    id: origin.id,
    code: origin.code,
    product: origin.product ?? null,
    creditedAt: origin.creditedAt,
    withdrawalAt: origin.withdrawalAt,
    initial: origin.initial,
    remaining: origin.remaining,
  };
}

function ownCredit(
  origin: AccountStatement["origins"][number],
  metadata?: { corrected: boolean | number; active: boolean | null },
): PortalCredit {
  return {
    ...ownOrigin(origin),
    purchased: origin.purchased,
    withdrawn: origin.withdrawn,
    benefit: origin.benefit,
    reconciled: origin.reconciled,
    corrected: Boolean(metadata?.corrected),
    reversed: metadata?.active === false,
  };
}

export class PortalQueries {
  constructor(private readonly db: Kysely<DatabaseSchema>) {}

  async balance(supplierId: string, after?: string): Promise<PortalBalance> {
    const { balance, eligible, waiting, power, next, origins } =
      await readBalance(this.db, supplierId, after);
    return {
      balance,
      eligible,
      waiting,
      power,
      next,
      origins: origins.map((origin) => ({
        ...ownOrigin(origin),
        eligible: origin.eligible,
      })),
    };
  }

  private readOwnMovements(
    supplierId: string,
    after?: string,
    pageSize?: "50",
  ) {
    return readMovements(
      this.db,
      supplierId,
      { ...(after ? { after } : {}), ...(pageSize ? { pageSize } : {}) },
      {
        opening: true,
        sales: true,
        withdrawals: true,
      },
      true,
    );
  }

  async movements(
    supplierId: string,
    after?: string,
  ): Promise<PortalMovements> {
    const { items, next } = await this.readOwnMovements(supplierId, after);
    return {
      next,
      items: items.map((item) => ({
        id: item.id,
        at: item.at,
        originId: item.originId,
        ...(item.originKind ? { originKind: item.originKind } : {}),
        code: item.code,
        kind: item.kind,
        product: item.product ?? null,
        amount: item.amount,
        benefit: item.benefit,
        ...(item.resultingBalance
          ? { resultingBalance: item.resultingBalance }
          : {}),
        corrected: item.corrected ?? false,
      })),
    };
  }

  async movementExportPage(supplierId: string, after?: string) {
    const { items, next } = await this.readOwnMovements(
      supplierId,
      after,
      "50",
    );
    const saleIds = items.flatMap(({ kind, saleId }) =>
      kind === "purchase" && saleId ? [saleId] : [],
    );
    const products = await readPortalPurchasedProducts(
      this.db,
      supplierId,
      saleIds,
    );
    return {
      next,
      items: items.map((item) => ({
        ...item,
        purchasedProducts:
          item.kind === "purchase" && item.saleId
            ? (products.get(item.saleId) ?? [])
            : [],
      })),
    };
  }

  async statement(
    supplierId: string,
    options: PortalStatementQuery = {},
  ): Promise<PortalStatement> {
    const { view, pageSize, page, after } = options;
    const status =
      view === "pending" ? "active" : view === "spent" ? "spent" : undefined;
    const { origins, ...result } = await readStatementPage(
      this.db,
      supplierId,
      {
        ...(page ? { page: Number(page) } : {}),
        ...(after ? { after } : {}),
        ...(pageSize ? { size: Number(pageSize) } : {}),
        ...(status ? { status } : {}),
      },
    );
    const metadata = await this.creditMetadata(
      supplierId,
      origins.map(({ id }) => id),
    );
    return {
      ...result,
      origins: origins.map((origin) =>
        ownCredit(origin, metadata.get(origin.id)),
      ),
    };
  }

  async credit(supplierId: string, originId: string): Promise<PortalCredit> {
    const origin = await readCreditDetail(this.db, supplierId, originId);
    const metadata = await this.creditMetadata(supplierId, [originId]);
    return ownCredit(origin, metadata.get(originId));
  }

  private async creditMetadata(supplierId: string, ids: string[]) {
    const metadata =
      ids.length === 0
        ? []
        : await this.db
            .selectFrom("credit_origins as origin")
            .leftJoin(
              "economic_sale_lines as line",
              "line.id",
              "origin.sale_line_id",
            )
            .select(["origin.id", "line.active"])
            .select((eb) =>
              eb
                .exists(
                  eb
                    .selectFrom("economic_corrections as revision")
                    .select("revision.id")
                    .where((where) =>
                      where.or([
                        where.and([
                          where("revision.kind", "=", "opening"),
                          where(
                            "revision.opening_entry_id",
                            "=",
                            where.ref("origin.opening_entry_id"),
                          ),
                        ]),
                        where.and([
                          where("revision.kind", "in", [
                            "price",
                            "void",
                            "exchange",
                          ]),
                          where(
                            "revision.sale_line_id",
                            "=",
                            where.ref("origin.sale_line_id"),
                          ),
                        ]),
                      ]),
                    ),
                )
                .as("corrected"),
            )
            .where("origin.supplier_id", "=", supplierId)
            .where("origin.id", "in", ids)
            .execute();
    return new Map(metadata.map((item) => [item.id, item]));
  }

  async applications(
    supplierId: string,
    originId: string,
    after?: string,
  ): Promise<PortalApplications> {
    const { items, next, reconciled } = await readApplications(
      this.db,
      supplierId,
      originId,
      after,
    );
    return {
      next,
      reconciled,
      items: items.map((item) => ({
        id: item.id,
        at: item.at,
        debit: item.debit,
        benefit: item.benefit,
        kind: item.withdrawalId ? "withdrawal" : "purchase",
      })),
    };
  }

  simulate(supplierId: string, input: SimulationRequest) {
    return simulate(this.db, supplierId, input);
  }
}
