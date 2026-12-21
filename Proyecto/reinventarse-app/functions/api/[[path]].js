// Keep session cookies and CSRF on the Pages origin. The target is deployment
// configuration, never a URL supplied by the caller.
export async function onRequest({ request, env }) {
  let target;
  try {
    target = new URL(env.API_ORIGIN);
  } catch {
    return new Response("API configuration unavailable", { status: 503 });
  }
  if (
    target.protocol !== "https:" ||
    !target.hostname.endsWith(".onrender.com") ||
    target.pathname !== "/"
  ) {
    return new Response("API configuration unavailable", { status: 503 });
  }
  const incoming = new URL(request.url);
  target.pathname = incoming.pathname;
  target.search = incoming.search;
  const headers = new Headers(request.headers);
  headers.delete("host");
  headers.delete("x-forwarded-for");
  headers.delete("x-forwarded-host");
  try {
    const response = await fetch(target, {
      method: request.method,
      headers,
      body: ["GET", "HEAD"].includes(request.method) ? undefined : request.body,
      redirect: "manual",
    });
    const result = new Response(response.body, response);
    result.headers.set("cache-control", "no-store");
    return result;
  } catch {
    return new Response("API temporarily unavailable", {
      status: 503,
      headers: { "cache-control": "no-store" },
    });
  }
}
