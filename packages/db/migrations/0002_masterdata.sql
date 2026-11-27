CREATE TABLE "activity" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"org_unit_id" uuid,
	"project_id" uuid,
	"name" text DEFAULT '' NOT NULL,
	"hides_activity_id" uuid,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "activity_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "activity_scope_ck" CHECK (not ("activity"."org_unit_id" is not null and "activity"."project_id" is not null)),
	CONSTRAINT "activity_name_ck" CHECK ("activity"."hides_activity_id" is not null or length(trim("activity"."name")) > 0),
	CONSTRAINT "activity_hide_not_global_ck" CHECK ("activity"."hides_activity_id" is null or "activity"."org_unit_id" is not null or "activity"."project_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "address" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" text DEFAULT 'company' NOT NULL,
	"name" text NOT NULL,
	"name2" text,
	"street" text,
	"postal_code" text,
	"city" text,
	"country" text DEFAULT 'DE' NOT NULL,
	"email" text,
	"phone" text,
	"website" text,
	"vat_id" text,
	"roles" text[] DEFAULT '{}'::text[] NOT NULL,
	"payment_term_days" integer,
	"client_type" text,
	"e_invoice_format" text,
	"salutation" text,
	"client_identity_id" uuid,
	"notes" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "address_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "address_kind_ck" CHECK ("address"."kind" in ('company','person')),
	CONSTRAINT "address_roles_ck" CHECK ("address"."roles" <@ array['client','participant','subcontractor']::text[]),
	CONSTRAINT "address_client_type_ck" CHECK ("address"."client_type" is null or "address"."client_type" in ('private','commercial','public')),
	CONSTRAINT "address_e_invoice_ck" CHECK ("address"."e_invoice_format" is null or "address"."e_invoice_format" in ('pdf','xrechnung','zugferd')),
	CONSTRAINT "address_payment_term_ck" CHECK ("address"."payment_term_days" is null or "address"."payment_term_days" between 0 and 365)
);
--> statement-breakpoint
CREATE TABLE "address_contact" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"address_id" uuid NOT NULL,
	"salutation" text,
	"first_name" text,
	"last_name" text NOT NULL,
	"function" text,
	"email" text,
	"phone" text,
	"mobile" text,
	"is_primary" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "address_contact_tenant_id_uq" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
