import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Security properties of the push_devices ownership migration (066).
//
// These read the migration SQL as text — they execute nothing. They exist so that
// the guarantees stay true if someone edits the migrations later:
//   - a user's device registrations are dropped when their account changes;
//   - a device row can only be written for the owner's CURRENT account;
//   - tokens are never moved between users or accounts by SQL;
//   - clients cannot write the table at all.

const migrationsDir = join(process.cwd(), "supabase", "migrations");

const files = readdirSync(migrationsDir)
  .filter((name) => name.endsWith(".sql"))
  .sort()
  .map((name) => ({ name, sql: readFileSync(join(migrationsDir, name), "utf8") }));

/** Drop `--` and block comments so prose can neither satisfy nor trip an assertion. */
function code(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\n]*/g, " ");
}

/** Comments stripped, whitespace collapsed to single spaces. */
function flat(sql: string): string {
  return code(sql).replace(/\s+/g, " ").trim();
}

function migration(prefix: string) {
  const found = files.find(({ name }) => name.startsWith(prefix));
  if (!found) throw new Error(`migration ${prefix}* not found`);
  return found;
}

const own = migration("066_");
const table = migration("065_");
const ownSql = flat(own.sql);
const tableSql = flat(table.sql);

/** The text between the `$$` pair of a function defined in `sql`. */
function functionBody(sql: string, name: string): string {
  const header = new RegExp(`create or replace function public\\.${name}\\s*\\(`, "i");
  const start = sql.search(header);
  if (start === -1) throw new Error(`function ${name} not defined`);
  const open = sql.indexOf("$$", start);
  const close = sql.indexOf("$$", open + 2);
  return sql.slice(open + 2, close);
}

/** The full function definition statement, header through the closing `$$;`. */
function functionDefinition(sql: string, name: string): string {
  const header = new RegExp(`create or replace function public\\.${name}\\s*\\(`, "i");
  const start = sql.search(header);
  const open = sql.indexOf("$$", start);
  const close = sql.indexOf("$$", open + 2);
  return sql.slice(start, close + 2);
}

function triggerStatement(sql: string, name: string): string {
  const match = sql.match(new RegExp(`create trigger ${name}\\b[^;]*;`, "i"));
  if (!match) throw new Error(`trigger ${name} not defined`);
  return match[0];
}

/** The latest definition of a function across all migrations (file order). */
function latestFunctionBody(name: string): string {
  const header = new RegExp(`create or replace function public\\.${name}\\s*\\(`, "i");
  const latest = files.filter(({ sql }) => header.test(code(sql))).at(-1);
  if (!latest) throw new Error(`${name} is not defined in any migration`);
  return functionBody(code(latest.sql), name);
}

const FUNCTIONS = ["push_devices_clear_on_account_change", "push_devices_enforce_ownership"] as const;

/** An actual data-changing statement (not just the word appearing in a string or identifier). */
const WRITE_STATEMENT = /\b(insert\s+into|delete\s+from|update\s+(public\.)?\w+\s+set|truncate)\b/i;

describe("066_push_devices_ownership: placement", () => {
  it("is a new migration that sorts after the table it depends on", () => {
    const order = files.map(({ name }) => name);
    expect(order.indexOf(own.name)).toBeGreaterThan(order.indexOf(table.name));
    expect(own.name).toBe("066_push_devices_ownership.sql");
  });

  it("does not create or alter the push_devices table itself", () => {
    expect(ownSql).not.toMatch(/create table/i);
    expect(ownSql).not.toMatch(/alter table (public\.)?push_devices/i);
  });
});

describe("066_push_devices_ownership: function hardening", () => {
  it.each(FUNCTIONS)("%s is SECURITY DEFINER with a fixed search_path", (name) => {
    const def = flat(functionDefinition(own.sql, name));
    expect(def).toMatch(/\bsecurity definer\b/i);
    expect(def).toMatch(/\bset search_path = public, pg_temp\b/i);
    expect(def).toMatch(/\breturns trigger\b/i);
  });

  it.each(FUNCTIONS)("%s is revoked from every client role and never granted", (name) => {
    expect(ownSql).toMatch(
      new RegExp(`revoke all on function public\\.${name}\\(\\) from public, anon, authenticated`, "i"),
    );
    // Trigger functions need no EXECUTE grant to fire; granting one would only let someone call it.
    expect(ownSql).not.toMatch(/\bgrant\b/i);
  });

  it.each(FUNCTIONS)("%s is owned by postgres", (name) => {
    expect(ownSql).toMatch(new RegExp(`alter function public\\.${name}\\(\\) owner to postgres`, "i"));
  });
});

