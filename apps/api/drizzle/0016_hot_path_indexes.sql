CREATE INDEX "stock_ledger_material_idx" ON "stock_ledger" USING btree ("material_id");--> statement-breakpoint
CREATE INDEX "job_cards_wo_seq_idx" ON "job_cards" USING btree ("wo_id","sequence");--> statement-breakpoint
CREATE INDEX "job_cards_machine_status_idx" ON "job_cards" USING btree ("machine_id","status");--> statement-breakpoint
CREATE INDEX "job_cards_operator_idx" ON "job_cards" USING btree ("operator_id");--> statement-breakpoint
CREATE INDEX "downtime_logs_machine_open_idx" ON "downtime_logs" USING btree ("machine_id") WHERE "downtime_logs"."end_time" is null;--> statement-breakpoint
CREATE INDEX "job_card_logs_job_idx" ON "job_card_logs" USING btree ("job_card_id");--> statement-breakpoint
CREATE INDEX "job_card_logs_operator_time_idx" ON "job_card_logs" USING btree ("operator_id","timestamp");--> statement-breakpoint
CREATE INDEX "piece_logs_job_idx" ON "piece_logs" USING btree ("job_card_id");--> statement-breakpoint
CREATE INDEX "tool_consumption_logs_job_idx" ON "tool_consumption_logs" USING btree ("job_card_id");--> statement-breakpoint
CREATE INDEX "inspections_job_idx" ON "inspections" USING btree ("job_card_id");--> statement-breakpoint
CREATE INDEX "notifications_user_read_idx" ON "notifications" USING btree ("user_id","is_read");--> statement-breakpoint
CREATE INDEX "job_time_logs_operator_started_idx" ON "job_time_logs" USING btree ("operator_id","started_at");--> statement-breakpoint
CREATE INDEX "lot_tasks_operator_idx" ON "lot_tasks" USING btree ("operator_id","status");--> statement-breakpoint
CREATE INDEX "lot_tasks_lot_idx" ON "lot_tasks" USING btree ("lot_id");