CREATE TABLE registry.users (
 id text PRIMARY KEY,
 email text NOT NULL UNIQUE CHECK(email=lower(trim(email))),
 name text NOT NULL,
 password_hash text NOT NULL,
 disabled boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE registry.sessions (
 token_hash text PRIMARY KEY,
 user_id text NOT NULL REFERENCES registry.users(id) ON DELETE CASCADE,
 password_hash_at_issue text NOT NULL,
 expires_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_expiry ON registry.sessions(expires_at);
CREATE TABLE registry.login_attempts (
 email_hash text PRIMARY KEY,
 attempts integer NOT NULL,
 reset_at timestamptz NOT NULL
);
