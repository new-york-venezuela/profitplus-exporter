-- fact.Fact_Invoice_Retention: one row per non-voided FACT of a retention agent (Dim_Customer.IsRetentionAgent),
-- open or closed. Holds the subtotal / IVA split, the expected retención (75% of IVA) and what has been
-- registered so far (from fact.Fact_Collections.RetentionIVAAmount, dated by the cobro's DateKey), so retención
-- timeliness (deadline = end of the invoice's month) can be measured for paid invoices too.
-- Spec: docs/superpowers/specs/2026-11-26-cxc-iva-retenciones-design.md
IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'Fact_Invoice_Retention' AND schema_id = SCHEMA_ID('fact'))
BEGIN
    CREATE TABLE fact.Fact_Invoice_Retention (
        FactInvoiceRetentionKey bigint IDENTITY(1,1) NOT NULL PRIMARY KEY,
        InvoiceNumber           char(20)       NOT NULL,
        CustomerKey             int            NOT NULL,
        InvoiceDateKey          int            NOT NULL,
        Subtotal                decimal(18,2)  NOT NULL,
        VatAmount               decimal(18,2)  NOT NULL,
        ExpectedRetention       decimal(18,2)  NOT NULL,
        RetentionReceived       decimal(18,2)  NOT NULL,
        FirstRetentionDateKey   int            NULL,
        LastRetentionDateKey    int            NULL,
        DeadlineDateKey         int            NOT NULL,
        LoadedAtUtc             datetime2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        CONSTRAINT UQ_Fact_Invoice_Retention_Invoice UNIQUE (InvoiceNumber),
        CONSTRAINT FK_Fact_Invoice_Retention_Dim_Customer FOREIGN KEY (CustomerKey) REFERENCES dim.Dim_Customer(CustomerKey)
    );
    CREATE INDEX IX_Fact_Invoice_Retention_InvoiceDateKey ON fact.Fact_Invoice_Retention (InvoiceDateKey);
    CREATE INDEX IX_Fact_Invoice_Retention_CustomerKey ON fact.Fact_Invoice_Retention (CustomerKey);
END
GO

-- Full idempotent refresh on every run (no watermark): a retención is registered long after its invoice, so a
-- watermark on the invoice would miss it, and the volume is small. 0.75 mirrors RETENTION_RATE in
-- lib/cxc/retentions.ts and the snapshot (0047).
CREATE OR ALTER PROCEDURE dwh.Load_Fact_Invoice_Retention
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @FactTypeKey int = (
        SELECT TOP 1 DocumentTypeKey FROM dim.Dim_DocumentType WHERE RTRIM(DocumentTypeCode) = 'FACT'
    );

    ;WITH Ret AS (
        SELECT RTRIM(fc.InvoiceNumber) AS InvoiceNumber,
               SUM(fc.RetentionIVAAmount) AS Received,
               MIN(CASE WHEN fc.RetentionIVAAmount > 0 THEN fc.DateKey END) AS FirstDateKey,
               MAX(CASE WHEN fc.RetentionIVAAmount > 0 THEN fc.DateKey END) AS LastDateKey
        FROM fact.Fact_Collections fc
        WHERE fc.IsVoided = 0 AND fc.InvoiceDocumentTypeKey = @FactTypeKey AND fc.InvoiceNumber IS NOT NULL
        GROUP BY RTRIM(fc.InvoiceNumber)
    )
    MERGE fact.Fact_Invoice_Retention AS tgt
    USING (
        SELECT
            RTRIM(d.nro_doc) COLLATE SQL_Latin1_General_CP1_CI_AS AS InvoiceNumber,
            cust.CustomerKey,
            CONVERT(int, FORMAT(d.fec_emis, 'yyyyMMdd')) AS InvoiceDateKey,
            CAST(d.total_neto - d.monto_imp AS decimal(18,2)) AS Subtotal,
            CAST(d.monto_imp AS decimal(18,2)) AS VatAmount,
            CAST(ROUND(d.monto_imp * 0.75, 2) AS decimal(18,2)) AS ExpectedRetention,
            CAST(ISNULL(r.Received, 0) AS decimal(18,2)) AS RetentionReceived,
            r.FirstDateKey, r.LastDateKey,
            CONVERT(int, FORMAT(EOMONTH(d.fec_emis), 'yyyyMMdd')) AS DeadlineDateKey
        FROM Ncake_a.dbo.saDocumentoVenta d
        INNER JOIN dim.Dim_Customer cust
            ON RTRIM(cust.CustomerCode) = RTRIM(d.co_cli) COLLATE SQL_Latin1_General_CP1_CI_AS
           AND cust.IsCurrent = 1 AND cust.IsRetentionAgent = 1
        LEFT JOIN Ret r ON r.InvoiceNumber = RTRIM(d.nro_doc) COLLATE SQL_Latin1_General_CP1_CI_AS
        WHERE RTRIM(d.co_tipo_doc) = 'FACT' AND ISNULL(d.anulado, 0) = 0
    ) AS src
        ON tgt.InvoiceNumber = src.InvoiceNumber
    WHEN MATCHED THEN UPDATE SET
        tgt.CustomerKey = src.CustomerKey,
        tgt.InvoiceDateKey = src.InvoiceDateKey,
        tgt.Subtotal = src.Subtotal,
        tgt.VatAmount = src.VatAmount,
        tgt.ExpectedRetention = src.ExpectedRetention,
        tgt.RetentionReceived = src.RetentionReceived,
        tgt.FirstRetentionDateKey = src.FirstDateKey,
        tgt.LastRetentionDateKey = src.LastDateKey,
        tgt.DeadlineDateKey = src.DeadlineDateKey,
        tgt.LoadedAtUtc = SYSUTCDATETIME()
    WHEN NOT MATCHED BY TARGET THEN INSERT (
        InvoiceNumber, CustomerKey, InvoiceDateKey, Subtotal, VatAmount, ExpectedRetention, RetentionReceived,
        FirstRetentionDateKey, LastRetentionDateKey, DeadlineDateKey
    ) VALUES (
        src.InvoiceNumber, src.CustomerKey, src.InvoiceDateKey, src.Subtotal, src.VatAmount, src.ExpectedRetention,
        src.RetentionReceived, src.FirstDateKey, src.LastDateKey, src.DeadlineDateKey
    )
    WHEN NOT MATCHED BY SOURCE THEN DELETE;
END
GO
