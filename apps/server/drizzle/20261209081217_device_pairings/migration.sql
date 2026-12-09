CREATE TABLE "device_pairings" (
	"user_code" varchar(8) PRIMARY KEY NOT NULL,
	"requested_device_name" varchar(100) NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"approved_at" timestamp with time zone
);
