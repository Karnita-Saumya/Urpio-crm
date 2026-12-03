import { beforeEach, describe, expect, it, vi } from "vitest";

// End to end through the REAL auth layer, with only the outside world faked:
//   next/headers (the request's headers + cookies),
//   @supabase/ssr (the cookie client)       — the website,
//   @supabase/supabase-js (the bearer client) — the mobile app.
//
// Real code under test: src/lib/supabase/server.ts, src/lib/supabase/bearer.ts and
// src/lib/auth/account.ts (getCurrentAccount / requireRole).
//
// What this proves: the mobile app and the website resolve to the SAME identity,
// account and role; a token is only ever trusted after the Auth server validates
// it; and an invalid/expired/forged/empty token is a 401 that cookies cannot rescue.

/** What createBearerClient passes to supabase-js's createClient — the part this test reads. */
type BearerClientOptions = {
  global?: { headers?: Record<string, string> };
};

const h = vi.hoisted(() => ({
  headers: {} as Record<string, string>,
  /** The user the cookie session resolves to (null = no session). */
  cookieUserId: null as string | null,
  /** What the fake Auth server accepts: token → user id. Everything else is rejected. */
  validTokens: {} as Record<string, string>,
  profiles: {} as Record<string, { account_id: string | null; account_role: string }>,
  accounts: {} as Record<string, { id: string; name: string }>,
  cookieClientsBuilt: 0,
  bearerAuthHeaders: [] as (string | undefined)[],
  /** Every auth.getUser call, and which client made it. */
  getUserCalls: [] as { via: "cookie" | "bearer"; jwt?: string }[],
  /** Every user id the profiles table was asked about. */
  profileLookups: [] as string[],
}));

/** Query surface shared by both fake clients: profiles by user_id, accounts by id. */
function dataApi() {
  return {
    from(table: string) {
      const filters: Record<string, unknown> = {};
      const b: Record<string, unknown> = {};
      b.select = () => b;
      b.eq = (column: string, value: unknown) => {
        filters[column] = value;
        if (table === "profiles" && column === "user_id") h.profileLookups.push(String(value));
        return b;
      };
      b.maybeSingle = async () => {
        if (table === "profiles") return { data: h.profiles[String(filters.user_id)] ?? null, error: null };
        if (table === "accounts") return { data: h.accounts[String(filters.id)] ?? null, error: null };
        return { data: null, error: null };
      };
      return b;
    },
  };
}

vi.mock("next/headers", () => ({
  headers: async () => new Headers(h.headers),
  cookies: async () => ({ getAll: () => [], set: () => {} }),
}));

// The website's client: a user exists only if the cookie session says so.
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => {
    h.cookieClientsBuilt += 1;
    return {
      auth: {
        getUser: async () => {
          h.getUserCalls.push({ via: "cookie" });
          return h.cookieUserId
            ? { data: { user: { id: h.cookieUserId } }, error: null }
            : { data: { user: null }, error: { message: "Auth session missing" } };
        },
      },
      ...dataApi(),
    };
  },
}));

// The mobile app's client: getUser(jwt) behaves like the real Auth server — it
// accepts only tokens it issued, and with no token there is no session.
vi.mock("@supabase/supabase-js", () => ({
  createClient: (_url: unknown, _key: unknown, options: BearerClientOptions) => {
    h.bearerAuthHeaders.push(options?.global?.headers?.Authorization);
    return {
      auth: {
        getUser: async (jwt?: string) => {
          h.getUserCalls.push({ via: "bearer", jwt });
          const userId = jwt ? h.validTokens[jwt] : undefined;
          if (userId) return { data: { user: { id: userId } }, error: null };
          return { data: { user: null }, error: { message: jwt ? "invalid JWT" : "Auth session missing" } };
        },
      },
      ...dataApi(),
    };
  },
}));

const { getCurrentAccount, requireRole, UnauthorizedError, ForbiddenError } = await import("./account");

beforeEach(() => {
  h.headers = {};
  h.cookieUserId = null;
  h.cookieClientsBuilt = 0;
  h.bearerAuthHeaders = [];
  h.getUserCalls = [];
  h.profileLookups = [];
  h.validTokens = {};
  h.accounts = {
    "acct-1": { id: "acct-1", name: "Acme" },
    "acct-2": { id: "acct-2", name: "Globex" },
  };
  h.profiles = {
    "agent-1": { account_id: "acct-1", account_role: "agent" },
    "viewer-1": { account_id: "acct-1", account_role: "viewer" },
    "admin-2": { account_id: "acct-2", account_role: "admin" },
    "no-account": { account_id: null, account_role: "agent" },
    // "ghost" has no profile row at all.
  };
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key-for-tests");
});

type Via = "cookie" | "bearer";

/** Make the next request authenticate as `userId` over the given transport. */
function asUser(via: Via, userId: string) {
  if (via === "cookie") {
    h.cookieUserId = userId;
    h.headers = {};
  } else {
    const token = `token-for-${userId}`;
    h.validTokens[token] = userId;
    h.headers = { authorization: `Bearer ${token}` };
  }
}

describe("website requests (cookies) — unchanged", () => {
  it("resolves the cookie user to their own account and role", async () => {
    asUser("cookie", "agent-1");

    const ctx = await getCurrentAccount();

    expect(ctx).toMatchObject({ userId: "agent-1", accountId: "acct-1", role: "agent" });
    expect(ctx.account).toEqual({ id: "acct-1", name: "Acme" });
    expect(h.cookieClientsBuilt).toBe(1);
    expect(h.bearerAuthHeaders).toEqual([]);
  });

  it("answers 401 with no session", async () => {
    const error = await getCurrentAccount().catch((e) => e);

    expect(error).toBeInstanceOf(UnauthorizedError);
    expect(error.status).toBe(401);
  });
});

