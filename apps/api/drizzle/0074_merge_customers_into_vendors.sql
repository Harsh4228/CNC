ALTER TABLE "items" DROP CONSTRAINT "items_customer_id_customers_id_fk";
--> statement-breakpoint
ALTER TABLE "ppap_documents" DROP CONSTRAINT "ppap_documents_customer_id_customers_id_fk";
--> statement-breakpoint
ALTER TABLE "ppap_requirements" DROP CONSTRAINT "ppap_requirements_customer_id_customers_id_fk";
--> statement-breakpoint
ALTER TABLE "customer_complaints" DROP CONSTRAINT "customer_complaints_customer_id_customers_id_fk";
--> statement-breakpoint
ALTER TABLE "quotations" DROP CONSTRAINT "quotations_customer_id_customers_id_fk";
--> statement-breakpoint
ALTER TABLE "rfqs" DROP CONSTRAINT "rfqs_customer_id_customers_id_fk";
--> statement-breakpoint
ALTER TABLE "sales_orders" DROP CONSTRAINT "sales_orders_customer_id_customers_id_fk";
--> statement-breakpoint
ALTER TABLE "item_lots" DROP CONSTRAINT "item_lots_customer_id_customers_id_fk";
--> statement-breakpoint
ALTER TABLE "item_receipts" DROP CONSTRAINT "item_receipts_customer_id_customers_id_fk";
--> statement-breakpoint
ALTER TABLE "item_stock_ledger" DROP CONSTRAINT "item_stock_ledger_customer_id_customers_id_fk";
--> statement-breakpoint
ALTER TABLE "scrap_sales" DROP CONSTRAINT "scrap_sales_customer_id_customers_id_fk";
--> statement-breakpoint
ALTER TABLE "fixture_assets" DROP CONSTRAINT "fixture_assets_customer_id_customers_id_fk";
--> statement-breakpoint
ALTER TABLE "customer_returns" DROP CONSTRAINT "customer_returns_customer_id_customers_id_fk";
--> statement-breakpoint
ALTER TABLE "dispatch_notes" DROP CONSTRAINT "dispatch_notes_customer_id_customers_id_fk";
--> statement-breakpoint
ALTER TABLE "invoices" DROP CONSTRAINT "invoices_customer_id_customers_id_fk";
--> statement-breakpoint
ALTER TABLE "credit_notes" DROP CONSTRAINT "credit_notes_customer_id_customers_id_fk";
--> statement-breakpoint
ALTER TABLE "vendors" ALTER COLUMN "vendor_type" SET DEFAULT 'BOTH';
--> statement-breakpoint
ALTER TABLE "vendors" ADD COLUMN "city" varchar(100);
--> statement-breakpoint
ALTER TABLE "vendors" ADD COLUMN "state" varchar(100);
--> statement-breakpoint
ALTER TABLE "vendors" ADD COLUMN "pincode" varchar(6);
--> statement-breakpoint
ALTER TABLE "vendors" ADD COLUMN "credit_terms_days" integer DEFAULT 30 NOT NULL;
--> statement-breakpoint
ALTER TABLE "vendors" ADD COLUMN "notes" text;
--> statement-breakpoint
ALTER TABLE "vendors" ADD COLUMN "updated_at" timestamp DEFAULT now() NOT NULL;
--> statement-breakpoint
-- Customers and vendors become one list (vendors). Every old customer keeps its id, so every order, invoice,
-- dispatch and stock row stays linked. A customer whose GST number matches a vendor's is joined into that vendor.
CREATE TEMP TABLE "_party_map" (customer_id uuid PRIMARY KEY, vendor_id uuid NOT NULL);
--> statement-breakpoint
INSERT INTO "_party_map" (customer_id, vendor_id)
SELECT c.id, (
  SELECT v.id FROM vendors v
  WHERE coalesce(trim(v.gst_number), '') <> '' AND upper(regexp_replace(v.gst_number, '\s', '', 'g')) = upper(regexp_replace(c.gst_number, '\s', '', 'g'))
  ORDER BY v.is_active DESC, v.created_at LIMIT 1)
FROM customers c
WHERE coalesce(trim(c.gst_number), '') <> ''
  AND EXISTS (SELECT 1 FROM vendors v WHERE coalesce(trim(v.gst_number), '') <> '' AND upper(regexp_replace(v.gst_number, '\s', '', 'g')) = upper(regexp_replace(c.gst_number, '\s', '', 'g')));
--> statement-breakpoint
-- The joined vendor takes the customer's details where it has none of its own
UPDATE vendors v SET
  contact_person = coalesce(v.contact_person, c.contact_person),
  phone = coalesce(v.phone, c.phone),
  email = coalesce(v.email, c.email),
  address = coalesce(v.address, c.address),
  city = c.city, state = c.state, pincode = c.pincode,
  credit_terms_days = c.credit_terms_days,
  notes = coalesce(v.notes, c.notes),
  is_active = v.is_active OR c.is_active,
  updated_at = now()
FROM "_party_map" m JOIN customers c ON c.id = m.customer_id
WHERE v.id = m.vendor_id;
--> statement-breakpoint
-- Every other customer becomes a vendor with the same id; a code already used by a vendor gets "-C"
INSERT INTO vendors (id, code, name, contact_person, phone, email, address, city, state, pincode, gst_number,
  vendor_type, credit_terms_days, is_active, notes, created_at, updated_at)
