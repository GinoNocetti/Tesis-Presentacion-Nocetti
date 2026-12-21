import type { ManagementHome } from "@reinventarse/contracts";
import { DateTime } from "luxon";
import { InventoryService } from "../f03/application/inventory-service.js";
import { zone } from "../f04/domain/time.js";
import { summarizeWithdrawable } from "../f05/application/account-queries.js";
import { recentSales } from "../f05/application/sale-queries.js";
import {
  readReportSnapshot,
  reportPeriod,
  type ReportDatabase,
} from "../f08/report-snapshot.js";
import { aggregateSales } from "../f08/sales-report.js";
import { publicationInventory } from "../f10/publication.js";
import { OrdersService } from "../f11/orders.js";

export async function readManagementHome(
  database: ReportDatabase,
  clock?: () => Date,
): Promise<ManagementHome> {
  const { data } = await readReportSnapshot(
    database,
    async (tx, at) => {
      const date = DateTime.fromJSDate(at, { zone });
      const firstDay = date.minus({ days: 29 });
      const today = date.toISODate()!;
      const period = reportPeriod({
        unit: "custom",
        from: firstDay.toISODate()!,
        to: today,
      });
      const sales = await aggregateSales(tx, { first: period }, {});
      const byDate = new Map(
        sales.first.timeline?.points.map((point) => [point.on, point]),
      );
      const salesByDay = Array.from({ length: 30 }, (_, index) => {
        const day = firstDay.plus({ days: index }).toISODate()!;
        const entry = byDate.get(day);
        return { day, amount: entry?.sold ?? "0.00", count: entry?.sales ?? 0 };
      });
      const { available, withoutTariff, eligibleForDonation } =
        await new InventoryService(tx, null).summary(at);
      const { counts } = await publicationInventory(tx, {}, 1, 0, at);
      const { pending } = await new OrdersService(tx, () => at).summarize();
      return {
        asOf: at.toISOString(),
        today,
        salesByDay,
        inventory: {
          available,
          withoutTariff,
          eligibleForDonation,
          withoutPhotos: counts.missingPhotos,
          unpublished: counts.unpublished,
        },
        pendingOrders: pending,
        withdrawable: await summarizeWithdrawable(tx, at),
        recentSales: await recentSales(tx),
      };
    },
    clock,
  );
  return data;
}
