import type { SaleQuoteRequest } from "@reinventarse/contracts";
import type { Kysely } from "kysely";
import type { DatabaseSchema } from "../../database/types.js";
import { EconomicService } from "../f04/application/economic-service.js";
import { SalesService } from "../f05/application/sales-service.js";
import { CashOperations } from "../f06/application/operations.js";
import { CorrectionsService } from "../f07/application/corrections.js";
import {
  AdminSessionService,
  type StaffActor,
} from "../security/application/admin-session-service.js";
import {
  InvalidFirebaseIdentityError,
  type FirebaseIdentityProvider,
} from "../security/application/identity-provider.js";
import { createOpaqueToken } from "../security/domain/session.js";
import type { PortalIdentityProvider, PortalMail } from "./access.js";

export const fixtureOrigin = "http://127.0.0.1:43209";
export const fixturePassword = "f09-restricted-local";
export const fixtureSocia = {
  id: "90000000-0000-4000-8000-000000000003",
  email: "semilla-f09@synthetic.invalid",
};
export const fixtureEmails = {
  a: "proveedora-a@synthetic.invalid",
  b: "proveedora-b@synthetic.invalid",
  replacement: "proveedora-a-nueva@synthetic.invalid",
  unlinked: "sin-vinculo@synthetic.invalid",
  staff: "asistencia@synthetic.invalid",
  limited: "solo-consulta@synthetic.invalid",
} as const;
export const fixtureIds = {
  a: "9a000000-0000-4000-8000-000000000001",
  b: "9b000000-0000-4000-8000-000000000002",
  staff: "90000000-0000-4000-8000-000000000001",
  limited: "90000000-0000-4000-8000-000000000002",
};

export function fixtureIdentity(
  origin: string,
  clock = () => new Date(),
  extras: readonly string[] = [],
) {
  const emails = new Set<string>([...Object.values(fixtureEmails), ...extras]);
  const codes = new Map<string, { email: string; expires: number }>();
  const tokens = new Map<
    string,
    { email: string; time: Date; viaEmail: boolean }
  >();
  const messages: { email: string; link: string; purpose: string }[] = [];
  const uid = (email: string) => "local-f09:" + email;
  const identity: FirebaseIdentityProvider & PortalIdentityProvider = {
    async verifyGoogleIdToken() {
      throw new InvalidFirebaseIdentityError();
    },
    async verifyPortalIdToken(token, method) {
      const stored = tokens.get(token);
      if (!stored || (method === "email" && !stored.viaEmail))
        throw new InvalidFirebaseIdentityError();
      return {
        uid: uid(stored.email),
        email: stored.email,
        authTime: stored.time,
        displayName: null,
      };
    },
    async getUserByUid(value) {
      const isFixtureSocia = value === fixtureSocia.id;
      const email = isFixtureSocia
        ? fixtureSocia.email
        : value.replace(/^local-f09:/, "");
      return isFixtureSocia || (emails.has(email) && uid(email) === value)
        ? {
            uid: value,
            email,
            emailVerified: true,
            disabled: false,
            isGoogleAccount: true,
            displayName: null,
            tokensValidAfterTime: null,
          }
        : null;
    },
    async findGoogleUserByVerifiedEmail() {
      return null;
    },
    async createPortalEmailLink(email, continuation) {
      const code = createOpaqueToken();
      codes.set(code, { email, expires: +clock() + 10 * 60_000 });
      const url = new URL(continuation);
      if (url.origin !== origin) throw new Error("Unexpected UAT origin");
      const fragment = new URLSearchParams(url.hash.slice(1));
      fragment.set("email", code);
      url.hash = fragment.toString();
      return url.href;
    },
  };
  const mail: PortalMail = {
    allows: (email) => emails.has(email),
    async deliver(message) {
      if (!emails.has(message.email)) throw new Error("Synthetic mailbox only");
      messages.unshift(message);
      if (messages.length > 100) messages.pop();
    },
  };
  function issue(email: string, code?: string) {
    email = email.trim().toLowerCase();
    if (
      !emails.has(email) ||
      email === fixtureEmails.staff ||
      email === fixtureEmails.limited
    )
      return null;
    if (code) {
      const challenge = codes.get(code);
      if (
        !challenge ||
        challenge.email !== email ||
        challenge.expires <= +clock()
      )
        return null;
      codes.delete(code);
    }
    const token = createOpaqueToken();
    tokens.set(token, { email, time: clock(), viaEmail: Boolean(code) });
    return token;
  }
  const googleAccounts = [...emails]
    .filter(
      (email) =>
        email !== fixtureEmails.staff && email !== fixtureEmails.limited,
    )
    .sort();
  return { identity, mail, messages, uid, issue, googleAccounts };
}

