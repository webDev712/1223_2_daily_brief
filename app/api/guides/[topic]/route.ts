import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { auth } from "@/auth";
import { guides } from "@/lib/videoGuides";

export async function GET(request: Request, context: { params: Promise<{ topic: string }> }) {
  const { topic } = await context.params;
  if (!Object.hasOwn(guides, topic)) return new Response(null, { status: 404 });
  // if (!(await auth())?.user.company_id) return new Response(null, { status: 401 });

  const folder = process.env.UPLOAD_DIR || (process.env.NODE_ENV === "development" ? ".local-uploads" : null);
  if (!folder) return new Response(null, { status: 503 });
  const path = join(folder, "guides", "v1", topic + ".mp4");
  const file = await stat(path).catch(() => null);
  if (!file?.isFile()) return new Response(null, { status: 404 });

  const size = file.size;
  const range = request.method === "HEAD" ? null : request.headers.get("range");
  let start = 0;
  let end = size - 1;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    const invalid = () => new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    if (!match || (!match[1] && !match[2])) return invalid();
    start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
    if (match[1] && match[2]) end = Math.min(end, Number(match[2]));
    if (start > end) return invalid();
  }

  const headers = new Headers({
    "Content-Type": "video/mp4",
    "Accept-Ranges": "bytes",
    "Content-Length": String(end - start + 1),
    "Cache-Control": "private, max-age=86400",
  });
  if (range) headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
  const body = request.method === "HEAD" ? null : Readable.toWeb(
    createReadStream(path, { start, end }),
    { strategy: { highWaterMark: 1 } },
  ) as ReadableStream<Uint8Array>;
  return new Response(body, { status: range ? 206 : 200, headers });
}

export const HEAD = GET;
