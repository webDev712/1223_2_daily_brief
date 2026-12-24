import { NextRequest, NextResponse } from "next/server";

export function proxy(request: NextRequest) {
    const { pathname } = request.nextUrl;

    // API не блокируем — Stripe и остальные API работают
    if (
        pathname.startsWith("/api/") ||
        pathname === "/mcp" ||
        pathname.startsWith("/mcp/") ||
        pathname.startsWith("/.well-known/") ||
        pathname.startsWith("/oauth/")
    ) {
        return NextResponse.next();
    }

    // Статические/internal файлы
    if (
        pathname.startsWith("/_next/") ||
        pathname === "/favicon.ico"
    ) {
        return NextResponse.next();
    }

    const host = (request.headers.get("x-forwarded-host") || request.headers.get("host") || "").toLowerCase().split(":")[0];
    if (host.startsWith("demo.")
        && (process.env.NODE_ENV === "development" || process.env.ALLOW_DEV_LOGIN === "true")
        && (pathname === "/landing" || pathname === "/login")) {
        return NextResponse.redirect(new URL("/demo", request.url));
    }

    // Страна пользователя
    const country = request.headers.get("x-vercel-ip-country");

    return NextResponse.next();
    // Польша — обычный сайт
    if (country === "PL") {
    }

    // Остальные страны
    return NextResponse.rewrite(
        new URL("/under-development", request.url)
    );
}

export const config = {
    matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};