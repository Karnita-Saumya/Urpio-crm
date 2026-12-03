import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";

// --- Scenario knobs the mock reads -----------------------------------------
// `mockUser`         — what getUser() resolves to (a refreshed session ⇒ user,
//                      or null for the logged-out path).
// `refreshedCookies` — cookies Supabase writes via setAll() during getUser(),
//                      i.e. the freshly *rotated* auth token. The whole point
//                      of the test is that these must survive onto whatever
//                      response the middleware returns — including redirects.
let mockUser: { id: string } | null = null;
let refreshedCookies: Array<{
  name: string;
  value: string;
  options: Record<string, unknown>;
}> = [];

vi.mock("@supabase/ssr", () => ({
  createServerClient: (
    _url: string,
    _key: string,
    opts: {
      cookies: { setAll: (c: typeof refreshedCookies) => void };
    },
  ) => ({
    auth: {
      // Mirrors real auth-js: an expired access token is transparently
      // refreshed inside getUser(), which rotates the refresh token and
      // pushes the new cookies through setAll() before resolving.
      getUser: async () => {
        if (refreshedCookies.length) opts.cookies.setAll(refreshedCookies);
        return { data: { user: mockUser } };
      },
    },
  }),
}));

// Imported after the mock is registered.
const { middleware } = await import("./middleware");

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://test.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
  mockUser = null;
  refreshedCookies = [];
});

afterEach(() => vi.clearAllMocks());

const ROTATED = {
  name: "sb-test-auth-token",
  value: "rotated-refresh-token",
  options: { path: "/", httpOnly: true },
};

describe("middleware — refreshed auth cookies survive redirects", () => {
  it("carries the rotated token when redirecting a signed-in user off /login", async () => {
    mockUser = { id: "user-1" };
    refreshedCookies = [ROTATED];

    const res = await middleware(
      new NextRequest("https://app.test/login"),
    );

    // Redirect to /dashboard…
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/dashboard");
    // …and the rotated cookie MUST ride along, otherwise the browser keeps
    // replaying the now-consumed refresh token and the session wedges until
    // the user manually clears cookies.
    expect(res.cookies.get(ROTATED.name)?.value).toBe(ROTATED.value);
  });

  it("sends /signup without an invite to /login", async () => {
    mockUser = null;
    const res = await middleware(new NextRequest("https://app.test/signup"));
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/login");
  });

  it("lets /signup through with an invite", async () => {
    mockUser = null;
    const res = await middleware(new NextRequest("https://app.test/signup?invite=abc123"));
    expect(res.headers.get("location")).toBeNull();
  });

  it("carries the rotated token when redirecting an unauth user to /login", async () => {
    mockUser = null;
    // Even on the logged-out path getUser() may emit cookie writes (e.g.
    // clearing a dead session); those must not be dropped on the redirect.
    refreshedCookies = [{ ...ROTATED, value: "cleared" }];

    const res = await middleware(
      new NextRequest("https://app.test/dashboard"),
    );

    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/login");
    expect(res.cookies.get(ROTATED.name)?.value).toBe("cleared");
  });

  it("redirects a signed-in user with an invite token to /join/<token>", async () => {
    mockUser = { id: "user-1" };
    refreshedCookies = [ROTATED];

    const res = await middleware(
      new NextRequest("https://app.test/login?invite=abc123"),
    );

    expect(res.headers.get("location")).toContain("/join/abc123");
    expect(res.cookies.get(ROTATED.name)?.value).toBe(ROTATED.value);
  });

  it("passes through (no redirect) for a signed-in user on a protected page", async () => {
    mockUser = { id: "user-1" };
    refreshedCookies = [ROTATED];

    const res = await middleware(
      new NextRequest("https://app.test/dashboard"),
    );

    // No redirect — the normal NextResponse.next() already carries cookies.
    expect(res.headers.get("location")).toBeNull();
    expect(res.cookies.get(ROTATED.name)?.value).toBe(ROTATED.value);
  });
});

