import type { NextRequest } from "next/server";
import { handlers } from "@/auth";

export function GET(request: NextRequest) {
    const { pathname, searchParams } = request.nextUrl;
    const error = searchParams.get("error");
    if (pathname === "/api/auth/error" && (error === "AccessDenied" || error === "AccessDenied/signin")) {
        return new Response(null, {
            status: 303,
            headers: { Location: "/landing?view=home", "Cache-Control": "no-store" },
        });
    }
    return handlers.GET(request);
}

export const { POST } = handlers;
