import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
const createUser = vi.fn();
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc }) }));
vi.mock("@/lib/automations/admin-client", () => ({
  supabaseAdmin: () => ({ auth: { admin: { createUser } } }),
}));

import { __resetRateLimitForTests } from "@/lib/rate-limit";
import { POST } from "./route";

const call = (body: unknown) =>
  POST(
    new Request("https://app.test/api/invitations/tok/signup", {
      method: "POST",
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ token: "tok" }) },
  );
const good = { email: "a@b.co", password: "long-enough", fullName: "A" };

describe("POST /api/invitations/[token]/signup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __resetRateLimitForTests();
    rpc.mockResolvedValue({ data: { ok: true }, error: null });
    createUser.mockResolvedValue({ error: null });
  });

  it("creates a confirmed user for a live invite", async () => {
    expect((await call(good)).status).toBe(200);
    expect(createUser).toHaveBeenCalledWith(
      expect.objectContaining({ email: "a@b.co", email_confirm: true }),
    );
  });

  it.each(["not_found", "used", "expired"])("refuses a %s invite", async (reason) => {
    rpc.mockResolvedValue({ data: { ok: false, reason }, error: null });
    expect((await call(good)).status).toBe(403);
    expect(createUser).not.toHaveBeenCalled();
  });

  it("refuses a short password before touching the invite", async () => {
    expect((await call({ ...good, password: "short" })).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("does not create a user when the invite check errors", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "boom" } });
    expect((await call(good)).status).toBe(500);
    expect(createUser).not.toHaveBeenCalled();
  });

  it("reports an email already in use", async () => {
    createUser.mockResolvedValue({ error: { code: "email_exists" } });
    expect((await call(good)).status).toBe(409);
  });
});
