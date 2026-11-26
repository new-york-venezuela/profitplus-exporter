-- Point-in-time subtotal / IVA / retención columns on the AR snapshot (spec:
-- docs/superpowers/specs/2026-11-26-cxc-iva-retenciones-design.md). Snapshots taken before this migration keep
-- NULL in all four columns; the UI shows "Sin datos" for them, never 0.
IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('fact.Fact_AR_Snapshot') AND name = 'Subtotal')
    ALTER TABLE fact.Fact_AR_Snapshot ADD
        Subtotal          decimal(18,2) NULL,
        VatAmount         decimal(18,2) NULL,
        ExpectedRetention decimal(18,2) NULL,
        RetentionReceived decimal(18,2) NULL;
GO

-- Document issue date (needed to measure how many monthly VAT declarations late a pending retención is).
IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('fact.Fact_AR_Snapshot') AND name = 'InvoiceDate')
    ALTER TABLE fact.Fact_AR_Snapshot ADD InvoiceDate date NULL;
GO

-- Redefinition of dwh.Snapshot_Fact_AR (previous definition: 0012).
CREATE OR ALTER PROCEDURE dwh.Snapshot_Fact_AR
    @SnapshotDate date = NULL
AS
BEGIN
    SET NOCOUNT ON;
    IF @SnapshotDate IS NULL SET @SnapshotDate = CAST(SYSUTCDATETIME() AS date);
    DECLARE @SnapshotDateKey int = CONVERT(int, FORMAT(@SnapshotDate, 'yyyyMMdd'));

    IF NOT EXISTS (SELECT 1 FROM dim.Dim_Date WHERE DateKey = @SnapshotDateKey)
    BEGIN
        -- RAISERROR's %s substitution requires a character-typed argument (and only a
        -- variable or literal, not an inline function call); a `date`-typed argument fails
        -- at runtime with "Cannot specify date data type (parameter 4) as a substitution
        -- parameter." (error 2748). Convert to varchar into a local variable first —
        -- transcription fix to the brief's SQL, not a design change.
        DECLARE @SnapshotDateStr varchar(10) = CONVERT(varchar(10), @SnapshotDate, 120);
        RAISERROR('Snapshot date %s (key %d) is outside the Dim_Date calendar range. Extend Dim_Date before snapshotting.', 16, 1, @SnapshotDateStr, @SnapshotDateKey);
        RETURN;
    END

    DELETE FROM fact.Fact_AR_Snapshot WHERE SnapshotDateKey = @SnapshotDateKey;

    -- This is a periodic snapshot fact: no watermark/incremental logic by design.
    -- Every snapshot run captures a complete point-in-time picture of open AR.
    -- saDocumentoVenta is a flat header-level table in Ncake_a (a different database/collation
    -- than this DWH), so the three dim.* joins below need COLLATE on the ERP side to avoid a
    -- collation conflict — same standing pattern as every other cross-database join in this DWH
    -- (see 0009_fact_sales.sql, 0010_fact_returns.sql, 0011_fact_collections.sql).
    INSERT INTO fact.Fact_AR_Snapshot (
        SnapshotDateKey, CustomerKey, DocumentTypeKey, InvoiceNumber, CurrencyKey,
        OutstandingBalance, DocumentExchangeRate, DueDate, DaysPastDue, AgingBucket, IsCreditNote,
        Subtotal, VatAmount, ExpectedRetention, RetentionReceived, InvoiceDate
    )
    SELECT
        @SnapshotDateKey,
        cust.CustomerKey,
        dt.DocumentTypeKey,
        RTRIM(d.nro_doc),
        cur.CurrencyKey,
        d.saldo,
        d.tasa,
        CAST(d.fec_venc AS date),
        DATEDIFF(day, d.fec_venc, @SnapshotDate),
        CASE
            WHEN RTRIM(d.co_tipo_doc) IN ('N/CR', 'NCR') THEN 'N/A'
            WHEN DATEDIFF(day, d.fec_venc, @SnapshotDate) <= 0 THEN 'Current'
            WHEN DATEDIFF(day, d.fec_venc, @SnapshotDate) BETWEEN 1 AND 30 THEN '1-30'
            WHEN DATEDIFF(day, d.fec_venc, @SnapshotDate) BETWEEN 31 AND 60 THEN '31-60'
            WHEN DATEDIFF(day, d.fec_venc, @SnapshotDate) BETWEEN 61 AND 90 THEN '61-90'
            ELSE '>90'
        END,
        CASE WHEN RTRIM(d.co_tipo_doc) IN ('N/CR', 'NCR') THEN 1 ELSE 0 END,
        -- Subtotal / IVA: FACT rows of every customer. Retención columns: FACT rows of retention agents only
        -- (NULL = not applicable, never 0). 0.75 mirrors RETENTION_RATE in lib/cxc/retentions.ts and
        -- 0046; received retención is read live from saCobroDocReng so it is consistent with d.saldo.
        CASE WHEN RTRIM(d.co_tipo_doc) = 'FACT' THEN CAST(d.total_neto - d.monto_imp AS decimal(18,2)) END,
        CASE WHEN RTRIM(d.co_tipo_doc) = 'FACT' THEN CAST(d.monto_imp AS decimal(18,2)) END,
        CASE WHEN RTRIM(d.co_tipo_doc) = 'FACT' AND cust.IsRetentionAgent = 1
             THEN CAST(ROUND(d.monto_imp * 0.75, 2) AS decimal(18,2)) END,
        CASE WHEN RTRIM(d.co_tipo_doc) = 'FACT' AND cust.IsRetentionAgent = 1
             THEN CAST(ISNULL(ret.Received, 0) AS decimal(18,2)) END,
        CAST(d.fec_emis AS date)
    FROM Ncake_a.dbo.saDocumentoVenta d
    INNER JOIN dim.Dim_Customer cust ON RTRIM(cust.CustomerCode) = RTRIM(d.co_cli) COLLATE SQL_Latin1_General_CP1_CI_AS AND cust.IsCurrent = 1
    LEFT JOIN dim.Dim_DocumentType dt ON RTRIM(dt.DocumentTypeCode) = RTRIM(d.co_tipo_doc) COLLATE SQL_Latin1_General_CP1_CI_AS
    OUTER APPLY (
        -- Read the cobros live from the ERP (same moment as d.saldo), not from fact.Fact_Collections, which is
        -- only as fresh as the last incremental load: a cobro posted since then already dropped saldo.
        SELECT SUM(x.monto_retencion_iva) AS Received
        FROM Ncake_a.dbo.saCobroDocReng x
        INNER JOIN Ncake_a.dbo.saCobro cb ON cb.cob_num = x.cob_num AND ISNULL(cb.anulado, 0) = 0
        WHERE RTRIM(x.co_tipo_doc) = 'FACT' AND RTRIM(x.nro_doc) = RTRIM(d.nro_doc)
          AND cust.IsRetentionAgent = 1
    ) ret
    LEFT JOIN dim.Dim_Currency cur ON RTRIM(cur.CurrencyCode) = RTRIM(d.co_mone) COLLATE SQL_Latin1_General_CP1_CI_AS
    WHERE ISNULL(d.anulado, 0) = 0 AND d.saldo <> 0;
END
