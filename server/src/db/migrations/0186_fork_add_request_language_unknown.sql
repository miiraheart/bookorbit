ALTER TABLE "book_requests" ADD COLUMN IF NOT EXISTS "language_unknown" boolean DEFAULT false NOT NULL;
