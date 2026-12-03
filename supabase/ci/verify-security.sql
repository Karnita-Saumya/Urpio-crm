-- Post-migration SECURITY assertions for the CI job in
-- `.github/workflows/migrations.yml`, run right after verify-schema.sql.
--
-- Scope: migrations 063 (secret column privileges) and 064 (messages are
-- written by the server only). Catalog-level only — no users, no data.
--
-- How privileges are checked:
--   * has_table_privilege / has_column_privilege / has_any_column_privilege
--     report EFFECTIVE privileges: grants made directly to the role, grants
--     to any role it inherits from, and grants to PUBLIC.
--   * PUBLIC is additionally inspected straight from the ACLs (relacl /
--     attacl via aclexplode, grantee oid 0), because PUBLIC is not a role
--     name the has_*_privilege functions accept.
--   * Column-level INSERT/UPDATE survive a table-level REVOKE, so writes are
--     also checked with has_any_column_privilege.
--
-- Every failure is collected and reported together, so one run shows the
-- whole picture rather than the first problem only.
DO $$
DECLARE
  failures text[] := '{}';
  spec record;
  grantee_role text;
  col text;
  priv text;
  rel regclass;
  gen_kind "char";
  gen_type regtype;
  gen_expr text;
BEGIN
  -- ===================================================================
  -- 063 — secret columns are not client-readable; everything else is.
  -- ===================================================================
  FOR spec IN
    SELECT * FROM (VALUES
      ('whatsapp_config',
        ARRAY['access_token', 'verify_token'],
        ARRAY['id', 'account_id', 'phone_number_id', 'waba_id', 'status', 'registered_at',
              'last_registration_error', 'mirror_inbound_media', 'has_verify_token']),
      ('ai_configs',
        ARRAY['api_key', 'embeddings_api_key'],
        ARRAY['id', 'account_id', 'provider', 'model', 'base_url', 'system_prompt', 'is_active',
              'auto_reply_enabled', 'auto_reply_max_per_conversation', 'handoff_agent_id']),
      ('api_keys',
        ARRAY['key_hash'],
        ARRAY['id', 'account_id', 'name', 'key_prefix', 'scopes', 'last_used_at', 'expires_at',
              'revoked_at', 'created_at']),
      ('webhook_endpoints',
        ARRAY['secret'],
        ARRAY['id', 'account_id', 'url', 'events', 'is_active'])
    ) AS t(tbl, secrets, safe_columns)
  LOOP
    rel := to_regclass('public.' || spec.tbl);
    IF rel IS NULL THEN
      failures := failures || format('063: public.%s is missing', spec.tbl);
      CONTINUE;
    END IF;

    -- Every named column must exist, or the privilege checks below would
    -- error out instead of reporting.
    FOREACH col IN ARRAY spec.secrets || spec.safe_columns LOOP
      IF NOT EXISTS (
        SELECT 1 FROM pg_attribute
        WHERE attrelid = rel AND attname = col AND attnum > 0 AND NOT attisdropped
      ) THEN
        failures := failures || format('063: column %s.%s is missing', spec.tbl, col);
      END IF;
    END LOOP;

    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = rel) THEN
      failures := failures || format('063: row level security is disabled on %s', spec.tbl);
    END IF;

    FOREACH grantee_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      -- No table-level SELECT (it would cover every column, secrets included).
      IF has_table_privilege(grantee_role, rel, 'SELECT') THEN
        failures := failures || format('063: %s still has table-level SELECT on %s', grantee_role, spec.tbl);
      END IF;
      -- No effective SELECT on any secret column.
      FOREACH col IN ARRAY spec.secrets LOOP
        IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = rel AND attname = col AND NOT attisdropped)
           AND has_column_privilege(grantee_role, rel, col, 'SELECT') THEN
          failures := failures || format('063: %s can SELECT secret column %s.%s', grantee_role, spec.tbl, col);
        END IF;
      END LOOP;
    END LOOP;

    -- The safe columns the app reads stay selectable by signed-in users.
    FOREACH col IN ARRAY spec.safe_columns LOOP
      IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = rel AND attname = col AND NOT attisdropped)
         AND NOT has_column_privilege('authenticated', rel, col, 'SELECT') THEN
        failures := failures || format('063: authenticated lost SELECT on safe column %s.%s', spec.tbl, col);
      END IF;
    END LOOP;

    -- PUBLIC, read straight from the ACLs: no table-level SELECT, and no
    -- column-level SELECT on a secret.
    IF EXISTS (
      SELECT 1 FROM pg_class c, aclexplode(c.relacl) a
      WHERE c.oid = rel AND a.grantee = 0 AND a.privilege_type = 'SELECT'
    ) THEN
      failures := failures || format('063: PUBLIC has table-level SELECT on %s', spec.tbl);
    END IF;
    IF EXISTS (
      SELECT 1 FROM pg_attribute att, aclexplode(att.attacl) a
      WHERE att.attrelid = rel AND att.attname = ANY (spec.secrets)
        AND a.grantee = 0 AND a.privilege_type = 'SELECT'
    ) THEN
      failures := failures || format('063: PUBLIC can SELECT a secret column of %s', spec.tbl);
    END IF;

    -- The server (service role) can still read every secret it needs.
    FOREACH col IN ARRAY spec.secrets LOOP
      IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = rel AND attname = col AND NOT attisdropped)
         AND NOT has_column_privilege('service_role', rel, col, 'SELECT') THEN
        failures := failures || format('063: service_role cannot SELECT %s.%s', spec.tbl, col);
      END IF;
    END LOOP;
  END LOOP;

  -- Secrets stay WRITABLE where the app writes them as the signed-in admin
  -- (row level security still restricts these writes to admins).
  FOR spec IN
    SELECT * FROM (VALUES
      ('whatsapp_config',   'access_token',       ARRAY['INSERT', 'UPDATE']),
      ('whatsapp_config',   'verify_token',       ARRAY['INSERT', 'UPDATE']),
      ('ai_configs',        'api_key',            ARRAY['INSERT', 'UPDATE']),
      ('ai_configs',        'embeddings_api_key', ARRAY['INSERT', 'UPDATE']),
      ('api_keys',          'key_hash',           ARRAY['INSERT'])
    ) AS t(tbl, column_name, privs)
  LOOP
    rel := to_regclass('public.' || spec.tbl);
    CONTINUE WHEN rel IS NULL;
    CONTINUE WHEN NOT EXISTS (
      SELECT 1 FROM pg_attribute WHERE attrelid = rel AND attname = spec.column_name AND NOT attisdropped
    );
    FOREACH priv IN ARRAY spec.privs LOOP
      IF NOT has_column_privilege('authenticated', rel, spec.column_name, priv) THEN
        failures := failures || format('063: authenticated lost %s on %s.%s (admin configuration writes would break)',
                                       priv, spec.tbl, spec.column_name);
      END IF;
    END LOOP;
  END LOOP;
  -- Webhook signing secrets are written by the public API's service role.
  IF to_regclass('public.webhook_endpoints') IS NOT NULL
     AND NOT (has_column_privilege('service_role', 'public.webhook_endpoints', 'secret', 'INSERT')
              AND has_column_privilege('service_role', 'public.webhook_endpoints', 'secret', 'UPDATE')) THEN
    failures := failures || text '063: service_role cannot write webhook_endpoints.secret';
  END IF;

  -- has_verify_token: a STORED generated boolean = (verify_token IS NOT NULL).
  SELECT a.attgenerated, a.atttypid::regtype, pg_get_expr(d.adbin, d.adrelid)
    INTO gen_kind, gen_type, gen_expr
  FROM pg_attribute a
  LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
  WHERE a.attrelid = to_regclass('public.whatsapp_config')
    AND a.attname = 'has_verify_token' AND NOT a.attisdropped;
  IF NOT FOUND THEN
    failures := failures || text '063: whatsapp_config.has_verify_token is missing';
  ELSE
    IF gen_kind IS DISTINCT FROM 's' THEN
      failures := failures || format('063: has_verify_token is not a STORED generated column (attgenerated=%L)', gen_kind);
    END IF;
    IF gen_type IS DISTINCT FROM 'boolean'::regtype THEN
      failures := failures || format('063: has_verify_token is %s, not boolean', gen_type);
    END IF;
    IF lower(regexp_replace(coalesce(gen_expr, ''), '\s+', ' ', 'g')) <> '(verify_token is not null)' THEN
      failures := failures || format('063: has_verify_token expression is %L, expected (verify_token IS NOT NULL)', gen_expr);
    END IF;
  END IF;

  -- ===================================================================
  -- 064 — clients read messages; only the server writes them.
  -- ===================================================================
  rel := to_regclass('public.messages');
  IF rel IS NULL THEN
    failures := failures || text '064: public.messages is missing';
  ELSE
    FOREACH grantee_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      FOREACH priv IN ARRAY ARRAY['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'] LOOP
        IF has_table_privilege(grantee_role, rel, priv) THEN
          failures := failures || format('064: %s still has %s on messages', grantee_role, priv);
        END IF;
      END LOOP;
      -- Column-level grants would survive the table-level REVOKE.
      FOREACH priv IN ARRAY ARRAY['INSERT', 'UPDATE'] LOOP
        IF has_any_column_privilege(grantee_role, rel, priv) THEN
          failures := failures || format('064: %s still has column-level %s on messages', grantee_role, priv);
        END IF;
      END LOOP;
    END LOOP;

    IF EXISTS (
      SELECT 1 FROM pg_class c, aclexplode(c.relacl) a
      WHERE c.oid = rel AND a.grantee = 0
        AND a.privilege_type IN ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
    ) OR EXISTS (
      SELECT 1 FROM pg_attribute att, aclexplode(att.attacl) a
      WHERE att.attrelid = rel AND a.grantee = 0 AND a.privilege_type IN ('INSERT', 'UPDATE')
    ) THEN
      failures := failures || text '064: PUBLIC holds a write privilege on messages';
    END IF;

    IF NOT has_table_privilege('authenticated', rel, 'SELECT') THEN
      failures := failures || text '064: authenticated lost SELECT on messages (inbox + realtime would break)';
    END IF;

    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = rel) THEN
      failures := failures || text '064: row level security is disabled on messages';
    END IF;

    IF EXISTS (SELECT 1 FROM pg_policies
               WHERE schemaname = 'public' AND tablename = 'messages' AND policyname = 'messages_modify') THEN
      failures := failures || text '064: the messages_modify policy still exists';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_policies
               WHERE schemaname = 'public' AND tablename = 'messages'
                 AND cmd IN ('INSERT', 'UPDATE', 'DELETE', 'ALL')) THEN
      failures := failures || text '064: a write (INSERT/UPDATE/DELETE/ALL) policy remains on messages';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies
                   WHERE schemaname = 'public' AND tablename = 'messages' AND cmd = 'SELECT') THEN
      failures := failures || text '064: no SELECT policy on messages — members could no longer read their threads';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_publication_tables
                   WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'messages') THEN
      failures := failures || text '064: messages is no longer in the supabase_realtime publication';
    END IF;

    FOREACH priv IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE'] LOOP
      IF NOT has_table_privilege('service_role', rel, priv) THEN
        failures := failures || format('064: service_role lost %s on messages (server-side writes would break)', priv);
      END IF;
    END LOOP;
  END IF;

  IF cardinality(failures) > 0 THEN
    RAISE EXCEPTION E'security verification failed (% problem(s)):\n  - %',
      cardinality(failures), array_to_string(failures, E'\n  - ');
  END IF;

  RAISE NOTICE 'security verification passed';
END
$$;

-- Like verify-schema.sql, this file must contain EXACTLY ONE statement:
-- `supabase db query --file` sends it as a single prepared statement, and a
-- second top-level statement fails with "cannot insert multiple commands
-- into a prepared statement". Add assertions INSIDE the DO block above.
