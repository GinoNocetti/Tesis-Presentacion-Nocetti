import { describe, expect, it, vi } from "vitest";
import {
  measurementBody,
  measurementTransport,
  readClient,
} from "./google-analytics.js";

const transactionId = "8ecba255-8cb1-441b-9ea5-6a6f464fb59b";
const revisionId = "9df98c84-9d7e-4269-afbf-3d8d707638af";
const sale = {
  transactionId,
  occurredAt: "2026-11-25T18:00:00.000Z",
  currency: "ARS" as const,
  quantity: 2,
  value: "10000.00",
};

describe("F08 contrato de Analytics", () => {
  it("mantiene fecha y omite campos personales aunque el outbox contenga claves adicionales", () => {
    const payload = {
      ...sale,
      email: "contacto@example.invalid",
      balance: "99.00",
      staffId: "privado",
    };
    expect(measurementBody(payload, "123.456")).toEqual({
      client_id: "123.456",
      timestamp_micros: Date.parse(sale.occurredAt) * 1000,
      validation_behavior: "ENFORCE_RECOMMENDATIONS",
      events: [
        {
          name: "rv_sale_confirmed",
          params: {
            event_id: transactionId + ":confirmed",
            transaction_id: transactionId,
            currency: "ARS",
            value: 10000,
            rv_units: 2,
            rv_version: 1,
          },
        },
      ],
    });
    expect(() =>
      measurementBody({ ...sale, value: "9999999999999999.99" }, "123.456"),
    ).toThrow();
  });

  it("representa reversión y reemplazo con signo, con diferencia comercial informativa", () => {
    const body = measurementBody(
      {
        ...sale,
        revisionId,
        parts: [
          { kind: "exchange-reversal", quantity: -1, value: "-9000.00" },
          { kind: "exchange-replacement", quantity: 1, value: "7000.00" },
          { kind: "retained", quantity: 0, value: "0.00", retained: "2000.00" },
        ],
      },
      "123.456",
    );
    expect(
      body.events.map((event) => [
        event.name,
        event.params.value,
        event.params.rv_units,
      ]),
    ).toEqual([
      ["rv_exchange_reversal", -9000, -1],
      ["rv_exchange_replacement", 7000, 1],
      ["rv_exchange_retained", 0, 0],
    ]);
    expect(body.events[2]?.params.rv_retained).toBe(2000);
  });

  it("distingue acuse HTTP, rechazo y envío incierto sin reenviar por su cuenta", async () => {
    const provider = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(null, { status: 429 }))
      .mockRejectedValueOnce(new Error("Respuesta interrumpida"));
    const sender = measurementTransport(
      { measurementId: "G-TEST", secret: "fake", technicalClientId: "123.456" },
      provider,
    );
    expect(await sender.send(sale)).toBe("delivered");
    expect(await sender.send(sale)).toBe("rejected");
    expect(await sender.send(sale)).toBe("uncertain");
    expect(provider).toHaveBeenCalledTimes(3);
    expect((provider.mock.calls[0]?.[0] as URL).hostname).toBe(
      "www.google-analytics.com",
    );
  });

  it("restringe dimensiones de lectura y distingue ausencia confirmada de pérdida de datos", async () => {
    const provider = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({
          reports: [
            { rows: [{ metricValues: [{ value: "12" }] }] },
            { rows: [{ metricValues: [{ value: "31" }] }] },
            {
              rows: [
                {
                  dimensionValues: [{ value: transactionId }],
                  metricValues: [{ value: "9" }],
                },
              ],
              rowCount: 2,
            },
            { rows: [{ dimensionValues: [{ value: "20261125" }], metricValues: [{ value: "12" }] }] },
            { rows: [{ dimensionValues: [{ value: "20261126" }], metricValues: [{ value: "31" }] }] },
          ],
        }),
      )
      .mockResolvedValueOnce(Response.json({ reports: [{
        rowCount: 2,
        rows: [{ dimensionValues: [{ value: "(not set)" }], metricValues: [{ value: "22" }] }],
      }] }))
      .mockResolvedValueOnce(Response.json({ reports: [{}, {}, {}, {}, {}] }))
      .mockResolvedValueOnce(
        Response.json({
          reports: [{ metadata: { subjectToThresholding: true } }, {}, {}, {}, {}],
        }),
      );
    const reader = readClient(
      { propertyId: "12345", credentialFile: "synthetic-unused" },
      provider,
      async () => "mock-read-token",
    );
    const dates = { startDate: "2026-11-25", endDate: "2026-11-26" };
    expect(await reader.navigation(dates)).toEqual({
      visits: 12,
      views: 31,
      previous: null,
      timeline: [
        { on: "2026-11-25", visits: 12, views: 0 },
        { on: "2026-11-26", visits: 0, views: 31 },
      ],
      items: [{ id: transactionId, views: 9 }],
      itemsTruncated: true,
    });
    const request = JSON.parse(String(provider.mock.calls[0]?.[1]?.body));
    expect(request.requests[0].metrics).toEqual([{ name: "sessions" }]);
    expect(request.requests[2].dimensions).toEqual([
      { name: "customEvent:rv_item_id" },
    ]);
    expect(JSON.parse(String(provider.mock.calls[1]?.[1]?.body)).requests[0].offset).toBe("1");
    expect(await reader.navigation(dates)).toEqual({
      visits: 0,
      views: 0,
      previous: null,
      timeline: [],
      items: [],
      itemsTruncated: false,
    });
    await expect(reader.navigation(dates)).rejects.toThrow(
      "Incomplete analytics reports",
    );
  });
});