export async function preparePortalFixture(
  db: Kysely<DatabaseSchema>,
  admin: AdminSessionService,
  time: Date,
) {
  for (const key of ["staff", "limited"] as const) {
    const email = fixtureEmails[key];
    await db
      .insertInto("staff_accounts")
      .values({
        id: fixtureIds[key],
        email,
        email_normalized: email,
        firebase_uid: "local-f09:" + email,
        display_name:
          key === "staff" ? "Asistencia de prueba" : "Consulta de prueba",
        role: "empleada",
        capabilities:
          key === "staff"
            ? [
                "suppliers.read",
                "providerLinks.manage",
                "supplierAccount.read",
                "supplierAccount.statement",
              ]
            : ["suppliers.read"],
        is_enabled: true,
      })
      .onConflict((conflict) => conflict.column("id").doNothing())
      .execute();
  }
  const { id: seedId, email: seedEmail } = fixtureSocia;
  await db
    .insertInto("staff_accounts")
    .values({
      id: seedId,
      email: seedEmail,
      email_normalized: seedEmail,
      firebase_uid: seedId,
      display_name: "Socia de datos de ensayo",
      role: "socia",
      capabilities: [],
      is_enabled: true,
    })
    .onConflict((conflict) => conflict.column("id").doNothing())
    .execute();

  const finished = await db
    .selectFrom("economic_sale_funding")
    .innerJoin(
      "economic_sales",
      "economic_sales.id",
      "economic_sale_funding.sale_id",
    )
    .select("economic_sales.id")
    .where("economic_sales.buyer_supplier_id", "=", fixtureIds.a)
    .executeTakeFirst();
  if (finished) return;
  const { session } = await admin.create(
    { uid: seedId, email: seedEmail, displayName: null, authTime: time },
    time,
  );
  const actor: StaffActor = session.actor;
  const now = () => time;
  const economic = new EconomicService(db, now);
  await economic.recordOpeningFund(actor, "f09-fixture-opening-fund", {
    cash: "2000.00",
    transfer: "0.00",
  });
  for (const key of ["a", "b"] as const) {
    await db
      .insertInto("suppliers")
      .values({
        id: fixtureIds[key],
        name: "Lucía Ensayo",
        name_normalized: "lucía ensayo",
        donation_consent: "unknown",
        email: fixtureEmails[key],
      })
      .onConflict((conflict) => conflict.column("id").doNothing())
      .execute();
  }
  await economic.recordOpeningBalances(actor, "f09-fixture-opening-balances", {
    sourceKey: "F09-SINTETICO",
    entries: [
      { supplierId: fixtureIds.a, amount: "1000.00", sourceReference: "F09-A" },
      { supplierId: fixtureIds.b, amount: "250.00", sourceReference: "F09-B" },
    ],
  });
  const cash = new CashOperations(db, now);
  const withdrawal = await cash.prepare(
    actor,
    fixtureIds.a,
    "f09-fixture-prepare-withdrawal",
    { amount: "300.00", method: "cash" },
  );
  await cash.resolve(actor, withdrawal.id, "f09-fixture-confirm-withdrawal", {
    decision: "delivered",
  });
  const credit = await db
    .selectFrom("credit_origins")
    .select("id")
    .where("supplier_id", "=", fixtureIds.a)
    .where("opening_entry_id", "is not", null)
    .executeTakeFirstOrThrow();
  const revisionExists = await db
    .selectFrom("economic_corrections")
    .select("id")
    .where("actor_staff_id", "=", seedId)
    .executeTakeFirst();
  if (!revisionExists) {
    const corrections = new CorrectionsService(db, now);
    const input = {
      kind: "opening" as const,
      originId: credit.id,
      amount: "1100.00",
      source: "F09-A",
      reason: "Rectificación sintética de la fuente",
    };
    const preview = await corrections.preview(actor, input);
    await corrections.confirm(actor, "f09-fixture-correct-opening", {
      input,
      revision: preview.revision,
    });
  }

  const sales = new SalesService(db, now);
  async function sale(
    suffix: string,
    supplierId: string,
    price: number,
    name: string,
    funding: SaleQuoteRequest["funding"],
  ) {
    const label = "f09-tarifa-" + suffix;
    const id = "90000000-0000-4000-8000-00000000001" + suffix;
    await db
      .insertInto("price_tariffs")
      .values({ label, label_normalized: label, price_cents: price })
      .onConflict((conflict) => conflict.column("label").doNothing())
      .execute();
    await db
      .insertInto("inventory_items")
      .values({
        id,
        supplier_id: supplierId,
        tariff_label: label,
        product_name: name,
        status: "available",
      })
      .onConflict((conflict) => conflict.column("id").doNothing())
      .execute();
    const item = await db
      .selectFrom("inventory_items")
      .select(["code", "status"])
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
    if (item.status === "sold") return;
    const codes = [String(item.code)];
    const quote = await sales.quote(actor, { codes, funding });
    await sales.confirm(actor, "f09-fixture-sale-" + suffix, {
      codes,
      funding,
      revision: quote.revision,
      external: {
        amount: quote.external,
        method: quote.external === "0.00" ? null : "cash",
      },
    });
  }
  // Distinct business timestamps preserve deterministic FIFO and movement order.
  time.setTime(+time + 1_000);
  await sale("1", fixtureIds.a, 1_000_000, "Abrigo de ensayo A", {
    kind: "external",
  });
  time.setTime(+time + 1_000);
  await sale("2", fixtureIds.b, 240_000, "Camisa de ensayo B", {
    kind: "external",
  });
  time.setTime(+time + 1_000);
  await sale("3", fixtureIds.b, 170_000, "Pantalón de ensayo B", {
    kind: "price",
    supplierId: fixtureIds.a,
  });
  await db
    .deleteFrom("admin_sessions")
    .where("staff_id", "=", seedId)
    .execute();
}

export async function allowFixtureAdmin(
  db: Kysely<DatabaseSchema>,
  key: "staff" | "limited",
  identity: ReturnType<typeof fixtureIdentity>,
  secret: string,
  at = new Date(),
) {
  const email = fixtureEmails[key];
  return new AdminSessionService(db, identity.identity, secret).create(
    { uid: identity.uid(email), email, authTime: at, displayName: null },
    at,
  );
}
