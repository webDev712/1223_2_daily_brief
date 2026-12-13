import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";

export function getUploadPath(pathname: string): string | null {
  if (!/^(photos|chat-attachments)\/[A-Za-z0-9_-]+(?:\.(?:png|jpe?g|webp|bin))?$/.test(pathname)) {
    return null;
  }
  const directory = process.env.UPLOAD_DIR;
  if (!directory || !isAbsolute(directory)) {
    throw new Error("UPLOAD_DIR must be an absolute persistent directory");
  }
  return join(directory, pathname);
}

export async function saveUpload(file: File, kind: "photos" | "chat-attachments"): Promise<string> {
  const extension = kind === "photos" ? file.type.slice(6) : "bin";
  const pathname = `${kind}/${randomUUID()}.${extension}`;
  const filename = getUploadPath(pathname);
  if (!filename) throw new Error("Invalid upload pathname");
  await mkdir(dirname(filename), { recursive: true, mode: 0o700 });
  await writeFile(filename, Buffer.from(await file.arrayBuffer()), { flag: "wx", mode: 0o600 });
  if (kind === "photos") {
    await writeFile(`${filename}.mime`, file.type, { flag: "wx", mode: 0o600 });
  }
  return pathname;
}
