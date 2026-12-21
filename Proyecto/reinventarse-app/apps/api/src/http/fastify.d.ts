import "fastify";
import type { ActiveAdminSession } from "../modules/security/application/admin-session-service.js";

declare module "fastify" {
  interface FastifyRequest {
    adminSession: ActiveAdminSession | null;
  }

  interface FastifyContextConfig {
    isPublic?: boolean;
  }
}
