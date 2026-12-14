-- Password sign-in beside the email link (#2341). One argon2id hash per account; no row means no password.
CREATE TABLE IF NOT EXISTS "user_passwords" (
	"user_id" uuid PRIMARY KEY NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
	"hash" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
