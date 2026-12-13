import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { getUploadPath } from "@/lib/storage";

export async function GET(request: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const pathname = request.nextUrl.searchParams.get("pathname");
  if (!pathname || !pathname.startsWith("photos/")) {
    return NextResponse.json({ error: "Invalid pathname" }, { status: 400 });
  }
  try {
    const filename = getUploadPath(pathname);
    if (!filename) {
      return NextResponse.json({ error: "Invalid pathname" }, { status: 400 });
    }
    const info = await stat(filename);
    const contentType = await readFile(`${filename}.mime`, "utf8");
    return new NextResponse(Readable.toWeb(createReadStream(filename)) as ReadableStream, {
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(info.size),
        "Cache-Control": "private, no-cache",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return new NextResponse("Not found", { status: 404 });
    }
    console.error("Image read error:", error);
    return NextResponse.json({ error: "Failed to read image" }, { status: 500 });
  }
}
