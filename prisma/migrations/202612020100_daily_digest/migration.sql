-- Resumo diário por e-mail (aditivo; desligado por padrão).
ALTER TABLE "AppSettings" ADD COLUMN IF NOT EXISTS "digestEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "AppSettings" ADD COLUMN IF NOT EXISTS "digestEmail" TEXT;
ALTER TABLE "AppSettings" ADD COLUMN IF NOT EXISTS "digestLastSentOn" TEXT;
