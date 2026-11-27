ALTER TABLE "cost_estimate_line" DROP CONSTRAINT "cost_estimate_line_code_ck";--> statement-breakpoint
ALTER TABLE "fee_position" DROP CONSTRAINT "fee_position_kind_ck";--> statement-breakpoint
ALTER TABLE "progress_entry" ADD COLUMN "items" jsonb;--> statement-breakpoint
ALTER TABLE "cost_estimate" ADD COLUMN "din_version" text DEFAULT '2018' NOT NULL;--> statement-breakpoint
ALTER TABLE "cost_estimate_line" ADD COLUMN "label" text;--> statement-breakpoint
ALTER TABLE "cost_estimate_line" ADD COLUMN "qty" numeric(14, 3);--> statement-breakpoint
ALTER TABLE "cost_estimate_line" ADD COLUMN "unit" text;--> statement-breakpoint
ALTER TABLE "cost_estimate_line" ADD COLUMN "unit_price_cents" bigint;--> statement-breakpoint
ALTER TABLE "cost_estimate_line" ADD COLUMN "mvb_cents" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "fee_position" ADD COLUMN "service_id" uuid;--> statement-breakpoint
ALTER TABLE "fee_position" ADD COLUMN "calc" text;--> statement-breakpoint
ALTER TABLE "fee_position" ADD COLUMN "pct" numeric(9, 4);--> statement-breakpoint
ALTER TABLE "fee_position" ADD COLUMN "pct_basis" text;--> statement-breakpoint
ALTER TABLE "fee_position" ADD COLUMN "qty" numeric(14, 3);--> statement-breakpoint
ALTER TABLE "fee_position" ADD COLUMN "unit" text;--> statement-breakpoint
ALTER TABLE "fee_position" ADD COLUMN "unit_price_cents" bigint;--> statement-breakpoint
ALTER TABLE "fee_position" ADD COLUMN "optional" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "fee_position" ADD COLUMN "print_mode" text DEFAULT 'print' NOT NULL;--> statement-breakpoint
ALTER TABLE "fee_position" ADD COLUMN "detail_text" text;--> statement-breakpoint
ALTER TABLE "fee_position" ADD COLUMN "basis_mode" text DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE "fee_position" ADD COLUMN "cost_source_id" uuid;--> statement-breakpoint
ALTER TABLE "fee_position" ADD COLUMN "cost_options" jsonb;--> statement-breakpoint
ALTER TABLE "fee_position" ADD COLUMN "zone_mode" text DEFAULT 'free' NOT NULL;--> statement-breakpoint
ALTER TABLE "fee_position" ADD COLUMN "zone_points" jsonb;--> statement-breakpoint
ALTER TABLE "fee_position" ADD COLUMN "object_ref" text;--> statement-breakpoint
ALTER TABLE "fee_position" ADD COLUMN "fixed_base_fee_cents" bigint;--> statement-breakpoint
ALTER TABLE "fee_position" ADD COLUMN "outside_mode" text DEFAULT 'rift' NOT NULL;--> statement-breakpoint
ALTER TABLE "fee_position" ADD COLUMN "extra_phases" jsonb;--> statement-breakpoint
ALTER TABLE "fee_position" ADD COLUMN "repair_lph8_pct" numeric(6, 2);--> statement-breakpoint
ALTER TABLE "fee_position" ADD COLUMN "repetition" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "fee_position" ADD COLUMN "success_pct" numeric(6, 2);--> statement-breakpoint
ALTER TABLE "fee_position" ADD COLUMN "tga_zones" jsonb;--> statement-breakpoint
ALTER TABLE "fee_position" ADD COLUMN "text_form" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "fee_position" ADD COLUMN "short_code" text;--> statement-breakpoint
ALTER TABLE "fee_position" ADD COLUMN "print_note" text;--> statement-breakpoint
ALTER TABLE "fee_position" ADD COLUMN "internal_note" text;--> statement-breakpoint
ALTER TABLE "fee_position" ADD COLUMN "print_service" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "fee_position" ADD CONSTRAINT "fee_position_service_fk" FOREIGN KEY ("tenant_id","service_id") REFERENCES "public"."fee_position"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_estimate_line" ADD CONSTRAINT "cost_estimate_line_code_ck" CHECK ("cost_estimate_line"."code" ~ '^[1-8][0-9]{2}([.][0-9]{1,2})?$');--> statement-breakpoint
ALTER TABLE "fee_position" ADD CONSTRAINT "fee_position_calc_ck" CHECK ("fee_position"."calc" is null or "fee_position"."calc" in ('pct','qty','flat'));--> statement-breakpoint
ALTER TABLE "fee_position" ADD CONSTRAINT "fee_position_print_ck" CHECK ("fee_position"."print_mode" in ('print','no_detail','name_only','hidden'));--> statement-breakpoint
ALTER TABLE "fee_position" ADD CONSTRAINT "fee_position_zone_mode_ck" CHECK ("fee_position"."zone_mode" in ('free','points','object') and "fee_position"."basis_mode" in ('manual','costs') and "fee_position"."outside_mode" in ('free','rift','extrapolate'));--> statement-breakpoint
ALTER TABLE "fee_position" ADD CONSTRAINT "fee_position_kind_ck" CHECK ("fee_position"."kind" in ('hoai','flat','special','time','additional','surcharge','deduction','special_total'));