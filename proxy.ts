import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE_NAME } from "@/lib/auth-constants";

/**
 * Fast cookie-presence gate for page routes. Real session validation still
 * happens in the data access layer (requireUser / getUserFromRequest).
 */
export function proxy(request: NextRequest): NextResponse {
  const hasSessionCookie = Boolean(request.cookies.get(SESSION_COOKIE_NAME)?.value);
  if (!hasSessionCookie) {
    return NextResponse.redirect(new URL("/login", request.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: [
    "/",
    "/admin",
    "/admin/:path*",
    "/clients",
    "/clients/:path*",
    "/clients-service",
    "/clients-service/:path*",
    "/lists",
    "/lists/:path*",
  ],
};
