import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { saveUpload } from "@/lib/storage";

export async function POST(request: Request) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const formData = await request.formData();
    const file = formData.get("file");

    if (!(file instanceof File)) {
      return NextResponse.json(
        { error: "File is required" },
        { status: 400 }
      );
    }

    if (file.size > 10 * 1024 * 1024) {
      return NextResponse.json(
        { error: 'File is too large (limit: 10MB)'},
        { status: 413 }
      );
    }

    const pathname = await saveUpload(file, "chat-attachments");
    return NextResponse.json({ url: pathname, size: file.size });
  } catch (error) {
    console.error("Error while adding file:", error);

    return NextResponse.json(
      { error: "Failed to upload file" },
      { status: 500 }
    );
  }
}