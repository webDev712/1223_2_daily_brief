import { NextRequest, NextResponse } from "next/server";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { getStoredPath } from "@/lib/img";
import { getUploadPath } from "@/lib/storage";
import { auth } from "@/auth";


export async function GET(request: NextRequest) {
  try {
    const session = await auth();

    if (!session?.user) {
        return NextResponse.json(
            { error: "Unauthorized" },
            { status: 401 }
        );
    }

    const url = request.nextUrl.searchParams.get("url");
    const name = request.nextUrl.searchParams.get("name");

    if (!url || !name) {
      return NextResponse.json(
        { error: "Missing url or name" },
        { status: 400 }
      );
    }

    const pathname = getStoredPath(url);
    const filename = pathname.startsWith("chat-attachments/") ? getUploadPath(pathname) : null;
    if (!filename) {
      return NextResponse.json(
        { error: "Invalid pathname" },
        { status: 400 }
      );
    }
    const info = await stat(filename);

    const safeName = name.replace(/[\r\n"\\/]/g, "_");

    return new NextResponse(Readable.toWeb(createReadStream(filename)) as ReadableStream, {
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Length": String(info.size),
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": `attachment; filename="${encodeURIComponent(safeName)}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return NextResponse.json({ error: "File not found" }, { status: 404 });
    }
    console.error("Download error:", error);

    return NextResponse.json(
      { error: "Failed to download file" },
      { status: 500 }
    );
  }
}