export interface Env {
  PDF_BUCKET: R2Bucket;
}

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Range",
  "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges, Content-Disposition",
};

function json(message: string, status: number, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { ...cors, "Content-Type": "application/json", ...extra },
  });
}

function safeFilename(key: string) {
  const raw = key.split("/").pop() || "document.pdf";
  return raw.replace(/[\r\n"\\/]/g, "_").slice(0, 180) || "document.pdf";
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === "OPTIONS") return new Response(null, { headers: cors });

    const url = new URL(request.url);
    if (url.pathname === "/health") {
      return new Response("ok", { headers: { ...cors, "Content-Type": "text/plain" } });
    }

    if (url.pathname !== "/download") return json("Not found", 404);
    if (request.method !== "GET" && request.method !== "HEAD") {
      return json("Method not allowed", 405, { Allow: "GET, HEAD, OPTIONS" });
    }

    const key = url.searchParams.get("key") || "";
    if (
      !key ||
      key.length > 1024 ||
      !key.startsWith("pagewise/") ||
      key.includes("\\") ||
      key.split("/").some((part) => part === ".." || part === ".") ||
      key.includes("\0")
    ) {
      return json("Invalid PDF object key", 400);
    }

    const head = await env.PDF_BUCKET.head(key);
    if (!head) return json("PDF not found", 404);

    const filename = safeFilename(key);
    const disposition = `attachment; filename="document.pdf"; filename*=UTF-8''${encodeURIComponent(filename)}`;
    const rangeHeader = request.headers.get("Range");

    if (request.method === "HEAD") {
      return new Response(null, {
        headers: {
          ...cors,
          "Content-Type": "application/pdf",
          "Content-Disposition": disposition,
          "Content-Length": String(head.size),
          "Accept-Ranges": "bytes",
          "Cache-Control": "private, no-store",
        },
      });
    }

    if (rangeHeader) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
      if (!match || (!match[1] && !match[2])) {
        return json("Invalid Range header", 416, { "Content-Range": `bytes */${head.size}` });
      }
      let start = match[1] ? Number.parseInt(match[1], 10) : head.size - Number.parseInt(match[2], 10);
      let end = match[1] && match[2] ? Number.parseInt(match[2], 10) : head.size - 1;
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || start >= head.size) {
        return json("Range not satisfiable", 416, { "Content-Range": `bytes */${head.size}` });
      }
      end = Math.min(end, head.size - 1);
      const length = end - start + 1;
      const object = await env.PDF_BUCKET.get(key, { range: { offset: start, length } });
      if (!object) return json("PDF not found", 404);
      return new Response(object.body, {
        status: 206,
        headers: {
          ...cors,
          "Content-Type": "application/pdf",
          "Content-Disposition": disposition,
          "Content-Length": String(length),
          "Content-Range": `bytes ${start}-${end}/${head.size}`,
          "Accept-Ranges": "bytes",
          "Cache-Control": "private, no-store",
        },
      });
    }

    const object = await env.PDF_BUCKET.get(key);
    if (!object) return json("PDF not found", 404);
    return new Response(object.body, {
      headers: {
        ...cors,
        "Content-Type": "application/pdf",
        "Content-Disposition": disposition,
        "Content-Length": String(head.size),
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, no-store",
      },
    });
  },
};
