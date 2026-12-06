CREATE TABLE "budgets" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"category_id" text NOT NULL,
	"currency" text NOT NULL,
	"limit_minor" integer NOT NULL,
	"month" text,
	"spent_minor" integer DEFAULT 0 NOT NULL,
	"over_budget_notification_sent" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"checked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX "budgets_user_category_currency_idx" ON "budgets" USING btree ("user_id","category_id","currency");