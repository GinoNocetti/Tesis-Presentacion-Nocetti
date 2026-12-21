import { Type, type Static } from "@sinclair/typebox";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Kysely } from "kysely";
import {
  CreateOrderRequestSchema,
  ConfirmOrderRequestSchema,
  OrderConfirmationPreviewRequestSchema,
  OrderConfirmationPreviewSchema,
  OrderLookupRequestSchema,
  OrderRequestStatusSchema,
  PublicOrderDetailSchema,
  OrderCartRequestSchema,
  OrderCartSchema,
  OrderDetailSchema,
  OrderManagementQuerySchema,
  OrderDiscardRequestSchema,
  RecoveredOrderSchema,
  OrdersPageSchema,
  OrderSummarySchema,
  RecentOrdersRequestSchema,
  RecentOrdersSchema,
  type CreateOrderRequest,
  type OrderManagementQuery,
} from "@reinventarse/contracts";
import type { DatabaseSchema } from "../../database/types.js";
import { HttpError } from "../../http/errors.js";
import {
  requireCsrf,
  requireIdempotencyKey,
} from "../../http/request-integrity.js";
import { requireCapability } from "../f04/application/economic-service.js";
import { hasCapability } from "../security/domain/capabilities.js";
import { OrdersService } from "./orders.js";
import { OrderRequests } from "./order-requests.js";
import { ordersPermission } from "./sale-link.js";

export interface OrdersDependencies {
  database: Kysely<DatabaseSchema>;
  appOrigin: string;
  accepting: boolean;
  linkSecret: string;
  clock?: () => Date;
  acceptsRecipient?: (email: string) => boolean;
}

const params = Type.Object({ id: Type.String({ format: "uuid" }) });

function staff(request: FastifyRequest) {
  const actor = request.adminSession?.actor;
  if (!actor)
    throw new HttpError(
      401,
      "ADMIN_SESSION_REQUIRED",
      "Iniciá sesión para gestionar pedidos.",
    );
  requireCapability(actor, ordersPermission);
  return actor;
}

function attempt(request: FastifyRequest) {
  const key = requireIdempotencyKey(request);
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(
      key,
    )
  )
    throw new HttpError(
      400,
      "ORDER_ATTEMPT_INVALID",
      "No pudimos identificar el intento. Volvé al carrito.",
    );
  return key;
}