CREATE TABLE "bank_account" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"iban" text NOT NULL,
	"bic" text,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "bank_account_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "bank_account_tenant_iban_uq" UNIQUE("tenant_id","iban")
);
--> statement-breakpoint
CREATE TABLE "client_identity" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cost_type" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"template_number" integer,
	"parent_id" uuid,
	"number" integer NOT NULL,
	"name" text NOT NULL,
	"kpi_type" text NOT NULL,
	"is_imputed" boolean DEFAULT false NOT NULL,
	"is_pass_through" boolean DEFAULT false NOT NULL,
	"excluded_from_rate" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "cost_type_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "cost_type_number_uq" UNIQUE("tenant_id","number"),
	CONSTRAINT "cost_type_template_uq" UNIQUE("tenant_id","template_number"),
	CONSTRAINT "cost_type_origin_ck" CHECK ("cost_type"."template_number" is not null or "cost_type"."parent_id" is not null),
	CONSTRAINT "cost_type_number_ck" CHECK ("cost_type"."number" between 1 and 99999)
);
--> statement-breakpoint
CREATE TABLE "employee" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid,
	"shortcode" text NOT NULL,
	"personnel_no" text,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"title" text,
	"business_email" text,
	"business_phone" text,
	"business_mobile" text,
	"private_street" text,
	"private_postal_code" text,
	"private_city" text,
	"private_phone" text,
	"private_email" text,
	"photo" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "employee_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "employee_shortcode_uq" UNIQUE("tenant_id","shortcode"),
	CONSTRAINT "employee_personnel_no_uq" UNIQUE("tenant_id","personnel_no"),
	CONSTRAINT "employee_user_uq" UNIQUE("tenant_id","user_id"),
	CONSTRAINT "employee_photo_size_ck" CHECK ("employee"."photo" is null or length("employee"."photo") <= 400000)
);
--> statement-breakpoint
CREATE TABLE "employee_category" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"counts_as" text NOT NULL,
	"is_freelancer" boolean DEFAULT false NOT NULL,
	"system_key" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "employee_category_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "employee_category_name_uq" UNIQUE("tenant_id","name"),
	CONSTRAINT "employee_category_system_uq" UNIQUE("tenant_id","system_key"),
	CONSTRAINT "employee_category_counts_ck" CHECK ("employee_category"."counts_as" in ('operative','overhead','none'))
);
--> statement-breakpoint
CREATE TABLE "employee_qualification" (
	"tenant_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"qualification_group_id" uuid NOT NULL,
	CONSTRAINT "employee_qualification_pk" PRIMARY KEY("tenant_id","employee_id","qualification_group_id")
);
--> statement-breakpoint
CREATE TABLE "employee_team_assignment" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"valid_from" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "employee_team_assignment_from_uq" UNIQUE("tenant_id","employee_id","valid_from")
);
--> statement-breakpoint
CREATE TABLE "employment_period" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date,
	"category_id" uuid NOT NULL,
	"minutes_mon" integer DEFAULT 0 NOT NULL,
	"minutes_tue" integer DEFAULT 0 NOT NULL,
	"minutes_wed" integer DEFAULT 0 NOT NULL,
	"minutes_thu" integer DEFAULT 0 NOT NULL,
	"minutes_fri" integer DEFAULT 0 NOT NULL,
	"minutes_sat" integer DEFAULT 0 NOT NULL,
	"minutes_sun" integer DEFAULT 0 NOT NULL,
	"vacation_days_per_year" numeric(5, 2),
	"vacation_days_first_year" numeric(5, 2),
	"vacation_days_last_year" numeric(5, 2),
	"short_day_mode" text DEFAULT 'full_day' NOT NULL,
	"overtime_model" text DEFAULT 'none' NOT NULL,
	"overtime_inclusive_value" numeric(7, 2),
	"overtime_cap_minutes" integer,
	"break_model" jsonb,
	"holiday_country" text,
	"holiday_region" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "employment_period_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "employment_period_range_ck" CHECK ("employment_period"."valid_to" is null or "employment_period"."valid_to" >= "employment_period"."valid_from"),
	CONSTRAINT "employment_period_short_day_ck" CHECK ("employment_period"."short_day_mode" in ('full_day','hours')),
	CONSTRAINT "employment_period_overtime_ck" CHECK ("employment_period"."overtime_model" in ('none','fixed_inclusive','percent_inclusive')),
	CONSTRAINT "employment_period_minutes_ck" CHECK (least("employment_period"."minutes_mon", "employment_period"."minutes_tue", "employment_period"."minutes_wed", "employment_period"."minutes_thu", "employment_period"."minutes_fri", "employment_period"."minutes_sat", "employment_period"."minutes_sun") >= 0
          and greatest("employment_period"."minutes_mon", "employment_period"."minutes_tue", "employment_period"."minutes_wed", "employment_period"."minutes_thu", "employment_period"."minutes_fri", "employment_period"."minutes_sat", "employment_period"."minutes_sun") <= 1440)
);
--> statement-breakpoint
CREATE TABLE "external_rate" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"scope" text NOT NULL,
	"employee_id" uuid,
	"qualification_group_id" uuid,
	"project_id" uuid,
	"phase_id" uuid,
	"valid_from" date NOT NULL,
	"valid_to" date,
	"rate_cents" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "external_rate_range_ck" CHECK ("external_rate"."valid_to" is null or "external_rate"."valid_to" >= "external_rate"."valid_from"),
	CONSTRAINT "external_rate_scope_ck" CHECK ("external_rate"."scope" in ('employee','project_employee','project_qualification','phase')),
	CONSTRAINT "external_rate_employee_scope_ck" CHECK ("external_rate"."scope" <> 'employee' or ("external_rate"."employee_id" is not null and "external_rate"."project_id" is null and "external_rate"."phase_id" is null)),
	CONSTRAINT "external_rate_amount_ck" CHECK ("external_rate"."rate_cents" > 0)
);
--> statement-breakpoint
CREATE TABLE "freelancer_rate_period" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date,
	"agreed_rate_cents" bigint NOT NULL,
	"add_overhead_share" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "freelancer_rate_period_range_ck" CHECK ("freelancer_rate_period"."valid_to" is null or "freelancer_rate_period"."valid_to" >= "freelancer_rate_period"."valid_from"),
	CONSTRAINT "freelancer_rate_period_amount_ck" CHECK ("freelancer_rate_period"."agreed_rate_cents" > 0)
);
--> statement-breakpoint
CREATE TABLE "hourly_rate" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"org_unit_id" uuid,
	"valid_from" date NOT NULL,
	"valid_to" date,
	"rate_cents" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "hourly_rate_range_ck" CHECK ("hourly_rate"."valid_to" is null or "hourly_rate"."valid_to" >= "hourly_rate"."valid_from"),
	CONSTRAINT "hourly_rate_kind_ck" CHECK ("hourly_rate"."kind" in ('project','employee_cost')),
	CONSTRAINT "hourly_rate_amount_ck" CHECK ("hourly_rate"."rate_cents" > 0)
);
--> statement-breakpoint
CREATE TABLE "marker" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"color" text DEFAULT '#0f766e' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "marker_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "marker_name_uq" UNIQUE("tenant_id","name"),
	CONSTRAINT "marker_color_ck" CHECK ("marker"."color" ~ '^#[0-9a-fA-F]{6}$')
);
--> statement-breakpoint
CREATE TABLE "measure_type_template" (
	"key" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"unit" text NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "qualification_group" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "qualification_group_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "qualification_group_name_uq" UNIQUE("tenant_id","name")
);
--> statement-breakpoint
CREATE TABLE "salary_period" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date,
	"gross_monthly_cents" bigint NOT NULL,
	"employer_social_monthly_cents" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "salary_period_range_ck" CHECK ("salary_period"."valid_to" is null or "salary_period"."valid_to" >= "salary_period"."valid_from"),
	CONSTRAINT "salary_period_amounts_ck" CHECK ("salary_period"."gross_monthly_cents" >= 0 and "salary_period"."employer_social_monthly_cents" >= 0)
);
--> statement-breakpoint
CREATE TABLE "team_leader_assignment" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"employee_id" uuid,
	"valid_from" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "team_leader_assignment_from_uq" UNIQUE("tenant_id","team_id","valid_from")
);
--> statement-breakpoint
CREATE TABLE "tenant_profile" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"street" text,
	"postal_code" text,
	"city" text,
	"phone" text,
	"email" text,
	"website" text,
	"tax_number" text,
	"vat_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid
);
--> statement-breakpoint
CREATE TABLE "work_time_standard" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"valid_from" date NOT NULL,
	"weekly_minutes" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "work_time_standard_from_uq" UNIQUE("tenant_id","valid_from"),
	CONSTRAINT "work_time_standard_minutes_ck" CHECK ("work_time_standard"."weekly_minutes" between 60 and 4200)
);
--> statement-breakpoint
ALTER TABLE "tenant_options" ADD COLUMN "half_day_dec24" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_options" ADD COLUMN "half_day_dec31" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "activity" ADD CONSTRAINT "activity_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity" ADD CONSTRAINT "activity_org_unit_fk" FOREIGN KEY ("tenant_id","org_unit_id") REFERENCES "public"."org_unit"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity" ADD CONSTRAINT "activity_hides_fk" FOREIGN KEY ("tenant_id","hides_activity_id") REFERENCES "public"."activity"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "address" ADD CONSTRAINT "address_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "address" ADD CONSTRAINT "address_client_identity_id_client_identity_id_fk" FOREIGN KEY ("client_identity_id") REFERENCES "public"."client_identity"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "address_contact" ADD CONSTRAINT "address_contact_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "address_contact" ADD CONSTRAINT "address_contact_address_fk" FOREIGN KEY ("tenant_id","address_id") REFERENCES "public"."address"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_account" ADD CONSTRAINT "bank_account_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_type" ADD CONSTRAINT "cost_type_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_type" ADD CONSTRAINT "cost_type_template_number_cost_type_template_number_fk" FOREIGN KEY ("template_number") REFERENCES "public"."cost_type_template"("number") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_type" ADD CONSTRAINT "cost_type_parent_fk" FOREIGN KEY ("tenant_id","parent_id") REFERENCES "public"."cost_type"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee" ADD CONSTRAINT "employee_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee" ADD CONSTRAINT "employee_user_id_user_account_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user_account"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_category" ADD CONSTRAINT "employee_category_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_qualification" ADD CONSTRAINT "employee_qualification_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_qualification" ADD CONSTRAINT "employee_qualification_employee_fk" FOREIGN KEY ("tenant_id","employee_id") REFERENCES "public"."employee"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_qualification" ADD CONSTRAINT "employee_qualification_group_fk" FOREIGN KEY ("tenant_id","qualification_group_id") REFERENCES "public"."qualification_group"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_team_assignment" ADD CONSTRAINT "employee_team_assignment_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_team_assignment" ADD CONSTRAINT "employee_team_assignment_employee_fk" FOREIGN KEY ("tenant_id","employee_id") REFERENCES "public"."employee"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_team_assignment" ADD CONSTRAINT "employee_team_assignment_team_fk" FOREIGN KEY ("tenant_id","team_id") REFERENCES "public"."team"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employment_period" ADD CONSTRAINT "employment_period_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employment_period" ADD CONSTRAINT "employment_period_employee_fk" FOREIGN KEY ("tenant_id","employee_id") REFERENCES "public"."employee"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employment_period" ADD CONSTRAINT "employment_period_category_fk" FOREIGN KEY ("tenant_id","category_id") REFERENCES "public"."employee_category"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_rate" ADD CONSTRAINT "external_rate_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_rate" ADD CONSTRAINT "external_rate_employee_fk" FOREIGN KEY ("tenant_id","employee_id") REFERENCES "public"."employee"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_rate" ADD CONSTRAINT "external_rate_qualification_fk" FOREIGN KEY ("tenant_id","qualification_group_id") REFERENCES "public"."qualification_group"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "freelancer_rate_period" ADD CONSTRAINT "freelancer_rate_period_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "freelancer_rate_period" ADD CONSTRAINT "freelancer_rate_period_employee_fk" FOREIGN KEY ("tenant_id","employee_id") REFERENCES "public"."employee"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hourly_rate" ADD CONSTRAINT "hourly_rate_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hourly_rate" ADD CONSTRAINT "hourly_rate_employee_fk" FOREIGN KEY ("tenant_id","employee_id") REFERENCES "public"."employee"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hourly_rate" ADD CONSTRAINT "hourly_rate_org_unit_fk" FOREIGN KEY ("tenant_id","org_unit_id") REFERENCES "public"."org_unit"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marker" ADD CONSTRAINT "marker_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qualification_group" ADD CONSTRAINT "qualification_group_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_period" ADD CONSTRAINT "salary_period_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_period" ADD CONSTRAINT "salary_period_employee_fk" FOREIGN KEY ("tenant_id","employee_id") REFERENCES "public"."employee"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_leader_assignment" ADD CONSTRAINT "team_leader_assignment_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_leader_assignment" ADD CONSTRAINT "team_leader_assignment_team_fk" FOREIGN KEY ("tenant_id","team_id") REFERENCES "public"."team"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_leader_assignment" ADD CONSTRAINT "team_leader_assignment_employee_fk" FOREIGN KEY ("tenant_id","employee_id") REFERENCES "public"."employee"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_profile" ADD CONSTRAINT "tenant_profile_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_time_standard" ADD CONSTRAINT "work_time_standard_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "address_name_idx" ON "address" USING btree ("tenant_id","name");--> statement-breakpoint
CREATE INDEX "employee_team_assignment_team_idx" ON "employee_team_assignment" USING btree ("tenant_id","team_id");