-- Prisma Postgres manages connection roles; application authorization lives in NestJS.
BEGIN;
-- Private schema owned by the NestJS API.
CREATE SCHEMA IF NOT EXISTS registry;
CREATE TABLE registry.organizations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, is_demo boolean NOT NULL DEFAULT false,
 next_robot_number integer NOT NULL DEFAULT 1 CHECK(next_robot_number > 0)
);
CREATE TABLE registry.memberships (
 org_id uuid NOT NULL REFERENCES registry.organizations(id), user_id text NOT NULL,
 role text NOT NULL CHECK(role IN ('viewer','operator','administrator')), PRIMARY KEY(org_id,user_id)
);
CREATE TABLE registry.owners (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES registry.organizations(id),
 name text NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 120), UNIQUE(org_id,id)
);
CREATE UNIQUE INDEX owners_name ON registry.owners(org_id,lower(name));
CREATE TABLE registry.sites (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES registry.organizations(id),
 plant_name text NOT NULL, line_name text NOT NULL, UNIQUE(org_id,id), UNIQUE(org_id,plant_name,line_name)
);
CREATE TABLE registry.robot_models (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES registry.organizations(id),
 name text NOT NULL, type text NOT NULL, capabilities jsonb NOT NULL DEFAULT '[]', UNIQUE(org_id,id)
);
CREATE TABLE registry.groups (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES registry.organizations(id),
 name text NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 120), description text CHECK(length(description)<=1000),
 version integer NOT NULL DEFAULT 1, UNIQUE(org_id,id)
);
CREATE UNIQUE INDEX groups_name ON registry.groups(org_id,lower(name));
CREATE TABLE registry.robots (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES registry.organizations(id),
 display_id text NOT NULL, name text NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 120),
 serial text NOT NULL CHECK(length(trim(serial)) BETWEEN 1 AND 100 AND serial=upper(trim(serial))),
 model_id uuid NOT NULL, owner_id uuid NOT NULL, site_id uuid,
 lifecycle text NOT NULL DEFAULT 'pending' CHECK(lifecycle IN ('active','pending','retired')),
 tags text[] NOT NULL DEFAULT '{}', image_url text, last_seen_at timestamptz,
 verified_at timestamptz, verified_by text, assigned_at timestamptz, archived_at timestamptz,
 demo_online boolean NOT NULL DEFAULT false, version integer NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(org_id,id), UNIQUE(org_id,serial), UNIQUE(org_id,display_id),
 FOREIGN KEY(org_id,model_id) REFERENCES registry.robot_models(org_id,id),
 FOREIGN KEY(org_id,owner_id) REFERENCES registry.owners(org_id,id),
 FOREIGN KEY(org_id,site_id) REFERENCES registry.sites(org_id,id), CHECK(cardinality(tags)<=20)
);
CREATE INDEX robots_lifecycle ON registry.robots(org_id,lifecycle,id);
CREATE INDEX robots_site ON registry.robots(org_id,site_id,id);
CREATE TABLE registry.robot_groups (
 org_id uuid NOT NULL, robot_id uuid NOT NULL, group_id uuid NOT NULL,
 PRIMARY KEY(org_id,robot_id,group_id),
 FOREIGN KEY(org_id,robot_id) REFERENCES registry.robots(org_id,id),
 FOREIGN KEY(org_id,group_id) REFERENCES registry.groups(org_id,id)
);
CREATE TABLE registry.registration_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL, robot_id uuid NOT NULL,
 requested_by text NOT NULL, status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
 requested_at timestamptz NOT NULL DEFAULT now(), decided_by text, decided_at timestamptz, reason text,
 snapshot jsonb NOT NULL DEFAULT '{}', version integer NOT NULL DEFAULT 1,
 FOREIGN KEY(org_id,robot_id) REFERENCES registry.robots(org_id,id)
);
CREATE UNIQUE INDEX request_pending ON registry.registration_requests(org_id,robot_id) WHERE status='pending';
CREATE TABLE registry.robot_certificates (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL, robot_id uuid NOT NULL,
 fingerprint text NOT NULL, issued_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
 revoked_at timestamptz, is_demo boolean NOT NULL DEFAULT true,
 FOREIGN KEY(org_id,robot_id) REFERENCES registry.robots(org_id,id), CHECK(expires_at>issued_at)
);
CREATE UNIQUE INDEX certificate_current ON registry.robot_certificates(org_id,robot_id) WHERE revoked_at IS NULL;
CREATE TABLE registry.certificate_operations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL, robot_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('issue','rotate')), status text NOT NULL CHECK(status IN ('queued','processing','succeeded','failed')),
 error_code text, is_demo boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(org_id,robot_id) REFERENCES registry.robots(org_id,id)
);
CREATE UNIQUE INDEX certificate_running ON registry.certificate_operations(org_id,robot_id) WHERE status IN ('queued','processing');
CREATE TABLE registry.audit_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES registry.organizations(id), robot_id uuid,
 actor_id text NOT NULL, action text NOT NULL, message text NOT NULL, occurred_at timestamptz NOT NULL DEFAULT now(),
 is_demo boolean NOT NULL DEFAULT false, FOREIGN KEY(org_id,robot_id) REFERENCES registry.robots(org_id,id)
);
CREATE INDEX audit_history ON registry.audit_events(org_id,robot_id,occurred_at DESC,id DESC);
CREATE FUNCTION registry.prevent_audit_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Audit records are append only'; END; $$;
CREATE TRIGGER audit_immutable BEFORE UPDATE OR DELETE ON registry.audit_events FOR EACH ROW EXECUTE FUNCTION registry.prevent_audit_mutation();
CREATE TABLE registry.notifications (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL, user_id text NOT NULL, robot_id uuid,
 message text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), read_at timestamptz,
 FOREIGN KEY(org_id,user_id) REFERENCES registry.memberships(org_id,user_id),
 FOREIGN KEY(org_id,robot_id) REFERENCES registry.robots(org_id,id)
);
CREATE TABLE registry.import_batches (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES registry.organizations(id), actor_id text NOT NULL,
 rows jsonb NOT NULL, errors jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL DEFAULT now()+interval '24 hours',
 committed_at timestamptz
);
CREATE TABLE registry.idempotency_keys (
 org_id uuid NOT NULL REFERENCES registry.organizations(id), actor_id text NOT NULL, operation text NOT NULL, key text NOT NULL,
 payload_hash text NOT NULL, response jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(org_id,actor_id,operation,key)
);
DO $$ DECLARE t record; BEGIN
 FOR t IN SELECT tablename FROM pg_tables WHERE schemaname='registry' LOOP
  EXECUTE format('ALTER TABLE registry.%I ENABLE ROW LEVEL SECURITY',t.tablename);
 END LOOP;
END $$;
COMMIT;
