ALTER TABLE "companion_positions" DROP CONSTRAINT "companion_positions_override_s_chk";--> statement-breakpoint
ALTER TABLE "companion_positions" DROP CONSTRAINT "companion_positions_override_chk";--> statement-breakpoint
ALTER TABLE "companion_positions" ALTER COLUMN "override_set_at" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "companion_positions" ALTER COLUMN "override_set_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "companion_positions" ADD COLUMN "confirmed_s" smallint;--> statement-breakpoint
ALTER TABLE "companion_positions" ADD COLUMN "confirmed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "companion_positions" ADD COLUMN "pending_jump_s" smallint;--> statement-breakpoint
ALTER TABLE "companion_positions" ADD COLUMN "refused_jump_s" smallint;--> statement-breakpoint
ALTER TABLE "companion_positions" ADD CONSTRAINT "companion_positions_override_set_chk" CHECK (("companion_positions"."override_whole" or "companion_positions"."override_s" is not null) = ("companion_positions"."override_set_at" is not null));--> statement-breakpoint
ALTER TABLE "companion_positions" ADD CONSTRAINT "companion_positions_sections_chk" CHECK (coalesce("companion_positions"."override_s", 0) >= 0 and coalesce("companion_positions"."confirmed_s", 0) >= 0 and coalesce("companion_positions"."pending_jump_s", 0) >= 0 and coalesce("companion_positions"."refused_jump_s", 0) >= 0);--> statement-breakpoint
ALTER TABLE "companion_positions" ADD CONSTRAINT "companion_positions_confirmed_chk" CHECK (("companion_positions"."confirmed_s" is null) = ("companion_positions"."confirmed_at" is null));--> statement-breakpoint
ALTER TABLE "companion_positions" ADD CONSTRAINT "companion_positions_override_chk" CHECK (not ("companion_positions"."override_whole" and "companion_positions"."override_s" is not null));