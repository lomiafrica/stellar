const UPSTREAM_ORIGIN = "https://lab-production-5fac.up.railway.app";
const PUBLIC_HOST = "stellar.lomi.africa";

export default {
  async fetch(request) {
    const incomingUrl = new URL(request.url);
    const upstreamUrl = new URL(
      incomingUrl.pathname + incomingUrl.search,
      UPSTREAM_ORIGIN,
    );

    const headers = new Headers(request.headers);
    headers.delete("host");
    headers.set("x-forwarded-host", PUBLIC_HOST);
    headers.set("x-forwarded-proto", "https");

    const method = request.method.toUpperCase();
    const init = {
      method,
      headers,
      redirect: "manual",
    };
    if (method !== "GET" && method !== "HEAD") {
      init.body = request.body;
    }

    const response = await fetch(upstreamUrl.toString(), init);
    const outHeaders = new Headers(response.headers);
    const location = outHeaders.get("location");
    if (location && location.startsWith(UPSTREAM_ORIGIN)) {
      outHeaders.set(
        "location",
        `https://${PUBLIC_HOST}${location.slice(UPSTREAM_ORIGIN.length)}`,
      );
    }

    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: outHeaders,
    });
  },
};