SELECT c.id,
  CASE
    WHEN NOT EXISTS (SELECT 1 FROM vendors v WHERE v.code = c.code) THEN c.code
    WHEN NOT EXISTS (SELECT 1 FROM vendors v WHERE v.code = left(c.code, 48) || '-C')
      AND NOT EXISTS (SELECT 1 FROM customers c2 WHERE c2.code = left(c.code, 48) || '-C') THEN left(c.code, 48) || '-C'
    ELSE left(c.code, 41) || '-' || left(c.id::text, 8)
  END,
  c.name, c.contact_person, c.phone, c.email, c.address, c.city, c.state, c.pincode, c.gst_number,
  'BOTH', c.credit_terms_days, c.is_active, c.notes, c.created_at, c.updated_at
FROM customers c
WHERE NOT EXISTS (SELECT 1 FROM "_party_map" m WHERE m.customer_id = c.id);
--> statement-breakpoint
UPDATE "items" t SET customer_id = m.vendor_id FROM "_party_map" m WHERE t.customer_id = m.customer_id;
--> statement-breakpoint
UPDATE "ppap_documents" t SET customer_id = m.vendor_id FROM "_party_map" m WHERE t.customer_id = m.customer_id;
--> statement-breakpoint
UPDATE "ppap_requirements" t SET customer_id = m.vendor_id FROM "_party_map" m WHERE t.customer_id = m.customer_id;
--> statement-breakpoint
UPDATE "customer_complaints" t SET customer_id = m.vendor_id FROM "_party_map" m WHERE t.customer_id = m.customer_id;
--> statement-breakpoint
UPDATE "quotations" t SET customer_id = m.vendor_id FROM "_party_map" m WHERE t.customer_id = m.customer_id;
--> statement-breakpoint
UPDATE "rfqs" t SET customer_id = m.vendor_id FROM "_party_map" m WHERE t.customer_id = m.customer_id;
--> statement-breakpoint
UPDATE "sales_orders" t SET customer_id = m.vendor_id FROM "_party_map" m WHERE t.customer_id = m.customer_id;
--> statement-breakpoint
UPDATE "item_lots" t SET customer_id = m.vendor_id FROM "_party_map" m WHERE t.customer_id = m.customer_id;
--> statement-breakpoint
UPDATE "item_receipts" t SET customer_id = m.vendor_id FROM "_party_map" m WHERE t.customer_id = m.customer_id;
--> statement-breakpoint
UPDATE "item_stock_ledger" t SET customer_id = m.vendor_id FROM "_party_map" m WHERE t.customer_id = m.customer_id;
--> statement-breakpoint
UPDATE "scrap_sales" t SET customer_id = m.vendor_id FROM "_party_map" m WHERE t.customer_id = m.customer_id;
--> statement-breakpoint
UPDATE "fixture_assets" t SET customer_id = m.vendor_id FROM "_party_map" m WHERE t.customer_id = m.customer_id;
--> statement-breakpoint
UPDATE "customer_returns" t SET customer_id = m.vendor_id FROM "_party_map" m WHERE t.customer_id = m.customer_id;
--> statement-breakpoint
UPDATE "dispatch_notes" t SET customer_id = m.vendor_id FROM "_party_map" m WHERE t.customer_id = m.customer_id;
--> statement-breakpoint
UPDATE "invoices" t SET customer_id = m.vendor_id FROM "_party_map" m WHERE t.customer_id = m.customer_id;
--> statement-breakpoint
UPDATE "credit_notes" t SET customer_id = m.vendor_id FROM "_party_map" m WHERE t.customer_id = m.customer_id;
--> statement-breakpoint
UPDATE "portal_access" t SET customer_id = m.vendor_id FROM "_party_map" m WHERE t.customer_id = m.customer_id;
--> statement-breakpoint
DROP TABLE "_party_map";
--> statement-breakpoint
-- Every customer is in vendors now (same id, or joined by GST); nothing points at the old table any more
DROP TABLE "customers";
--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_customer_id_vendors_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ppap_documents" ADD CONSTRAINT "ppap_documents_customer_id_vendors_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ppap_requirements" ADD CONSTRAINT "ppap_requirements_customer_id_vendors_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "customer_complaints" ADD CONSTRAINT "customer_complaints_customer_id_vendors_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "quotations" ADD CONSTRAINT "quotations_customer_id_vendors_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "rfqs" ADD CONSTRAINT "rfqs_customer_id_vendors_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_customer_id_vendors_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "item_lots" ADD CONSTRAINT "item_lots_customer_id_vendors_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "item_receipts" ADD CONSTRAINT "item_receipts_customer_id_vendors_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "item_stock_ledger" ADD CONSTRAINT "item_stock_ledger_customer_id_vendors_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "scrap_sales" ADD CONSTRAINT "scrap_sales_customer_id_vendors_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "fixture_assets" ADD CONSTRAINT "fixture_assets_customer_id_vendors_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "customer_returns" ADD CONSTRAINT "customer_returns_customer_id_vendors_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "dispatch_notes" ADD CONSTRAINT "dispatch_notes_customer_id_vendors_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_customer_id_vendors_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_customer_id_vendors_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
-- One permission set for the one list: a role that could see / edit / delete customers can now do so for vendors
INSERT INTO "role_permissions" ("role_code", "permission")
SELECT "role_code", 'vendors.' || split_part("permission", '.', 2) FROM "role_permissions"
WHERE "permission" IN ('customers.view', 'customers.edit', 'customers.delete')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
DELETE FROM "role_permissions" WHERE "permission" IN ('customers.view', 'customers.edit', 'customers.delete');
