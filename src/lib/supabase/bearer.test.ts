import { beforeEach, describe, expect, it, vi } from "vitest";

// Bearer-token support for the server Supabase client (src/lib/supabase/bearer.ts).
//
// The mobile app sends `Authorization: Bearer <access token>`. These tests pin
// the two pure pieces that decide how that header is handled:
//   - extractBearerToken: which header values mean "bearer-authenticate this
//     request" (and which fall back to cookies);
//   - createBearerClient: the client built for such a request.
//
// Nothing here talks to a real Supabase: `@supabase/supabase-js` is faked, so
// the tests prove WHAT we ask the Auth server to do, not how it answers.

/** What createBearerClient passes to supabase-js's createClient — the parts these tests read. */
type BearerClientOptions = {
  auth: { persistSession: boolean; autoRefreshToken: boolean; detectSessionInUrl: boolean };
  global: { headers: Record<string, string> };
};

const h = vi.hoisted(() => ({
  created: [] as { url: unknown; key: unknown; options: BearerClientOptions }[],
  getUserCalls: [] as (string | undefined)[],
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: (url: unknown, key: unknown, options: BearerClientOptions) => {
    h.created.push({ url, key, options });
    return {
      auth: {
        // The real auth-js getUser(jwt?) — records what it was asked to validate.
        getUser: async (jwt?: string) => {
          h.getUserCalls.push(jwt);
          return { data: { user: null }, error: null };
        },
      },
    };
  },
}));

const { createBearerClient, extractBearerToken } = await import("./bearer");

beforeEach(() => {
  h.created.length = 0;
  h.getUserCalls.length = 0;
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key-for-tests");
});

describe("extractBearerToken", () => {
  describe("header values that are NOT bearer — the cookie path (null)", () => {
    it.each([
      ["no header", null],
      ["undefined", undefined],
      ["empty string", ""],
      ["only whitespace", "   "],
      ["Basic auth", "Basic dXNlcjpwYXNz"],
      ["a bare token with no scheme", "abc.def.ghi"],
      ["an API-key style value with no scheme", "wacrm_live_abc123"],
      ["a scheme that merely starts with the letters", "Bearerish abc"],
    ])("%s", (_label, header) => {
      expect(extractBearerToken(header as string | null | undefined)).toBeNull();
    });
  });

  describe("bearer scheme with a usable token — returns the token", () => {
    it.each([
      ["Bearer abc.def.ghi", "abc.def.ghi"],
      ["bearer abc.def.ghi", "abc.def.ghi"],
      ["BEARER abc.def.ghi", "abc.def.ghi"],
      ["  Bearer   abc.def.ghi  ", "abc.def.ghi"],
      ["Bearer wacrm_live_abc123", "wacrm_live_abc123"],
    ])("%j", (header, token) => {
      expect(extractBearerToken(header)).toBe(token);
    });

    it("accepts a token right at the 4096-character cap", () => {
      const token = "a".repeat(4096);
      expect(extractBearerToken(`Bearer ${token}`)).toBe(token);
    });
  });

  describe("bearer scheme but UNUSABLE — '' means reject, never fall back to cookies", () => {
    it.each([
      ["no token at all", "Bearer"],
      ["only a trailing space", "Bearer "],
      ["only whitespace after the scheme", "Bearer    "],
      ["a second word (space inside the token)", "Bearer abc def"],
    ])("%s", (_label, header) => {
      expect(extractBearerToken(header)).toBe("");
    });

    it("rejects a token one character over the 4096-character cap", () => {
      expect(extractBearerToken(`Bearer ${"a".repeat(4097)}`)).toBe("");
    });
  });
});

describe("createBearerClient", () => {
  it("builds the client from the public URL and anon key — never a service-role key", () => {
    createBearerClient("tok");

    expect(h.created).toHaveLength(1);
    expect(h.created[0].url).toBe("https://project.test");
    expect(h.created[0].key).toBe("anon-key-for-tests");
  });

  it("sends the caller's token as the Authorization header, so PostgREST runs as that user", () => {
    createBearerClient("the.user.jwt");

    expect(h.created[0].options.global.headers).toEqual({ Authorization: "Bearer the.user.jwt" });
  });

  it("keeps no session of its own: nothing persisted, refreshed or read from the URL", () => {
    createBearerClient("tok");

    expect(h.created[0].options.auth).toEqual({
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    });
  });

  it("sends NO Authorization header for an unusable (empty) token", () => {
    createBearerClient("");

    expect(h.created[0].options.global.headers).toEqual({});
  });

  describe("auth.getUser — the server-side validation of the token", () => {
    it("with no argument, validates THIS request's token against the Auth server", async () => {
      const client = createBearerClient("request.token.jwt");

      await client.auth.getUser();

      expect(h.getUserCalls).toEqual(["request.token.jwt"]);
    });

    it("an explicitly passed JWT still wins", async () => {
      const client = createBearerClient("request.token.jwt");

      await client.auth.getUser("explicit.jwt");

      expect(h.getUserCalls).toEqual(["explicit.jwt"]);
    });

    it("an empty token is passed through as-is, so the Auth server rejects it", async () => {
      const client = createBearerClient("");

      await client.auth.getUser();

      expect(h.getUserCalls).toEqual([""]);
    });

    it("never decodes the token itself: a JWT-shaped value is sent to the Auth server untouched", async () => {
      // header.payload.signature, payload = {"sub":"someone-else","role":"service_role"}
      const forged = `e30.${Buffer.from('{"sub":"someone-else","role":"service_role"}').toString("base64url")}.sig`;
      const client = createBearerClient(forged);

      await client.auth.getUser();

      expect(h.getUserCalls).toEqual([forged]);
    });
  });
});
