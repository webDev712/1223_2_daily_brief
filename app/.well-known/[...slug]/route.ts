import { NextResponse } from "next/server";
import {
  OAUTH_CORS_HEADERS,
  getAuthorizationServerMetadata,
  getProtectedResourceMetadata,
} from "@/lib/mcp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: OAUTH_CORS_HEADERS });
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string[] }> }
) {
  const { slug } = await context.params;
  const path = slug.join("/");
  if (path === "oauth-protected-resource" || path === "oauth-protected-resource/mcp") {
    return NextResponse.json(getProtectedResourceMetadata(), { headers: OAUTH_CORS_HEADERS });
  }
  if (path === "oauth-authorization-server") {
    return NextResponse.json(getAuthorizationServerMetadata(), { headers: OAUTH_CORS_HEADERS });
  }
  return NextResponse.json({ error: "Not found" }, { status: 404, headers: OAUTH_CORS_HEADERS });
}
