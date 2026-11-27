ALTER TABLE "tenant_options" ADD COLUMN "travel_export" jsonb;--> statement-breakpoint
ALTER TABLE "invoice_line" ADD COLUMN "travel_item_id" uuid;--> statement-breakpoint
ALTER TABLE "travel_item" ADD COLUMN "invoice_id" uuid;--> statement-breakpoint
ALTER TABLE "travel_report" ADD COLUMN "exported_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "travel_report" ADD COLUMN "export_kind" text;--> statement-breakpoint
ALTER TABLE "travel_report" ADD COLUMN "exported_by" uuid;--> statement-breakpoint
ALTER TABLE "travel_item" ADD CONSTRAINT "travel_item_invoice_fk" FOREIGN KEY ("tenant_id","invoice_id") REFERENCES "public"."invoice"("tenant_id","id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "travel_report" ADD CONSTRAINT "travel_report_exported_by_user_account_id_fk" FOREIGN KEY ("exported_by") REFERENCES "public"."user_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "travel_report" ADD CONSTRAINT "travel_report_export_kind_ck" CHECK ("travel_report"."export_kind" is null or "travel_report"."export_kind" in ('datev','payroll'));