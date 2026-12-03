import { beforeEach, describe, expect, it, vi } from "vitest";

// createClient() in src/lib/supabase/server.ts picks how a request is
// authenticated: cookies (the website, unchanged) or an
// `Authorization: Bearer` token (the mobile app).
//
// The two clients it can build are faked here so the tests assert only the
// DECISION: which one is built, and that a bearer request never touches cookies.

/** What createClient() passes to @supabase/ssr's createServerClient — the cookie adapter. */
type CookieClientOptions = {
  cookies: {
    getAll: () => { name: string; value: string }[];
    setAll: (
      cookies: { name: string; value: string; options?: Record<string, unknown> }[],
    ) => void;
  };
};

const h = vi.hoisted(() => ({
  headers: {} as Record<string, string>,
  cookiesRead: 0,
  cookieList: [{ name: "sb-token", value: "cookie-value" }] as { name: string; value: string }[],
  cookieSets: [] as unknown[],
  serverClientCalls: [] as { url: unknown; key: unknown; options: CookieClientOptions }[],
  bearerTokens: [] as string[],
}));

vi.mock("next/headers", () => ({
  headers: async () => new Headers(h.headers),
  cookies: async () => {
    h.cookiesRead += 1;
    return {
      getAll: () => h.cookieList,
      set: (...args: unknown[]) => {
        h.cookieSets.push(args);
      },
    };
  },
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: (url: unknown, key: unknown, options: CookieClientOptions) => {
    h.serverClientCalls.push({ url, key, options });
    return "COOKIE_CLIENT";
  },
}));

// Keep the real token parser; only replace the client factory so we can see
// which token (if any) a bearer request was built with.
vi.mock("./bearer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./bearer")>();
  return {
    ...actual,
    createBearerClient: (token: string) => {
      h.bearerTokens.push(token);
      return "BEARER_CLIENT";
    },
  };
});

const { createClient } = await import("./server");

beforeEach(() => {
  h.headers = {};
  h.cookiesRead = 0;
  h.cookieSets.length = 0;
  h.serverClientCalls.length = 0;
  h.bearerTokens.length = 0;
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key-for-tests");
});

describe("createClient — website requests (cookies), unchanged", () => {
  it("builds the cookie client when there is no Authorization header", async () => {
    const client = await createClient();

    expect(client).toBe("COOKIE_CLIENT");
    expect(h.bearerTokens).toEqual([]);
    expect(h.serverClientCalls).toHaveLength(1);
    expect(h.serverClientCalls[0].url).toBe("https://project.test");
    expect(h.serverClientCalls[0].key).toBe("anon-key-for-tests");
  });

  it("reads the session from the request's cookies", async () => {
    await createClient();

    expect(h.cookiesRead).toBe(1);
    expect(h.serverClientCalls[0].options.cookies.getAll()).toEqual(h.cookieList);
  });

  it("still writes refreshed session cookies back through the cookie store", async () => {
    await createClient();

    h.serverClientCalls[0].options.cookies.setAll([{ name: "sb-token", value: "rotated", options: { path: "/" } }]);

    expect(h.cookieSets).toEqual([["sb-token", "rotated", { path: "/" }]]);
  });

  it.each([
    ["Basic auth", "Basic dXNlcjpwYXNz"],
    ["a bare value with no scheme", "abc.def.ghi"],
    ["an API-key value with no scheme", "wacrm_live_abc123"],
  ])("a non-Bearer Authorization header (%s) does not switch to the bearer path", async (_label, value) => {
    h.headers = { authorization: value };

    const client = await createClient();

    expect(client).toBe("COOKIE_CLIENT");
    expect(h.bearerTokens).toEqual([]);
  });
});

describe("createClient — mobile requests (Authorization: Bearer)", () => {
  it("builds the bearer client with the presented token", async () => {
    h.headers = { authorization: "Bearer the.user.jwt" };

    const client = await createClient();

    expect(client).toBe("BEARER_CLIENT");
    expect(h.bearerTokens).toEqual(["the.user.jwt"]);
  });

  it("never reads or builds anything from cookies", async () => {
    h.headers = { authorization: "Bearer the.user.jwt" };

    await createClient();

    expect(h.cookiesRead).toBe(0);
    expect(h.serverClientCalls).toEqual([]);
  });

  it("matches the scheme case-insensitively", async () => {
    h.headers = { authorization: "bEaReR the.user.jwt" };

    expect(await createClient()).toBe("BEARER_CLIENT");
    expect(h.bearerTokens).toEqual(["the.user.jwt"]);
  });

  it("a request with BOTH a valid-looking cookie and a bearer token is bearer-only", async () => {
    h.headers = { authorization: "Bearer the.user.jwt", cookie: "sb-token=cookie-value" };

    await createClient();

    expect(h.bearerTokens).toEqual(["the.user.jwt"]);
    expect(h.cookiesRead).toBe(0);
  });

  describe("an unusable bearer is still the bearer path — it never falls back to cookies", () => {
    it.each([
      ["no token", "Bearer"],
      ["a trailing space only", "Bearer "],
      ["a second word", "Bearer abc def"],
      ["an oversized token", `Bearer ${"a".repeat(4097)}`],
    ])("%s", async (_label, value) => {
      h.headers = { authorization: value, cookie: "sb-token=cookie-value" };

      const client = await createClient();

      // The empty token makes auth.getUser() fail upstream → 401. Crucially the
      // request is NOT quietly authenticated by the cookie sitting next to it.
      expect(client).toBe("BEARER_CLIENT");
      expect(h.bearerTokens).toEqual([""]);
      expect(h.cookiesRead).toBe(0);
      expect(h.serverClientCalls).toEqual([]);
    });
  });
});
