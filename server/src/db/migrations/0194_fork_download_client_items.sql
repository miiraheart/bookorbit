CREATE TABLE "download_client_items" (
	"download_client_id" integer NOT NULL,
	"client_key" varchar(64) NOT NULL,
	"added_mark" varchar(64),
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "download_client_items_download_client_id_client_key_pk" PRIMARY KEY("download_client_id","client_key"),
	CONSTRAINT "download_client_items_client_key_lower_chk" CHECK ("download_client_items"."client_key" = lower("download_client_items"."client_key"))
);
--> statement-breakpoint
ALTER TABLE "download_client_items" ADD CONSTRAINT "download_client_items_download_client_id_download_clients_id_fk" FOREIGN KEY ("download_client_id") REFERENCES "public"."download_clients"("id") ON DELETE cascade ON UPDATE no action;