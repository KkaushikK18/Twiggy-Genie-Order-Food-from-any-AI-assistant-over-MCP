CREATE TABLE "genie_threads" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"state" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"busy_until" timestamp with time zone,
	"lease" uuid,
	"memory" boolean DEFAULT true NOT NULL,
	"forget_before" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "genie_threads" ADD CONSTRAINT "genie_threads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;