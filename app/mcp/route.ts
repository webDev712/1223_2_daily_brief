import { NextResponse } from "next/server";
import {
  MAX_MCP_BODY_BYTES,
  MCP_CORS_HEADERS,
  authenticateBotToken,
  checkBotRequestRateLimit,
  createMcpSessionId,
  getClientIp,
  getOAuthIssuer,
  handleMcpRequest,
  isAuthFailureRateLimited,
  isStaleMcpSessionId,
  readLimitedText,
  recordAuthFailure,
} from "@/lib/mcp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: MCP_CORS_HEADERS });
}

export async function GET() {
  return NextResponse.json(
    { jsonrpc: "2.0", error: { code: -32000, message: "Use POST for MCP requests" }, id: null },
    { status: 405, headers: { ...MCP_CORS_HEADERS, Allow: "POST, OPTIONS, DELETE" } }
  );
}

export async function DELETE() {
  return new NextResponse(null, { status: 204, headers: MCP_CORS_HEADERS });
}

export async function POST(request: Request) {
  try {
    const clientIp = getClientIp(request);
    if (isAuthFailureRateLimited(clientIp)) {
      return NextResponse.json(
        { jsonrpc: "2.0", error: { code: -32002, message: "Too many authentication attempts" }, id: null },
        { status: 429, headers: { ...MCP_CORS_HEADERS, "Retry-After": "60" } }
      );
    }
    const authCtx = await authenticateBotToken(request.headers.get("authorization"));
    if (!authCtx) {
      recordAuthFailure(clientIp);
      return NextResponse.json(
        { jsonrpc: "2.0", error: { code: -32001, message: "Unauthorized" }, id: null },
        {
          status: 401,
          headers: {
            ...MCP_CORS_HEADERS,
            "WWW-Authenticate": `Bearer realm="DailyBrief MCP", resource_metadata="${getOAuthIssuer()}/.well-known/oauth-protected-resource"`,
          },
        }
      );
    }
    if (!checkBotRequestRateLimit(authCtx.tokenId)) {
      return NextResponse.json(
        { jsonrpc: "2.0", error: { code: -32002, message: "Too many requests" }, id: null },
        { status: 429, headers: { ...MCP_CORS_HEADERS, "Retry-After": "60" } }
      );
    }
    const rawBody = await readLimitedText(request, MAX_MCP_BODY_BYTES);
    if (rawBody === null) {
      return NextResponse.json(
        { jsonrpc: "2.0", error: { code: -32003, message: "Payload too large" }, id: null },
        { status: 413, headers: MCP_CORS_HEADERS }
      );
    }
    let body: unknown;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return NextResponse.json(
        { jsonrpc: "2.0", error: { code: -32700, message: "Invalid JSON" }, id: null },
        { status: 400, headers: MCP_CORS_HEADERS }
      );
    }
    const isInit =
      Boolean(body && typeof body === "object" && !Array.isArray(body) && (body as Record<string, unknown>).method === "initialize") ||
      (Array.isArray(body) && body.some((item) => item && typeof item === "object" && (item as Record<string, unknown>).method === "initialize"));
    const incomingSessionId = request.headers.get("mcp-session-id");
    if (!isInit && isStaleMcpSessionId(incomingSessionId)) {
      return NextResponse.json(
        { jsonrpc: "2.0", error: { code: -32000, message: "Session expired" }, id: null },
        { status: 404, headers: MCP_CORS_HEADERS }
      );
    }
    const result = await handleMcpRequest(authCtx, body);
    const responseHeaders: Record<string, string> = isInit
      ? { ...MCP_CORS_HEADERS, "Mcp-Session-Id": createMcpSessionId() }
      : MCP_CORS_HEADERS;
    if (result.status === 202 || result.payload === null) {
      return new NextResponse(null, { status: 202, headers: responseHeaders });
    }
    return NextResponse.json(result.payload, { status: result.status, headers: responseHeaders });
  } catch (err) {
    console.error("MCP endpoint error", err);
    return NextResponse.json(
      { jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null },
      { status: 500, headers: MCP_CORS_HEADERS }
    );
  }
}
