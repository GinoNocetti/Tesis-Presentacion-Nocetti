import type { Migration, MigrationProvider } from "kysely/migration";
import { foundationMigration } from "./f01-foundation.js";
import { securityMigration } from "./f02-security.js";
import { operationsMigration } from "./f03-operations.js";
import { intakeBatchesMigration } from "./f03-intake-batches.js";
import { inventoryProductNameMigration } from "./f03-inventory-product-name.js";
import { economicsMigration } from "./f04-economics.js";
import { salesMigration } from "./f05-sales.js";
import { withdrawalsCashMigration } from "./f06-withdrawals-cash.js";
import { withdrawalHistoryMigration } from "./f06-withdrawal-history.js";
import { correctionsMigration } from "./f07-corrections.js";
import { tariffRemovalsMigration } from "./f03-tariff-removals.js";
import { analyticsMigration } from "./f08-analytics.js";
import { transitionMigration } from "./f08-transition.js";

import { salesClassificationMigration } from "./f08-sales-classification.js";
import { supplierPortalMigration } from "./f09-supplier-portal.js";
import { publicCatalogMigration } from "./f10-public-catalog.js";
import { catalogPhotoDraftMigration } from "./f10-photo-drafts.js";
import { ordersMigration } from "./f11-orders.js";
import { orderAccessMigration } from "./f11-orders-access.js";
import { correctionTariffMigration } from "./f07-correction-tariff.js";
import { orderRequestsMigration } from "./f11-order-requests.js";
import { orderReviewMigration } from "./f11-order-review.js";
import { portalEmailControlsMigration } from "./f09-portal-email-controls.js";
import { latestPortalVerificationMigration } from "./f09-latest-verification.js";
import { portalSignInAllowanceMigration } from "./f09-sign-in-allowance.js";

const migrations: Readonly<Record<string, Migration>> = {
  "001_f01_foundation": foundationMigration,
  "002_f02_security": securityMigration,
  "003_f03_operations": operationsMigration,
  "004_f03_intake_batches": intakeBatchesMigration,
  "005_f03_inventory_product_name": inventoryProductNameMigration,
  "006_f04_economics": economicsMigration,
  "007_f05_sales": salesMigration,
  "008_f06_withdrawals_cash": withdrawalsCashMigration,
  "009_f06_withdrawal_history": withdrawalHistoryMigration,
  "010_f07_corrections": correctionsMigration,
  "011_f03_tariff_removals": tariffRemovalsMigration,
  "012_f08_analytics": analyticsMigration,
  "013_f08_transition": transitionMigration,
  "014_f08_sales_classification": salesClassificationMigration,
  "015_f09_supplier_portal": supplierPortalMigration,
  "016_f10_public_catalog": publicCatalogMigration,
  "017_f10_photo_drafts": catalogPhotoDraftMigration,
  "018_f11_orders": ordersMigration,
  "019_f11_orders_access": orderAccessMigration,
  "020_f07_correction_tariff": correctionTariffMigration,
  "021_f11_order_requests": orderRequestsMigration,
  "022_f11_order_review": orderReviewMigration,
  "023_f09_portal_email_controls": portalEmailControlsMigration,
  "024_f09_latest_verification": latestPortalVerificationMigration,
  "025_f09_sign_in_allowance": portalSignInAllowanceMigration,
};

export class ApplicationMigrationProvider implements MigrationProvider {
  async getMigrations(): Promise<Record<string, Migration>> {
    return { ...migrations };
  }
}