export function registerOrderRoutes(
  app: FastifyInstance,
  deps: OrdersDependencies,
) {
  const orders = new OrdersService(deps.database, deps.clock);
  const requests = new OrderRequests(
    deps.database,
    deps.linkSecret,
    deps.clock,
  );
  const publicUrl = "/api/v1/orders";
  const management = "/api/v1/order-management";
  const publicWrite = (max: number) => ({
    isPublic: true,
    rateLimit: { max, timeWindow: "1 minute" },
  });
  function requireOrigin(request: FastifyRequest) {
    if (request.headers.origin !== deps.appOrigin)
      throw new HttpError(
        403,
        "ORDER_ORIGIN_INVALID",
        "Abrí la tienda para continuar.",
      );
  }
  function requireAccepting() {
    if (!deps.accepting)
      throw new HttpError(
        503,
        "ORDERS_UNAVAILABLE",
        "La tienda no está recibiendo pedidos en este momento.",
      );
  }

  app.get(
    `${publicUrl}/config`,
    {
      config: { isPublic: true },
      schema: { response: { 200: Type.Object({ accepting: Type.Boolean() }) } },
    },
    async (_request, reply) =>
      reply
        .header("Cache-Control", "no-store")
        .send({ accepting: deps.accepting }),
  );

  app.post<{ Body: Static<typeof OrderCartRequestSchema> }>(
    `${publicUrl}/cart`,
    {
      bodyLimit: 4096,
      config: publicWrite(60),
      schema: {
        body: OrderCartRequestSchema,
        response: { 200: OrderCartSchema },
      },
    },
    async (request, reply) => {
      requireOrigin(request);
      return reply
        .header("Cache-Control", "no-store")
        .send(await orders.cart(request.body.codes));
    },
  );

  app.post<{ Body: CreateOrderRequest }>(
    publicUrl,
    {
      bodyLimit: 4096,
      config: publicWrite(12),
      schema: {
        body: CreateOrderRequestSchema,
        response: { 200: OrderRequestStatusSchema },
      },
    },
    async (request, reply) => {
      requireOrigin(request);
      requireAccepting();
      if (deps.acceptsRecipient && !deps.acceptsRecipient(request.body.email))
        throw new HttpError(
          422,
          "ORDER_DEMO_RECIPIENT_NOT_ALLOWED",
          "Usá el Gmail autorizado para la prueba o una dirección bajo example.invalid.",
        );
      return reply
        .header("Cache-Control", "no-store")
        .send(await requests.create(attempt(request), request.body));
    },
  );

  app.post(
    `${publicUrl}/request/status`,
    {
      bodyLimit: 1024,
      config: publicWrite(30),
      schema: { response: { 200: OrderRequestStatusSchema } },
    },
    async (request, reply) => {
      requireOrigin(request);
      return reply
        .header("Cache-Control", "no-store")
        .send(await requests.status(attempt(request)));
    },
  );

  app.post(
    `${publicUrl}/request/resend`,
    {
      bodyLimit: 1024,
      config: publicWrite(8),
      schema: { response: { 200: OrderRequestStatusSchema } },
    },
    async (request, reply) => {
      requireOrigin(request);
      requireAccepting();
      return reply
        .header("Cache-Control", "no-store")
        .send(await requests.resend(attempt(request)));
    },
  );

  app.post<{ Body: Static<typeof OrderConfirmationPreviewRequestSchema> }>(
    `${publicUrl}/confirmation/preview`,
    {
      bodyLimit: 1024,
      config: publicWrite(20),
      schema: {
        body: OrderConfirmationPreviewRequestSchema,
        response: { 200: OrderConfirmationPreviewSchema },
      },
    },
    async (request, reply) => {
      requireOrigin(request);
      return reply
        .header("Cache-Control", "no-store")
        .send(await requests.preview(request.body.token));
    },
  );

  app.post<{ Body: Static<typeof ConfirmOrderRequestSchema> }>(
    `${publicUrl}/confirmation`,
    {
      bodyLimit: 1024,
      config: publicWrite(12),
      schema: {
        body: ConfirmOrderRequestSchema,
        response: { 200: RecoveredOrderSchema },
      },
    },
    async (request, reply) => {
      requireOrigin(request);
      return reply
        .header("Cache-Control", "no-store")
        .send(
          await requests.confirm(request.body.token, request.body.revision),
        );
    },
  );

  app.post<{ Body: Static<typeof OrderConfirmationPreviewRequestSchema> }>(
    `${publicUrl}/confirmation/cancel`,
    {
      bodyLimit: 1024,
      config: publicWrite(12),
      schema: { body: OrderConfirmationPreviewRequestSchema },
    },
    async (request, reply) => {
      requireOrigin(request);
      await requests.cancel(request.body.token);
      return reply.header("Cache-Control", "no-store").code(204).send();
    },
  );

  app.post<{ Body: Static<typeof OrderLookupRequestSchema> }>(
    `${publicUrl}/lookup`,
    {
      bodyLimit: 1024,
      config: publicWrite(12),
      schema: {
        body: OrderLookupRequestSchema,
        response: { 200: PublicOrderDetailSchema },
      },
    },
    async (request, reply) => {
      requireOrigin(request);
      return reply
        .header("Cache-Control", "no-store")
        .send(await orders.lookup(request.body.code));
    },
  );

  app.post(
    `${publicUrl}/attempt`,
    {
      bodyLimit: 1024,
      config: publicWrite(30),
      schema: { response: { 200: RecoveredOrderSchema } },
    },
    async (request, reply) => {
      requireOrigin(request);
      return reply
        .header("Cache-Control", "no-store")
        .send(await orders.recover(attempt(request)));
    },
  );

  app.post<{ Body: Static<typeof RecentOrdersRequestSchema> }>(
    `${publicUrl}/recent`,
    {
      bodyLimit: 2048,
      config: publicWrite(30),
      schema: {
        body: RecentOrdersRequestSchema,
        response: { 200: RecentOrdersSchema },
      },
    },
    async (request, reply) => {
      requireOrigin(request);
      return reply
        .header("Cache-Control", "no-store")
        .send({ items: await orders.recent(request.body.attempts) });
    },
  );

  app.get<{ Querystring: OrderManagementQuery }>(
    management,
    {
      schema: {
        querystring: OrderManagementQuerySchema,
        response: { 200: OrdersPageSchema },
      },
    },
    async (request, reply) => {
      staff(request);
      return reply
        .header("Cache-Control", "no-store")
        .send(await orders.list(request.query));
    },
  );

  app.get(
    `${management}/summary`,
    { schema: { response: { 200: OrderSummarySchema } } },
    async (request, reply) => {
      staff(request);
      return reply
        .header("Cache-Control", "no-store")
        .send(await orders.summarize());
    },
  );

  app.get<{ Params: Static<typeof params> }>(
    `${management}/:id`,
    {
      schema: { params, response: { 200: OrderDetailSchema } },
    },
    async (request, reply) => {
      const actor = staff(request);
      return reply
        .header("Cache-Control", "no-store")
        .send(
          await orders.detail(
            request.params.id,
            hasCapability(actor.role, actor.capabilities, "inventory.manage"),
          ),
        );
    },
  );

  app.post<{
    Params: Static<typeof params>;
    Body: Static<typeof OrderDiscardRequestSchema>;
  }>(
    `${management}/:id/discard`,
    {
      bodyLimit: 4096,
      schema: { params, body: OrderDiscardRequestSchema },
    },
    async (request, reply) => {
      requireCsrf(request, deps.appOrigin);
      await orders.discard(staff(request), request.params.id, request.body.reason);
      return reply.code(204).send();
    },
  );
}
