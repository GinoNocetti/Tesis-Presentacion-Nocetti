import { Type, type Static } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import { hashRequest } from "../../http/request-hash.js";
import { HttpError } from "../../http/errors.js";
import { cents, sumMoney } from "../f04/domain/money.js";
import { reportPeriod } from "./report-snapshot.js";

const rules = { additionalProperties: false };
const sourceRef = Type.String({ pattern: "^[A-Za-z0-9._:/-]{1,64}$" });
const uuid = Type.String({
  pattern: "^[a-fA-F0-9]{8}-(?:[a-fA-F0-9]{4}-){3}[a-fA-F0-9]{12}$",
});
const day = Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" });
const amount = Type.String({ pattern: "^(0|[1-9][0-9]{0,15})[.][0-9]{2}$" });
const name = (length: number) =>
  Type.String({
    minLength: 1,
    maxLength: length,
    pattern: "^(?=.*\\S)[^\\x00-\\x1F\\x7F]+$",
  });

const Supplier = Type.Object(
  {
    reference: sourceRef,
    name: name(160),
    donation: Type.Union([
      Type.Literal("yes"),
      Type.Literal("no"),
      Type.Literal("unknown"),
    ]),
    archived: Type.Optional(Type.Boolean()),
    opening: Type.Union([amount, Type.Null()]),
  },
  rules,
);
const Garment = Type.Object(
  {
    reference: sourceRef,
    code: Type.String({ pattern: "^[1-9][0-9]{0,18}$" }),
    supplierReference: sourceRef,
    tariffLabel: name(80),
    categoryId: Type.Optional(uuid),
    subcategoryId: Type.Optional(uuid),
    segmentId: Type.Optional(uuid),
    receivedOn: Type.Optional(day),
    productName: Type.Optional(name(160)),
    color: Type.Optional(name(80)),
    size: Type.Optional(name(80)),
    brand: Type.Optional(name(120)),
  },
  rules,
);
const PendingOperation = Type.Object(
  {
    reference: sourceRef,
    kind: Type.Union([
      Type.Literal("sale"),
      Type.Literal("withdrawal"),
      Type.Literal("cash"),
      Type.Literal("inventory"),
    ]),
  },
  rules,
);

const Manifest = Type.Object(
  {
    version: Type.Literal(1),
    environment: Type.Literal("synthetic"),
    sourceKey: sourceRef,
    cutoff: Type.String({
      pattern: "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{3})?Z$",
    }),
    openingFund: Type.Object({ cash: amount, transfer: amount }, rules),
    pendingOperations: Type.Array(PendingOperation, { maxItems: 1000 }),
    lots: Type.Array(
      Type.Object(
        {
          suppliers: Type.Array(Supplier, { minItems: 1, maxItems: 250 }),
          garments: Type.Array(Garment, { maxItems: 5000 }),
        },
        rules,
      ),
      { minItems: 1, maxItems: 50 },
    ),
  },
  rules,
);
export type TransitionManifest = Static<typeof Manifest>;

export function transitionError(reason: string, message: string): never {
  throw new HttpError(409, reason, message);
}

export function parseTransitionManifest(input: unknown) {
  if (!Value.Check(Manifest, input)) {
    const paths = [
      ...new Set(
        [...Value.Errors(Manifest, input)].map((error) => error.path || "/"),
      ),
    ].slice(0, 20);
    throw new HttpError(
      422,
      "TRANSITION_MANIFEST_INVALID",
      "Revisá los campos del manifiesto: " + paths.join(", "),
    );
  }
  const cutoff = new Date(input.cutoff);
  if (
    !Number.isFinite(cutoff.getTime()) ||
    cutoff.toISOString().slice(0, 19) !== input.cutoff.slice(0, 19)
  )
    throw new HttpError(
      422,
      "TRANSITION_CUTOFF_INVALID",
      "Indicá un corte válido en UTC.",
    );
  cents(sumMoney([input.openingFund.cash, input.openingFund.transfer]));

  const codes = new Set<string>();
  const supplierRefs = new Set<string>();
  const garmentRefs = new Set<string>();
  function unique(seen: Set<string>, value: string, kind: string) {
    if (seen.has(value))
      transitionError(
        "TRANSITION_DUPLICATE",
        `Referencia repetida en ${kind}: ${value}.`,
      );
    seen.add(value);
  }
  for (const lot of input.lots) {
    const ownSuppliers = new Set(
      lot.suppliers.map((supplier) => supplier.reference),
    );
    for (const supplier of lot.suppliers)
      unique(supplierRefs, supplier.reference, "proveedoras");
    for (const garment of lot.garments) {
      unique(garmentRefs, garment.reference, "prendas");
      unique(codes, garment.code, "códigos");
      if (BigInt(garment.code) >= 9_223_372_036_854_775_807n)
        transitionError(
          "TRANSITION_ITEM_CODE",
          `Código inválido en ${garment.reference}.`,
        );
      if (!ownSuppliers.has(garment.supplierReference))
        transitionError(
          "TRANSITION_CORRESPONDENCE",
          `Confirmá la titular de ${garment.reference} dentro de su lote.`,
        );
      if (garment.subcategoryId && !garment.categoryId)
        transitionError(
          "TRANSITION_CLASSIFICATION",
          `Falta categoría para ${garment.reference}.`,
        );
      if (garment.receivedOn)
        reportPeriod({ unit: "day", date: garment.receivedOn });
    }
  }
  const pending = new Set<string>();
  for (const operation of input.pendingOperations)
    unique(pending, operation.reference, "operaciones pendientes");

  return { manifest: input, fingerprint: hashRequest(input), cutoff };
}
export type TransitionPlan = ReturnType<typeof parseTransitionManifest>;