describe("middleware — every dashboard route requires a session", () => {
  // Read the route group rather than hard-coding a list, so a new page added
  // under src/app/(dashboard)/ fails here until it is added to
  // protectedPaths. /flows, /agents and /notifications were missed that way
  // and rendered a broken page to signed-out visitors instead of redirecting.
  const dashboardRoutes = readdirSync(join(__dirname, "app", "(dashboard)"), {
    withFileTypes: true,
  })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `/${entry.name}`);

  it("finds the dashboard route group", () => {
    expect(dashboardRoutes).toContain("/dashboard");
  });

  it.each(dashboardRoutes)("redirects a signed-out visitor from %s to /login", async (route) => {
    mockUser = null;

    const res = await middleware(new NextRequest(`https://app.test${route}`));

    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/login");
  });
});

describe("middleware — /api/whatsapp/* auth gate and Bearer requests", () => {
  // The mobile app has no cookie session: it sends `Authorization: Bearer <jwt>`.
  // The middleware must not bounce those, but it must NOT trust them either —
  // every route validates the token itself (createClient() → auth.getUser(token)).
  // So "passes through" below means "reaches the route", never "is authenticated".
  const WHATSAPP_ROUTES = [
    "/api/whatsapp/send",
    "/api/whatsapp/react",
    "/api/whatsapp/media/1234567890",
    "/api/whatsapp/config",
    "/api/whatsapp/health",
    "/api/whatsapp/templates/sync",
    "/api/whatsapp/broadcast",
  ];

  const call = (path: string, authorization?: string) =>
    middleware(
      new NextRequest(`https://app.test${path}`, {
        headers: authorization === undefined ? {} : { authorization },
      }),
    );

  /** NextResponse.next(): no redirect, no short-circuit, carries the pass-through marker. */
  function expectPassedThrough(res: Response) {
    expect(res.status).toBe(200);
    expect(res.headers.get("x-middleware-next")).toBe("1");
    expect(res.headers.get("location")).toBeNull();
  }

  it.each(WHATSAPP_ROUTES)("answers 401 to an anonymous request to %s", async (route) => {
    mockUser = null;

    const res = await call(route);

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Unauthorized" });
  });

  it("lets a signed-in cookie user through, as before", async () => {
    mockUser = { id: "user-1" };

    expectPassedThrough(await call("/api/whatsapp/send"));
  });

  it.each(WHATSAPP_ROUTES)("lets a Bearer request through to %s so the route can validate it", async (route) => {
    mockUser = null;

    expectPassedThrough(await call(route, "Bearer header.payload.signature"));
  });

  it.each([
    ["no token", "Bearer"],
    ["a trailing space only", "Bearer "],
    ["a token with a space inside", "Bearer abc def"],
    ["an oversized token", `Bearer ${"a".repeat(5000)}`],
  ])("passes an unusable Bearer (%s) through too — the route, not the middleware, rejects it", async (_label, value) => {
    mockUser = null;

    expectPassedThrough(await call("/api/whatsapp/send", value));
  });

  it("treats every Bearer value alike: it makes no decision from the token's contents", async () => {
    mockUser = null;
    const forgedPayload = Buffer.from('{"sub":"someone","role":"service_role"}').toString("base64url");

    const forged = await call("/api/whatsapp/send", `Bearer e30.${forgedPayload}.sig`);
    const plain = await call("/api/whatsapp/send", "Bearer abc.def.ghi");

    expectPassedThrough(forged);
    expectPassedThrough(plain);
  });

  it.each([
    ["Basic auth", "Basic dXNlcjpwYXNz"],
    ["a bare token with no scheme", "header.payload.signature"],
    ["an API key with no scheme", "wacrm_live_abc123"],
  ])("does NOT count %s as authentication", async (_label, value) => {
    mockUser = null;

    const res = await call("/api/whatsapp/send", value);

    expect(res.status).toBe(401);
  });

  it("keeps the Meta webhook reachable with no session and no token", async () => {
    mockUser = null;

    expectPassedThrough(await call("/api/whatsapp/webhook"));
  });

  it("a Bearer header does not unlock the dashboard pages", async () => {
    mockUser = null;

    const res = await call("/dashboard", "Bearer header.payload.signature");

    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/login");
  });

  it("a Bearer header does not skip the invite-only signup redirect", async () => {
    mockUser = null;

    const res = await call("/signup", "Bearer header.payload.signature");

    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/login");
  });
});
