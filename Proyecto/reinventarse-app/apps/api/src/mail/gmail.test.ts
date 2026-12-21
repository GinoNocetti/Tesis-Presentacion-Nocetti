import { describe, expect, it, vi } from "vitest";
import { createPortalMail } from "../modules/f09/gmail-portal-mail.js";
import { renderPortalMail } from "../modules/f09/portal-mail-template.js";
import { gmailOrderTransport } from "../modules/f11/gmail-orders.js";
import { formatOrderConfirmation } from "../modules/f11/mail.js";
import { GmailTransport } from "./gmail.js";

const sender = "sender@gmail.com";
const recipient = "ensayo@example.invalid";
const message = {
  to: recipient,
  subject: "Invitación",
  text: "Entrá al portal: http://localhost:43229/portal#invite=synthetic",
};

describe("Gmail transport", () => {
  it("sends both order formats with an identical padded local deadline", async () => {
    const origin = "https://example.invalid";
    const order = formatOrderConfirmation(
      {
        code: "P-000000000001",
        customer_email: recipient,
        total_cents: "650000",
        created_at: new Date("2026-12-19T07:05:00Z"),
      },
      [{ item_name: "Camisa de ensayo", informed_cents: 650000 }],
      origin,
    );
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response("{}"));
    const deliver = gmailOrderTransport(new GmailTransport(
      sender,
      async () => "synthetic-token",
      request,
    ));
    expect(await deliver(order)).toBe("accepted");
    const { raw } = JSON.parse(request.mock.calls[0]![1]?.body as string) as { raw: string };
    const wire = Buffer.from(raw, "base64url").toString();
    const boundary = /multipart\/alternative; boundary="([^"]+)"/.exec(wire)?.[1];
    expect(boundary).toBeDefined();
    const [plain, html] = wire.split(`--${boundary}`).slice(1, 3).map((part) =>
      Buffer.from(part.split("\r\n\r\n")[1] ?? "", "base64").toString(),
    );
    expect(plain).toBe(order.text);
    expect(html).toBe(order.html);
    expect(plain).toContain("Vence el 02/01/27, 04:05.");
    expect(html).toContain("Vence el 02/01/27, 04:05.");
  });

  it.each(["invite", "recover", "sign-in"] as const)(
    "encodes both alternatives with the original %s link",
    async (purpose) => {
      const link = "https://example.invalid/portal?a=1&b=2#invite=synthetic";
      const content = renderPortalMail(purpose, link);
      const request = vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response("{}"));
      await new GmailTransport(
        sender,
        async () => "synthetic-token",
        request,
      ).send({ to: recipient, ...content });
      const raw = JSON.parse(request.mock.calls[0]![1]?.body as string) as {
        raw: string;
      };
      const wire = Buffer.from(raw.raw, "base64url").toString();
      const boundary = /multipart\/alternative; boundary="([^"]+)"/.exec(
        wire,
      )?.[1];
      expect(boundary).toBeDefined();
      const parts = wire
        .split(`--${boundary}`)
        .slice(1, 3)
        .map((part) => {
          const [headers, encoded] = part.split("\r\n\r\n");
          return [headers, Buffer.from(encoded ?? "", "base64").toString()];
        });
      expect(parts[0]?.[0]).toContain("text/plain; charset=UTF-8");
      expect(parts[0]?.[1]).toContain(link);
      expect(parts[1]?.[0]).toContain("text/html; charset=UTF-8");
      expect(parts[1]?.[1]).toContain('lang="es-AR"');
      expect(parts[1]?.[1]).toContain(`href="${link.replace("&", "&amp;")}"`);
    },
  );
  it("submits a private MIME message with the designated sender and recipient", async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response("{}"));
    const mail = new GmailTransport(
      sender,
      async () => "synthetic-token",
      request,
    );
    await mail.send(message);
    const [url, options] = request.mock.calls[0]!;
    expect(url).toBe(
      "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
    );
    expect(options).toMatchObject({
      method: "POST",
      redirect: "error",
      headers: { Authorization: "Bearer synthetic-token" },
    });
    const { raw } = JSON.parse(options?.body as string) as { raw: string };
    const [headers, body] = Buffer.from(raw, "base64url")
      .toString()
      .split("\r\n\r\n");
    expect(headers).toContain(
      `From: Reinventarse <${sender}>\r\nTo: <${recipient}>`,
    );
    expect(headers).toContain(
      `=?UTF-8?B?${Buffer.from(message.subject).toString("base64")}?=`,
    );
    expect(Buffer.from(body!, "base64").toString()).toBe(message.text);
  });

  it("does not retry a request with an uncertain result", async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new Error("sensitive input"));
    const mail = new GmailTransport(
      sender,
      async () => "synthetic-token",
      request,
    );
    await expect(mail.send(message)).rejects.toThrow(
      /^GMAIL_DELIVERY_UNCERTAIN$/,
    );
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("reports revoked Gmail authorization without revealing provider data", async () => {
    const token = vi.fn().mockRejectedValue({
      response: {
        data: {
          error: "invalid_grant",
          error_description: "sensitive input",
        },
      },
    });
    const request = vi.fn<typeof fetch>();
    await expect(
      new GmailTransport(sender, token, request).send(message),
    ).rejects.toThrow(/^GMAIL_REAUTH_REQUIRED$/);
    expect(request).not.toHaveBeenCalled();
  });

  it("uses the Portal destination regardless of its mail provider in production", async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    const portal = createPortalMail({ send }, null, vi.fn());
    const email = "proveedora@external.example";

    expect(portal.allows?.(email)).toBe(true);
    for (const purpose of ["invite", "recover", "sign-in"] as const) {
      await portal.deliver({ email, link: "https://example.invalid/portal", purpose });
    }

    expect(send.mock.calls.map(([message]) => message.to)).toEqual([email, email, email]);
  });

  it("rejects recipients outside the authorized list for every portal message type", async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    const portal = createPortalMail({ send }, [recipient], vi.fn());
    for (const purpose of ["invite", "recover", "sign-in"] as const) {
      await expect(
        portal.deliver({
          email: "other@example.invalid",
          link: "https://example.invalid/secret",
          purpose,
        }),
      ).rejects.toThrow("F09_RECIPIENT_NOT_ALLOWED");
      await portal.deliver({
        email: recipient,
        link: "https://example.invalid/secret",
        purpose,
      });
    }
    expect(send).toHaveBeenCalledTimes(3);
    expect(new Set(send.mock.calls.map(([sent]) => sent.subject)).size).toBe(3);
  });
});
