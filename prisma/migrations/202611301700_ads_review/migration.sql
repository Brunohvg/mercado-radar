CREATE TABLE "AdsPortfolioReview" (
  "accountId" TEXT PRIMARY KEY REFERENCES "MercadoLivreAccount"("id") ON DELETE CASCADE,
  "checkedAt" TIMESTAMP(3) NOT NULL,
  "payload" JSONB NOT NULL
);
