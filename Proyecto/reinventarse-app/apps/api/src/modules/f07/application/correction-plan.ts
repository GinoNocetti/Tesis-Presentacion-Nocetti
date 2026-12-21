import { randomUUID } from "node:crypto";
import type {
  Correction,
  CorrectionPreview,
  CorrectionResult,
} from "@reinventarse/contracts";
import type { Kysely, Transaction } from "kysely";
import type { DatabaseSchema } from "../../../database/types.js";
import { HttpError } from "../../../http/errors.js";

export type CorrectionActor = {
  id: string;
  role: "socia" | "empleada";
  display_name: string | null;
};
export type Db = Kysely<DatabaseSchema>;
export type Tx = Transaction<DatabaseSchema>;
export type Row = CorrectionPreview["rows"][number];
export type Source = {
  sale_line_id?: string;
  withdrawal_id?: string;
  opening_entry_id?: string;
  cash_movement_id?: string;
};

export type Plan = {
  rows: Row[];
  snapshot: unknown;
  apply: (
    tx: Tx,
    actor: CorrectionActor,
    at: Date,
    rows: Row[],
  ) => Promise<CorrectionResult>;
};

export function figure(label: string, before: string, after: string): Row {
  return { label, before, after, monetary: true };
}

export function reject(message: string): never {
  throw new HttpError(409, "CORRECTION_REVIEW_REQUIRED", message);
}

export async function record(
  db: Tx,
  source: Source,
  input: Correction,
  actor: CorrectionActor,
  at: Date,
  before: unknown,
  after: unknown,
  rows: Row[],
  kind: Correction["kind"] | "blocked" = input.kind,
) {
  const [column, value] = Object.entries(source)[0]!;
  const previous = await db
    .selectFrom("economic_corrections")
    .select("id")
    .where(column as keyof Source, "=", value)
    .orderBy("recorded_at", "desc")
    .orderBy("id", "desc")
    .executeTakeFirst();
  const id = randomUUID();
  await db
    .insertInto("economic_corrections")
    .values({
      id,
      sale_line_id: null,
      withdrawal_id: null,
      opening_entry_id: null,
      ...source,
      kind,
      reason: input.reason.trim(),
      supersedes_id: previous?.id ?? null,
      before_state: JSON.stringify(before),
      after_state: JSON.stringify({
        data: after,
        rows,
        actor: actor.display_name ?? actor.role,
      }),
      recorded_at: at,
      actor_staff_id: actor.id,
    })
    .execute();
  return id;
}

export async function guardAccounts(db: Db, ids: (string | null)[]) {
  const accounts = [...new Set(ids.filter((id): id is string => id !== null))];
  if (!accounts.length) return;
  const blocked = await db
    .selectFrom("withdrawal_intents")
    .select("id")
    .where("supplier_id", "in", accounts)
    .where("status", "in", ["protected", "uncertain"])
    .executeTakeFirst();
  if (blocked)
    reject("Una cuenta está protegida por un retiro pendiente de resolución.");
}
