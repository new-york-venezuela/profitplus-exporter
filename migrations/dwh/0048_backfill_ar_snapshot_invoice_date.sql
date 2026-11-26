-- Snapshots taken before 0047 have InvoiceDate NULL. AR balances are now valued at each document's OWN invoice-date
-- rate (arInvoiceRateJoin), so those rows would read "Sin datos" in USD. InvoiceDate never changes for a document, so
-- it is backfilled from the ERP issue date (fec_emis). Idempotent: only rows still NULL are touched. A document
-- that no longer exists in the ERP stays NULL ("Sin datos").
UPDATE a
SET a.InvoiceDate = CAST(src.fec_emis AS date)
FROM fact.Fact_AR_Snapshot a
LEFT JOIN dim.Dim_DocumentType dt ON dt.DocumentTypeKey = a.DocumentTypeKey
CROSS APPLY (
    SELECT TOP 1 d.fec_emis
    FROM Ncake_a.dbo.saDocumentoVenta d
    WHERE RTRIM(d.nro_doc) COLLATE SQL_Latin1_General_CP1_CI_AS = RTRIM(a.InvoiceNumber)
      AND (dt.DocumentTypeCode IS NULL
           OR RTRIM(d.co_tipo_doc) COLLATE SQL_Latin1_General_CP1_CI_AS = RTRIM(dt.DocumentTypeCode))
    ORDER BY d.fec_emis
) src
WHERE a.InvoiceDate IS NULL;
GO
