CREATE TABLE "essay_openrouter_connections" (
	"user_id" text PRIMARY KEY NOT NULL,
	"encrypted_key" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "essay_openrouter_connections" ADD CONSTRAINT "essay_openrouter_connections_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;