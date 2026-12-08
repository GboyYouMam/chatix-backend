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
	"combo_before" integer NOT NULL,
	"pressed_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "fight_reaction_logs" ADD CONSTRAINT "fight_reaction_logs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fight_reaction_logs_pressed_at_idx" ON "fight_reaction_logs" USING btree ("pressed_at");--> statement-breakpoint
CREATE INDEX "fight_reaction_logs_match_idx" ON "fight_reaction_logs" USING btree ("match_id","pressed_at");