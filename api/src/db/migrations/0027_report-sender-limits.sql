ALTER TABLE "discovery_reports" ADD COLUMN "sender_network" text;--> statement-breakpoint
ALTER TABLE "discovery_reports" ADD COLUMN "sender_user" text;--> statement-breakpoint
CREATE INDEX "discovery_report_sender_network" ON "discovery_reports" USING btree ("sender_network","created_at") WHERE sender_network IS NOT NULL;--> statement-breakpoint
CREATE INDEX "discovery_report_sender_user" ON "discovery_reports" USING btree ("sender_user","created_at") WHERE sender_user IS NOT NULL;