BEGIN;
CREATE SCHEMA IF NOT EXISTS campus;
REVOKE ALL ON SCHEMA campus FROM PUBLIC;
SET LOCAL search_path TO campus,pg_catalog;
CREATE TABLE IF NOT EXISTS colleges(id TEXT PRIMARY KEY,name TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS buildings(id TEXT PRIMARY KEY,college_id TEXT NOT NULL REFERENCES colleges(id),name TEXT NOT NULL,rowid BIGSERIAL);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS points(id TEXT PRIMARY KEY,building_id TEXT NOT NULL REFERENCES buildings(id),name TEXT NOT NULL,capacity INTEGER NOT NULL CHECK(capacity>0),rowid BIGSERIAL);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS slots(id TEXT PRIMARY KEY,label TEXT NOT NULL,start_min INTEGER NOT NULL,end_min INTEGER NOT NULL,cutoff INTEGER NOT NULL);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS vendors(id TEXT PRIMARY KEY,name TEXT NOT NULL,kind TEXT NOT NULL,location TEXT NOT NULL,route TEXT NOT NULL,capacity INTEGER NOT NULL,staff_count INTEGER NOT NULL DEFAULT 3,parallel_capacity INTEGER NOT NULL DEFAULT 6,packing_min INTEGER NOT NULL DEFAULT 4,paused_until TEXT,pause_reason TEXT,direct_pickup INTEGER NOT NULL DEFAULT 1,rowid BIGSERIAL);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE NOT NULL,pass_hash TEXT NOT NULL,name TEXT NOT NULL,role TEXT NOT NULL,vendor_id TEXT REFERENCES vendors(id),building_id TEXT REFERENCES buildings(id),slot_id TEXT REFERENCES slots(id));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),expires BIGINT NOT NULL);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS passes(user_id TEXT PRIMARY KEY REFERENCES users(id),balance INTEGER NOT NULL CHECK(balance>=0));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS menu(id TEXT PRIMARY KEY,vendor_id TEXT NOT NULL REFERENCES vendors(id),name TEXT NOT NULL,category TEXT NOT NULL,veg INTEGER NOT NULL,price INTEGER NOT NULL CHECK(price>0),stock INTEGER NOT NULL CHECK(stock>=0),prep INTEGER NOT NULL,enabled INTEGER NOT NULL DEFAULT 1,archived INTEGER NOT NULL DEFAULT 0,slots TEXT NOT NULL,image TEXT NOT NULL,rating TEXT NOT NULL,description TEXT NOT NULL,paused_until TEXT,pause_reason TEXT,rowid BIGSERIAL);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS batches(id TEXT PRIMARY KEY,point_id TEXT NOT NULL REFERENCES points(id),slot_id TEXT NOT NULL REFERENCES slots(id),service_date TEXT NOT NULL,partner_id TEXT NOT NULL REFERENCES users(id),departed INTEGER NOT NULL DEFAULT 0,exception TEXT,rowid BIGSERIAL);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY,student_id TEXT NOT NULL REFERENCES users(id),vendor_id TEXT NOT NULL REFERENCES vendors(id),batch_id TEXT NOT NULL REFERENCES batches(id),status INTEGER NOT NULL CHECK(status BETWEEN -1 AND 7),total INTEGER NOT NULL CHECK(total>=0),secret TEXT NOT NULL,request_key TEXT NOT NULL,note TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,payment_method TEXT NOT NULL DEFAULT 'pass',payment_status TEXT NOT NULL DEFAULT 'paid',cancelled_by TEXT,cancel_reason TEXT,refund_at TEXT,payment_ref TEXT,refund_ref TEXT,refund_requested_at TEXT,stock_restored INTEGER NOT NULL DEFAULT 0,stock_restored_qty INTEGER NOT NULL DEFAULT 0,stock_restored_at TEXT,cancel_stage TEXT,UNIQUE(student_id,request_key));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS lines(id TEXT PRIMARY KEY,order_id TEXT NOT NULL REFERENCES orders(id),menu_id TEXT NOT NULL REFERENCES menu(id),name TEXT NOT NULL,price INTEGER NOT NULL,qty INTEGER NOT NULL CHECK(qty>0),prep INTEGER NOT NULL,prep_status INTEGER NOT NULL DEFAULT 0,preparing_qty INTEGER NOT NULL DEFAULT 0,prepared_qty INTEGER NOT NULL DEFAULT 0,packed_qty INTEGER NOT NULL DEFAULT 0);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS packets(code TEXT PRIMARY KEY,line_id TEXT NOT NULL REFERENCES lines(id),verified_at TEXT,verified_by TEXT REFERENCES users(id),packed_at TEXT,packed_by TEXT REFERENCES users(id));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ledger(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),order_id TEXT REFERENCES orders(id),amount INTEGER NOT NULL,balance INTEGER NOT NULL,reason TEXT NOT NULL,at TEXT NOT NULL,UNIQUE(order_id,reason),rowid BIGSERIAL);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY,order_id TEXT NOT NULL REFERENCES orders(id),status INTEGER NOT NULL,at TEXT NOT NULL,actor TEXT REFERENCES users(id),UNIQUE(order_id,status));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS handovers(order_id TEXT PRIMARY KEY REFERENCES orders(id),from_partner TEXT NOT NULL,receiver TEXT NOT NULL REFERENCES users(id),location TEXT NOT NULL,at TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS verifications(order_id TEXT PRIMARY KEY REFERENCES orders(id),actor TEXT NOT NULL REFERENCES users(id),at TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS notifications(id TEXT PRIMARY KEY,student_id TEXT NOT NULL REFERENCES users(id),order_id TEXT NOT NULL REFERENCES orders(id),message TEXT NOT NULL,at TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS tickets(id TEXT PRIMARY KEY,order_id TEXT NOT NULL REFERENCES orders(id),student_id TEXT NOT NULL REFERENCES users(id),message TEXT NOT NULL,created_at TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS guards(id SERIAL PRIMARY KEY,ok INTEGER NOT NULL CHECK(ok=1));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS seed_versions(id TEXT PRIMARY KEY);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS order_batch ON orders(batch_id,status);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS line_order ON lines(order_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS packet_line ON packets(line_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS order_student ON orders(student_id,created_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS order_vendor ON orders(vendor_id,status);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS resolutions(order_id TEXT PRIMARY KEY REFERENCES orders(id),action TEXT NOT NULL,reason TEXT NOT NULL,actor TEXT NOT NULL REFERENCES users(id),at TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS simulated_payments(request_key TEXT PRIMARY KEY,student_id TEXT NOT NULL REFERENCES users(id),status TEXT NOT NULL,payment_ref TEXT NOT NULL,amount INTEGER NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
--> statement-breakpoint
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_ref TEXT;
--> statement-breakpoint
ALTER TABLE orders ADD COLUMN IF NOT EXISTS refund_ref TEXT;
--> statement-breakpoint
ALTER TABLE orders ADD COLUMN IF NOT EXISTS refund_requested_at TEXT;
--> statement-breakpoint
ALTER TABLE orders ADD COLUMN IF NOT EXISTS stock_restored INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE orders ADD COLUMN IF NOT EXISTS stock_restored_qty INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE orders ADD COLUMN IF NOT EXISTS stock_restored_at TEXT;
--> statement-breakpoint
ALTER TABLE orders ADD COLUMN IF NOT EXISTS cancel_stage TEXT;
--> statement-breakpoint
ALTER TABLE lines ADD COLUMN IF NOT EXISTS prep_status INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE lines ADD COLUMN IF NOT EXISTS preparing_qty INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE lines ADD COLUMN IF NOT EXISTS prepared_qty INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE lines ADD COLUMN IF NOT EXISTS packed_qty INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE packets ADD COLUMN IF NOT EXISTS packed_at TEXT;
--> statement-breakpoint
ALTER TABLE packets ADD COLUMN IF NOT EXISTS packed_by TEXT REFERENCES users(id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS stock_changes(id TEXT PRIMARY KEY,menu_id TEXT NOT NULL REFERENCES menu(id),vendor_id TEXT NOT NULL REFERENCES vendors(id),delta INTEGER NOT NULL,reason TEXT NOT NULL,actor TEXT NOT NULL REFERENCES users(id),at TEXT NOT NULL,undone_by TEXT);
--> statement-breakpoint
ALTER TABLE vendors ADD COLUMN IF NOT EXISTS staff_count INTEGER NOT NULL DEFAULT 3;
--> statement-breakpoint
ALTER TABLE vendors ADD COLUMN IF NOT EXISTS parallel_capacity INTEGER NOT NULL DEFAULT 6;
--> statement-breakpoint
ALTER TABLE vendors ADD COLUMN IF NOT EXISTS packing_min INTEGER NOT NULL DEFAULT 4;
--> statement-breakpoint
ALTER TABLE vendors ADD COLUMN IF NOT EXISTS paused_until TEXT;
--> statement-breakpoint
ALTER TABLE vendors ADD COLUMN IF NOT EXISTS pause_reason TEXT;
--> statement-breakpoint
ALTER TABLE vendors ADD COLUMN IF NOT EXISTS direct_pickup INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE menu ADD COLUMN IF NOT EXISTS paused_until TEXT;
--> statement-breakpoint
ALTER TABLE menu ADD COLUMN IF NOT EXISTS pause_reason TEXT;
--> statement-breakpoint
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS rowid BIGSERIAL;
--> statement-breakpoint
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'Other';
--> statement-breakpoint
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'Submitted';
--> statement-breakpoint
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS assigned_to TEXT;
--> statement-breakpoint
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS response TEXT;
--> statement-breakpoint
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS resolution_note TEXT;
--> statement-breakpoint
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS updated_at TEXT;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS delivery_delays(id TEXT PRIMARY KEY,batch_id TEXT NOT NULL REFERENCES batches(id),order_id TEXT,reason TEXT NOT NULL,notes TEXT,previous_eta_min INTEGER,updated_eta_min INTEGER,actor TEXT NOT NULL REFERENCES users(id),active INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL,resolved_at TEXT,resolved_by TEXT);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS uncollected_orders(order_id TEXT PRIMARY KEY REFERENCES orders(id),batch_id TEXT NOT NULL REFERENCES batches(id),student_id TEXT NOT NULL REFERENCES users(id),arrival_at TEXT NOT NULL,wait_minutes INTEGER NOT NULL DEFAULT 10,reminder_sent_at TEXT,unavailable_at TEXT,holding_location TEXT,status TEXT NOT NULL DEFAULT 'waiting',resolved_at TEXT,resolved_by TEXT,resolution_action TEXT,resolution_note TEXT);

COMMIT;