describe("mobile requests (Bearer) — the same identity and account as the website", () => {
  it("resolves to exactly the context the cookie path produces for the same user", async () => {
    asUser("cookie", "agent-1");
    const viaCookie = await getCurrentAccount();

    asUser("bearer", "agent-1");
    const viaBearer = await getCurrentAccount();

    expect({
      userId: viaBearer.userId,
      accountId: viaBearer.accountId,
      role: viaBearer.role,
      account: viaBearer.account,
    }).toEqual({
      userId: viaCookie.userId,
      accountId: viaCookie.accountId,
      role: viaCookie.role,
      account: viaCookie.account,
    });
  });

  it("validates the token with the Auth server and uses no cookies at all", async () => {
    asUser("bearer", "agent-1");

    await getCurrentAccount();

    expect(h.getUserCalls).toEqual([{ via: "bearer", jwt: "token-for-agent-1" }]);
    expect(h.bearerAuthHeaders).toEqual(["Bearer token-for-agent-1"]);
    expect(h.cookieClientsBuilt).toBe(0);
  });

  it("takes the account from the VALIDATED user, not from anything in the request", async () => {
    asUser("bearer", "admin-2");

    const ctx = await getCurrentAccount();

    expect(ctx).toMatchObject({ userId: "admin-2", accountId: "acct-2", role: "admin" });
    expect(h.profileLookups).toEqual(["admin-2"]);
  });

  it("two different mobile users land in their own accounts", async () => {
    asUser("bearer", "agent-1");
    const first = await getCurrentAccount();
    asUser("bearer", "admin-2");
    const second = await getCurrentAccount();

    expect([first.accountId, second.accountId]).toEqual(["acct-1", "acct-2"]);
  });
});

describe("invalid tokens are 401 — nothing is trusted before the Auth server validates it", () => {
  it("rejects a token the Auth server does not recognise", async () => {
    h.headers = { authorization: "Bearer not.a.real.token" };

    const error = await getCurrentAccount().catch((e) => e);

    expect(error).toBeInstanceOf(UnauthorizedError);
    expect(error.status).toBe(401);
    expect(h.profileLookups).toEqual([]);
  });

  it("rejects an expired token (the Auth server no longer accepts it)", async () => {
    // It WAS valid; the server has since dropped it, as it does at expiry.
    h.validTokens = {};
    h.headers = { authorization: "Bearer was.valid.an.hour.ago" };

    await expect(getCurrentAccount()).rejects.toBeInstanceOf(UnauthorizedError);
    expect(h.profileLookups).toEqual([]);
  });

  it("never decodes the token: a JWT that CLAIMS a real user is still rejected", async () => {
    const claims = Buffer.from(JSON.stringify({ sub: "agent-1", role: "authenticated" })).toString("base64url");
    h.headers = { authorization: `Bearer e30.${claims}.forged-signature` };

    await expect(getCurrentAccount()).rejects.toBeInstanceOf(UnauthorizedError);
    expect(h.profileLookups).toEqual([]);
  });

  it.each([
    ["no token", "Bearer"],
    ["a trailing space only", "Bearer "],
    ["a token with a space inside", "Bearer abc def"],
  ])("rejects an unusable bearer (%s) as 401", async (_label, value) => {
    h.headers = { authorization: value };

    await expect(getCurrentAccount()).rejects.toBeInstanceOf(UnauthorizedError);
    expect(h.profileLookups).toEqual([]);
  });

  it("a bad bearer is NOT rescued by a valid cookie session sent alongside it", async () => {
    h.cookieUserId = "agent-1"; // a perfectly good cookie session exists…
    h.headers = { authorization: "Bearer not.a.real.token", cookie: "sb-token=whatever" };

    await expect(getCurrentAccount()).rejects.toBeInstanceOf(UnauthorizedError);
    expect(h.cookieClientsBuilt).toBe(0); // …and was never even consulted.
  });
});

describe("a valid token for a user with no usable account is 403", () => {
  it.each([
    ["has no profile row", "ghost"],
    ["has a profile with no account", "no-account"],
  ])("the user %s", async (_label, userId) => {
    asUser("bearer", userId);

    const error = await getCurrentAccount().catch((e) => e);

    expect(error).toBeInstanceOf(ForbiddenError);
    expect(error.status).toBe(403);
  });
});

describe.each<Via>(["cookie", "bearer"])("role restrictions are the same over %s", (via) => {
  it("lets an agent through requireRole('agent')", async () => {
    asUser(via, "agent-1");

    await expect(requireRole("agent")).resolves.toMatchObject({ role: "agent", accountId: "acct-1" });
  });

  it("refuses a viewer at requireRole('agent') with 403", async () => {
    asUser(via, "viewer-1");

    const error = await requireRole("agent").catch((e) => e);

    expect(error).toBeInstanceOf(ForbiddenError);
    expect(error.status).toBe(403);
  });

  it("refuses an agent at requireRole('admin') with 403", async () => {
    asUser(via, "agent-1");

    await expect(requireRole("admin")).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("lets an admin through requireRole('admin')", async () => {
    asUser(via, "admin-2");

    await expect(requireRole("admin")).resolves.toMatchObject({ role: "admin", accountId: "acct-2" });
  });

  it("answers 401, not 403, when nobody is signed in", async () => {
    // cookie: no session; bearer: a token the Auth server has never issued.
    if (via === "bearer") h.headers = { authorization: "Bearer never.issued.token" };

    await expect(requireRole("viewer")).rejects.toBeInstanceOf(UnauthorizedError);
  });
});