describe("clearing devices when a user's account changes", () => {
  const trigger = flat(triggerStatement(own.sql, "push_devices_clear_on_account_change"));

  it("fires AFTER an UPDATE OF account_id on profiles, per row", () => {
    expect(trigger).toMatch(/after update of account_id on public\.profiles/i);
    expect(trigger).toMatch(/for each row/i);
  });

  it("only fires when the account actually changed", () => {
    expect(trigger).toMatch(/when \( ?old\.account_id is distinct from new\.account_id ?\)/i);
  });

  it("deletes only that user's registrations, and nothing else", () => {
    const body = flat(functionBody(own.sql, "push_devices_clear_on_account_change"));
    const deletes = body.match(/delete from/gi) ?? [];
    expect(deletes).toHaveLength(1);
    expect(body).toMatch(/delete from public\.push_devices where user_id = new\.user_id/i);
    // Its only write is that one DELETE: no INSERT, no UPDATE ... SET, no TRUNCATE.
    expect(body.replace(/delete from public\.push_devices where user_id = new\.user_id/i, "")).not.toMatch(
      WRITE_STATEMENT,
    );
  });
});

describe("push_devices ownership guard", () => {
  const trigger = flat(triggerStatement(own.sql, "push_devices_enforce_ownership"));
  const body = flat(functionBody(own.sql, "push_devices_enforce_ownership"));

  it("runs BEFORE every INSERT or UPDATE on push_devices, per row", () => {
    expect(trigger).toMatch(/before insert or update on public\.push_devices/i);
    expect(trigger).toMatch(/for each row/i);
  });

  it("checks the owner's current account on the profile, locked against a concurrent change", () => {
    expect(body).toMatch(
      /select account_id into v_account_id from public\.profiles where user_id = new\.user_id for share/i,
    );
  });

  it("rejects a row for a user with no profile or a different account", () => {
    expect(body).toMatch(/if v_account_id is null or v_account_id is distinct from new\.account_id then/i);
    expect(body).toMatch(/raise exception/i);
    expect(body).toMatch(/errcode = '23514'/i);
  });

  it("skips the check only for an UPDATE that changes neither the owner nor the account", () => {
    expect(body).toMatch(
      /if tg_op = 'UPDATE' and new\.user_id = old\.user_id and new\.account_id = old\.account_id then return new; end if;/i,
    );
  });

  it("is read-only: it never writes to any table", () => {
    // Match write STATEMENTS, not the word: the guard legitimately contains the
    // string literal 'UPDATE' (TG_OP = 'UPDATE').
    expect(body).not.toMatch(WRITE_STATEMENT);
  });
});

describe("device tokens are never transferred by SQL", () => {
  it("no migration inserts into push_devices or reassigns a row's owner or account", () => {
    for (const { name, sql } of files) {
      const text = flat(sql);
      expect(text, name).not.toMatch(/insert into (public\.)?push_devices/i);
      expect(text, name).not.toMatch(/update (public\.)?push_devices set/i);
    }
  });

  it.each(["redeem_invitation", "remove_account_member", "transfer_account_ownership", "set_member_role"])(
    "%s does not touch push_devices",
    (name) => {
      expect(latestFunctionBody(name)).not.toMatch(/push_devices/i);
    },
  );
});

describe("schema facts the triggers rely on", () => {
  it("push_devices keys each row to a user and an account, both required and cascading", () => {
    expect(tableSql).toMatch(/user_id uuid not null references auth\.users\(id\) on delete cascade/i);
    expect(tableSql).toMatch(/account_id uuid not null references accounts\(id\) on delete cascade/i);
  });

  it("a token belongs to exactly one row", () => {
    expect(tableSql).toMatch(/constraint push_devices_fcm_token_key unique \(fcm_token\)/i);
  });

  it("profiles has one row per user, so the guard's FOR SHARE matches at most one", () => {
    const profiles = flat(migration("001_").sql);
    expect(profiles).toMatch(/create table if not exists profiles \([^;]*unique\(user_id\)/i);
  });

  it("profiles.account_id is required, so an account change is never a change to NULL", () => {
    expect(flat(migration("017_").sql)).toMatch(/alter table profiles alter column account_id set not null/i);
  });
});

describe("clients cannot write push_devices", () => {
  it("revokes every table privilege from anon and authenticated", () => {
    expect(tableSql).toMatch(/revoke all on public\.push_devices from anon, authenticated/i);
  });

  it("defines no INSERT, UPDATE, DELETE or ALL policy", () => {
    expect(tableSql).not.toMatch(/create policy \w+ on push_devices for (insert|update|delete|all)/i);
  });

  it("lets a client read only its own rows, and never the token column", () => {
    expect(tableSql).toMatch(/for select using \( ?auth\.uid\(\) = user_id ?\)/i);
    const grant = tableSql.match(/grant select \(([^)]*)\) on public\.push_devices to authenticated/i);
    expect(grant).not.toBeNull();
    expect(grant![1]).not.toMatch(/fcm_token/i);
  });
});
