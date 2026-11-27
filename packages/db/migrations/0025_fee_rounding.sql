ALTER TABLE "fee_calculation" ADD COLUMN "rounding_step_cents" bigint;--> statement-breakpoint
ALTER TABLE "fee_calculation" ADD COLUMN "rounding_target_cents" bigint;