-- Invariants Prisma cannot express. See docs/adr ADR-004.

-- Money and enum-like checks
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_amount_positive" CHECK ("amountMinor" > 0);
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_direction_chk" CHECK ("direction" IN ('D','C'));
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_user_side_non_negative"
  CHECK ("walletId" IS NULL OR "balanceMinor" >= 0);
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_wallet_type_chk"
  CHECK (("walletId" IS NULL) = ("type" IN ('PLATFORM_CASH','ADVERTISING_SPEND','NETWORK_RECEIVABLE','FEES_REVENUE','ADJUSTMENTS')));
-- platform accounts are unique per org/type/currency even though walletId is NULL
CREATE UNIQUE INDEX "ledger_accounts_platform_unique" ON "ledger_accounts" ("organizationId", "type", "currency") WHERE "walletId" IS NULL;

ALTER TABLE "deposits" ADD CONSTRAINT "deposits_amount_positive" CHECK ("amountMinor" > 0);
ALTER TABLE "withdrawals" ADD CONSTRAINT "withdrawals_amount_positive" CHECK ("amountMinor" > 0 AND "feeMinor" >= 0);
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_amount_positive" CHECK ("amountMinor" > 0);
ALTER TABLE "financial_adjustments" ADD CONSTRAINT "adjustments_amount_nonzero" CHECK ("amountMinor" <> 0);
ALTER TABLE "campaign_budgets" ADD CONSTRAINT "campaign_budgets_amounts_chk" CHECK (
  "totalBudgetMinor" > 0
  AND ("dailyBudgetMinor" IS NULL OR ("dailyBudgetMinor" > 0 AND "dailyBudgetMinor" <= "totalBudgetMinor"))
  AND ("maxSpendMinor" IS NULL OR "maxSpendMinor" > 0)
  AND "reservedMinor" >= 0 AND "spentMinor" >= 0 AND "releasedMinor" >= 0
);
ALTER TABLE "conversions" ADD CONSTRAINT "conversions_amounts_chk" CHECK ("payoutMinor" >= 0 AND "revenueMinor" >= 0);
ALTER TABLE "offers" ADD CONSTRAINT "offers_revshare_bp_chk" CHECK ("revSharePercentBp" IS NULL OR ("revSharePercentBp" >= 0 AND "revSharePercentBp" <= 10000));
ALTER TABLE "funnel_stages" ADD CONSTRAINT "funnel_stages_position_chk" CHECK ("position" BETWEEN 1 AND 5);
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_dates_chk" CHECK ("endAt" IS NULL OR "startAt" IS NULL OR "endAt" > "startAt");

-- Entries must match their account's currency
CREATE FUNCTION vyra_entry_currency_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "ledger_accounts" a WHERE a."id" = NEW."accountId" AND a."currency" = NEW."currency") THEN
    RAISE EXCEPTION 'LEDGER_CURRENCY_MISMATCH: entry % currency % does not match account', NEW."id", NEW."currency";
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ledger_entries_currency BEFORE INSERT ON "ledger_entries"
  FOR EACH ROW EXECUTE FUNCTION vyra_entry_currency_check();

-- Immutability: ledger entries can never change or disappear
CREATE FUNCTION vyra_forbid_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'IMMUTABLE_RECORD: % on % is not allowed', TG_OP, TG_TABLE_NAME;
END $$;
CREATE TRIGGER ledger_entries_immutable BEFORE UPDATE OR DELETE ON "ledger_entries"
  FOR EACH ROW EXECUTE FUNCTION vyra_forbid_mutation();
CREATE TRIGGER audit_logs_immutable BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION vyra_forbid_mutation();

-- Ledger transactions: only status POSTED -> REVERSED may change; nothing else, never deleted
CREATE FUNCTION vyra_ledger_tx_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'IMMUTABLE_RECORD: DELETE on ledger_transactions is not allowed';
  END IF;
  IF (to_jsonb(NEW) - 'status') <> (to_jsonb(OLD) - 'status')
     OR NOT (OLD."status" = 'POSTED' AND NEW."status" = 'REVERSED') THEN
    RAISE EXCEPTION 'IMMUTABLE_RECORD: ledger transaction % may only move POSTED -> REVERSED', OLD."id";
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ledger_transactions_guard BEFORE UPDATE OR DELETE ON "ledger_transactions"
  FOR EACH ROW EXECUTE FUNCTION vyra_ledger_tx_guard();

-- Double entry: at commit, every transaction must have >= 2 entries and balance per currency
CREATE FUNCTION vyra_ledger_balance_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  n int;
  bad record;
BEGIN
  SELECT count(*) INTO n FROM "ledger_entries" WHERE "transactionId" = NEW."transactionId";
  IF n < 2 THEN
    RAISE EXCEPTION 'LEDGER_UNBALANCED: transaction % has % entries', NEW."transactionId", n;
  END IF;
  SELECT "currency",
         sum(CASE WHEN "direction" = 'D' THEN "amountMinor" ELSE 0 END) AS d,
         sum(CASE WHEN "direction" = 'C' THEN "amountMinor" ELSE 0 END) AS c
    INTO bad
    FROM "ledger_entries" WHERE "transactionId" = NEW."transactionId"
    GROUP BY "currency"
    HAVING sum(CASE WHEN "direction" = 'D' THEN "amountMinor" ELSE -"amountMinor" END) <> 0
    LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'LEDGER_UNBALANCED: transaction % currency % debits % credits %', NEW."transactionId", bad."currency", bad.d, bad.c;
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER ledger_entries_balanced AFTER INSERT ON "ledger_entries"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION vyra_ledger_balance_check();

-- Cached balance must always equal the sum of entries (checked at commit)
CREATE FUNCTION vyra_account_balance_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  acc record;
  computed bigint;
BEGIN
  SELECT * INTO acc FROM "ledger_accounts" WHERE "id" = NEW."accountId";
  SELECT COALESCE(sum(CASE WHEN ("direction" = 'D') = acc."debitNormal" THEN "amountMinor" ELSE -"amountMinor" END), 0)
    INTO computed FROM "ledger_entries" WHERE "accountId" = NEW."accountId";
  IF computed <> acc."balanceMinor" THEN
    RAISE EXCEPTION 'LEDGER_BALANCE_DRIFT: account % cached % computed %', acc."id", acc."balanceMinor", computed;
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER ledger_entries_account_balance AFTER INSERT ON "ledger_entries"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION vyra_account_balance_check();

-- Analytics-friendly partial indexes
CREATE INDEX "campaigns_active_idx" ON "campaigns" ("organizationId") WHERE "status" = 'ACTIVE';
CREATE INDEX "withdrawals_open_idx" ON "withdrawals" ("organizationId", "createdAt") WHERE "status" IN ('REQUESTED','UNDER_REVIEW','APPROVED','PROCESSING');
