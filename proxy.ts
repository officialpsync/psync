import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

const PUBLIC_PAGE_PREFIXES = ["/login", "/accept-invite", "/auth", "/portal"];

const PUBLIC_API_PREFIXES = [
  "/api/portal",
  "/api/staff/accept-invite",
  "/api/gateway",
];

// Staff-only endpoint nested under /api/portal
const PROTECTED_API_EXACT = new Set(["/api/portal/onboarding/sync"]);

function isPrefixMatch(pathname: string, prefixes: string[]): boolean {
  return prefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

function isSafeRedirectPath(target: string | null): target is string {
  if (!target) return false;
  if (!target.startsWith("/") || target.startsWith("//")) return false;
  if (target === "/login" || target.startsWith("/login?") || target.startsWith("/login/")) {
    return false;
  }
  return true;
}

function redirectWithCookies(url: URL, baseResponse: NextResponse): NextResponse {
  const redirectRes = NextResponse.redirect(url);
  for (const cookie of baseResponse.cookies.getAll()) {
    redirectRes.cookies.set(cookie);
  }
  return redirectRes;
}

export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseAnonKey) {
    return response;
  }

  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) {
          request.cookies.set(name, value);
        }
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, options);
        }
      },
    },
  });

  // Always validate the session against Supabase Auth server-side (also refreshes cookies).
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { pathname, search } = request.nextUrl;
  const isApiRoute = pathname.startsWith("/api/");

  if (isApiRoute) {
    const isPublicApi =
      !PROTECTED_API_EXACT.has(pathname) && isPrefixMatch(pathname, PUBLIC_API_PREFIXES);

    if (isPublicApi) {
      return response;
    }

    const hasBearerToken = (request.headers.get("authorization") ?? "")
      .toLowerCase()
      .startsWith("bearer ");

    if (!user && !hasBearerToken) {
      return NextResponse.json({ error: "Not signed in." }, { status: 401 });
    }

    return response;
  }

  const isLoginRoute = pathname === "/login" || pathname.startsWith("/login/");

  if (isLoginRoute) {
    if (user) {
      const nextParam = request.nextUrl.searchParams.get("next");
      const target = isSafeRedirectPath(nextParam) ? nextParam : "/dashboard";
      return redirectWithCookies(new URL(target, request.url), response);
    }
    return response;
  }

  if (isPrefixMatch(pathname, PUBLIC_PAGE_PREFIXES)) {
    return response;
  }

  if (!user) {
    const loginUrl = new URL("/login", request.url);
    if (pathname !== "/" && pathname !== "/dashboard") {
      loginUrl.searchParams.set("next", `${pathname}${search}`);
    }
    return redirectWithCookies(loginUrl, response);
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js|woff|woff2|ttf|map)$).*)",
  ],
};
