ALTER TABLE "domain_bindings" DROP CONSTRAINT IF EXISTS "domain_bindings_hostname_unique";--> statement-breakpoint
CREATE INDEX "domain_bindings_hostname_idx" ON "domain_bindings" USING btree ("hostname");--> statement-breakpoint
CREATE UNIQUE INDEX "domain_bindings_tenant_hostname_idx" ON "domain_bindings" USING btree ("tenant_id","hostname");--> statement-breakpoint
CREATE UNIQUE INDEX "domain_bindings_reserved_hostname_idx" ON "domain_bindings" USING btree ("hostname") WHERE is_verified = true OR hostname NOT LIKE '%.%';