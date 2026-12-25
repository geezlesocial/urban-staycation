export async function normalizeUnavailableContentResponse(
  response: Response,
  request: Request,
): Promise<Response> {
  if (response.status !== 200 || request.method !== "GET") return response;

  const pathname = new URL(request.url).pathname;
  if (pathname !== "/blog" && !pathname.startsWith("/blog/") && !pathname.startsWith("/pages/")) {
    return response;
  }

  if (!(response.headers.get("content-type") ?? "").includes("text/html")) return response;
  const html = await response.clone().text();
  if (!html.includes('data-cms-unavailable="true"')) return response;

  const headers = new Headers(response.headers);
  headers.set("cache-control", "no-store");
  return new Response(html, {
    status: 503,
    statusText: "Service Unavailable",
    headers,
  });
}
