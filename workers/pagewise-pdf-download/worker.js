const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Range",
  "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges, Content-Disposition",
};
function json(message, status, extra = {}) {
  return new Response(JSON.stringify({ error: message }), { status, headers: { ...cors, "Content-Type": "application/json", ...extra } });
}
function safeFilename(key) {
  const raw = key.split("/").pop() || "document.pdf";
  return raw.replace(/[\r\n"\\/]/g, "_").slice(0, 180) || "document.pdf";
}
export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { headers: cors });
    const url = new URL(request.url);
    if (url.pathname === "/health") return new Response("ok", { headers: { ...cors, "Content-Type": "text/plain" } });
    if (url.pathname !== "/download") return json("Not found", 404);
    if (request.method !== "GET" && request.method !== "HEAD") return json("Method not allowed", 405, { Allow: "GET, HEAD, OPTIONS" });
    const key = url.searchParams.get("key") || "";
    if (!key || key.length > 1024 || !key.startsWith("pagewise/") || key.includes("\\") || key.includes("\0") || key.split("/").some(p => p === ".." || p === ".")) return json("Invalid PDF object key", 400);
    const head = await env.PDF_BUCKET.head(key);
    if (!head) return json("PDF not found", 404);
    const disposition = `attachment; filename="document.pdf"; filename*=UTF-8''${encodeURIComponent(safeFilename(key))}`;
    const headers = { ...cors, "Content-Type": "application/pdf", "Content-Disposition": disposition, "Accept-Ranges": "bytes", "Cache-Control": "private, no-store" };
    if (request.method === "HEAD") return new Response(null, { headers: { ...headers, "Content-Length": String(head.size) } });
    const range = request.headers.get("Range");
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (!m || (!m[1] && !m[2])) return json("Invalid Range header", 416, { "Content-Range": `bytes */${head.size}` });
      let start = m[1] ? Number.parseInt(m[1], 10) : head.size - Number.parseInt(m[2], 10);
      let end = m[1] && m[2] ? Number.parseInt(m[2], 10) : head.size - 1;
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || start >= head.size) return json("Range not satisfiable", 416, { "Content-Range": `bytes */${head.size}` });
      end = Math.min(end, head.size - 1);
      const length = end - start + 1;
      const obj = await env.PDF_BUCKET.get(key, { range: { offset: start, length } });
      if (!obj) return json("PDF not found", 404);
      return new Response(obj.body, { status: 206, headers: { ...headers, "Content-Length": String(length), "Content-Range": `bytes ${start}-${end}/${head.size}` } });
    }
    const obj = await env.PDF_BUCKET.get(key);
    if (!obj) return json("PDF not found", 404);
    return new Response(obj.body, { headers: { ...headers, "Content-Length": String(head.size) } });
  }
};