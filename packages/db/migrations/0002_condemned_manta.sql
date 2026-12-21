CREATE TABLE "participants" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"cart_id" uuid NOT NULL,
	"alias" uuid DEFAULT gen_random_uuid() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shared_carts" (
	"cart_id" uuid PRIMARY KEY NOT NULL,
	"invite_digest" text,
	"expires" timestamp with time zone NOT NULL,
	"locked" boolean DEFAULT false NOT NULL,
	"order_id" text,
	CONSTRAINT "shared_carts_invite_digest_unique" UNIQUE("invite_digest")
);
--> statement-breakpoint
DROP INDEX "cart_items_cart_dish";--> statement-breakpoint
ALTER TABLE "participants" ADD CONSTRAINT "participants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "participants" ADD CONSTRAINT "participants_cart_id_shared_carts_cart_id_fk" FOREIGN KEY ("cart_id") REFERENCES "public"."shared_carts"("cart_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shared_carts" ADD CONSTRAINT "shared_carts_cart_id_carts_id_fk" FOREIGN KEY ("cart_id") REFERENCES "public"."carts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shared_carts" ADD CONSTRAINT "shared_carts_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "participants_cart" ON "participants" USING btree ("cart_id");--> statement-breakpoint
CREATE UNIQUE INDEX "cart_items_cart_dish_actor" ON "cart_items" USING btree ("cart_id","dish_id","added_by_user_id");