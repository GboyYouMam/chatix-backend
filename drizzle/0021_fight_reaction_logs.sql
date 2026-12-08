CREATE TABLE "fight_reaction_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"prompt_id" uuid NOT NULL,
	"prompt_index" integer NOT NULL,
	"prompt_key" varchar(1) NOT NULL,
	"pressed_key" varchar(1) NOT NULL,
	"result" varchar(10) NOT NULL,
	"attempt" integer NOT NULL,
	"reaction_ms" integer NOT NULL,
	"client_reaction_ms" integer,
	"input" varchar(5),
	"combo_before" integer NOT NULL,
	"hp_self" integer NOT NULL,
	"hp_enemy" integer NOT NULL,
	"stake_type" varchar(20) NOT NULL,
	"stake_amount" integer NOT NULL,
	"pressed_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "fight_reaction_logs" ADD CONSTRAINT "fight_reaction_logs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fight_reaction_logs_pressed_at_idx" ON "fight_reaction_logs" USING btree ("pressed_at");--> statement-breakpoint
CREATE INDEX "fight_reaction_logs_match_idx" ON "fight_reaction_logs" USING btree ("match_id","pressed_at");