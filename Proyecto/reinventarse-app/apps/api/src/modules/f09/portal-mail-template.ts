import type { PortalMail } from "./access.js";

const templates = {
  invite: {
    subject: "Invitación al portal de Reinventarse",
    title: "Activá tu acceso",
    intro:
      "El equipo de Reinventarse te invita a consultar tu saldo, tus movimientos y el dinero de tus ventas.",
    action: "Activar mi acceso",
    validity:
      "La invitación es personal, vence a las 24 horas y se puede usar una sola vez.",
  },
  "sign-in": {
    subject: "Tu enlace de acceso a Reinventarse",
    title: "Ingresá a tu cuenta",
    intro:
      "Abrí este enlace para verificar tu correo y consultar tu cuenta de proveedora.",
    action: "Ingresar al portal",
    validity:
      "El enlace es personal, vence y solo se puede usar una vez. Si ya no funciona, pedí uno nuevo desde el portal.",
  },
  recover: {
    subject: "Recuperá tu acceso a Reinventarse",
    title: "Recuperá tu acceso",
    intro:
      "El equipo de Reinventarse inició la recuperación de tu acceso. Verificá el correo nuevo para seguir consultando tu cuenta.",
    action: "Recuperar mi acceso",
    validity:
      "El enlace es personal, vence a las 24 horas y se puede usar una sola vez.",
  },
} as const;

export function renderPortalMail(
  purpose: Parameters<PortalMail["deliver"]>[0]["purpose"],
  link: string,
) {
  const url = new URL(link);
  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    (url.protocol === "http:" &&
      !["127.0.0.1", "localhost"].includes(url.hostname))
  ) {
    throw new Error("PORTAL_MAIL_LINK_INVALID");
  }
  const href = link
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
  const { subject, title, intro, action, validity } = templates[purpose];
  const assistance =
    "Si necesitás ayuda, contactá al equipo de Reinventarse por el canal habitual.";
  const ignore = "Si no esperabas este mensaje, podés ignorarlo.";
  const text = [
    "Reinventarse",
    title,
    intro,
    `${action}: ${link}`,
    validity,
    assistance,
    ignore,
  ].join("\r\n\r\n");
  // Email clients need inline styles. These colors match the Reinventarse brand and canvas tokens.
  const html = `<!doctype html><html lang="es-AR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"></head>
  <body style="margin:0;background:#f5f2eb;color:#24332c;font:16px/1.55 Arial,sans-serif">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f2eb"><tr><td align="center" style="padding:24px 14px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:540px;background:#ffffff;border:1px solid #d8ded8;border-radius:16px;text-align:left"><tr><td style="padding:28px 22px">
      <p style="color:#244c3b;margin:0;font-weight:bold">Reinventarse</p><h1 style="margin:10px 0;font-size:26px;line-height:1.2">${title}</h1>
      <p>${intro}</p><p align="center" style="margin:24px 0;text-align:center"><a href="${href}" style="display:inline-block;background:#285d48;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 18px;border-radius:8px">${action}</a></p>
      <p>${validity}</p><p style="color:#58675f">${assistance}</p><p style="color:#58675f;margin-bottom:0">${ignore}</p>
    </td></tr></table>
  </td></tr></table></body></html>`;
  return { subject, text, html };
}
