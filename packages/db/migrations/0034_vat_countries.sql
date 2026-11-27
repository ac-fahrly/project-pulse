ALTER TABLE "project" DROP CONSTRAINT "project_vat_mode_ck";--> statement-breakpoint
ALTER TABLE "vat_rate" DROP CONSTRAINT "vat_rate_kind_ck";--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "vat_country" text;--> statement-breakpoint
ALTER TABLE "vat_rate" ADD COLUMN "checked" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_vat_country_ck" CHECK ("project"."vat_country" is null or "project"."vat_country" ~ '^[A-Z]{2}$');--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_vat_mode_ck" CHECK ("project"."vat_mode" in ('standard','reduced','reduced2','zero','manual'));--> statement-breakpoint
ALTER TABLE "vat_rate" ADD CONSTRAINT "vat_rate_kind_ck" CHECK ("vat_rate"."kind" in ('standard','reduced','reduced2'));