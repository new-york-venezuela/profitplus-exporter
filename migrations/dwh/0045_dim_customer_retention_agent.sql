-- IsRetentionAgent: the customer withholds IVA (contribuyente especial, saCliente.contribu_e).
-- NOT the same as IsSpecialTaxpayer, which mirrors saCliente.contrib (any contribuyente); using it would
-- expect retenciones from customers that never withhold. Spec:
-- docs/superpowers/specs/2026-11-26-cxc-iva-retenciones-design.md
IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('dim.Dim_Customer') AND name = 'IsRetentionAgent')
    ALTER TABLE dim.Dim_Customer ADD IsRetentionAgent bit NOT NULL CONSTRAINT DF_Dim_Customer_IsRetentionAgent DEFAULT 0;
GO

-- Redefinition of dwh.Load_Dim_Customer (previous definition: 0040) adding IsRetentionAgent to the SCD2 diff
-- and the insert.
CREATE OR ALTER PROCEDURE dwh.Load_Dim_Customer
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Watermark binary(8) = (SELECT LastValidador FROM dwh.EtlWatermark WHERE SourceTableName = 'saCliente');
    DECLARE @NewWatermark binary(8);
    DECLARE @Now datetime2(3) = SYSUTCDATETIME();
    DECLARE @RowCount int;
    DECLARE @CutoverDate date = '2026-03-28';

    -- Close out current versions whose source row changed. MatrizCode, SegmentCode and ErpSegmentCode are
    -- intentionally NOT part of this diff (in-place syncs below, see 0030/0031); RegisteredDate,
    -- IsMigrationBatch and VisitFrequency are. VisitIntervalDays is computed from VisitFrequency.
    UPDATE tgt
    SET tgt.ValidTo = @Now, tgt.IsCurrent = 0
    FROM dim.Dim_Customer tgt
    INNER JOIN Ncake_a.dbo.saCliente src ON RTRIM(src.co_cli) COLLATE SQL_Latin1_General_CP1_CI_AS = RTRIM(tgt.CustomerCode)
    OUTER APPLY (
        SELECT CASE WHEN UPPER(LTRIM(RTRIM(src.frecu_vist))) IN ('SEMANAL', 'QUINCENAL', 'MENSUAL')
                    THEN UPPER(LTRIM(RTRIM(src.frecu_vist))) END AS Freq
    ) f
    WHERE tgt.IsCurrent = 1
      AND src.validador > @Watermark
      AND (
            ISNULL(tgt.CustomerName, '') <> ISNULL(src.cli_des, '') COLLATE SQL_Latin1_General_CP1_CI_AS
         OR ISNULL(tgt.TaxId, '') <> ISNULL(src.rif, '') COLLATE SQL_Latin1_General_CP1_CI_AS
         OR ISNULL(tgt.LegalEntityRIF, '') <> ISNULL(src.rif, '') COLLATE SQL_Latin1_General_CP1_CI_AS
         OR ISNULL(tgt.IsSpecialTaxpayer, 0) <> ISNULL(src.contrib, 0)
         OR ISNULL(tgt.IsRetentionAgent, 0) <> ISNULL(src.contribu_e, 0)
         OR ISNULL(tgt.CreditLimit, -1) <> ISNULL(src.mont_cre, -1)
         OR ISNULL(RTRIM(tgt.CreditLimitCurrencyCode), '') <> ISNULL(RTRIM(src.co_mone), '') COLLATE SQL_Latin1_General_CP1_CI_AS
         OR ISNULL(RTRIM(tgt.ZoneCode), '') <> ISNULL(RTRIM(src.co_zon), '') COLLATE SQL_Latin1_General_CP1_CI_AS
         OR ISNULL(RTRIM(tgt.DefaultSalesRepCode), '') <> ISNULL(RTRIM(src.co_ven), '') COLLATE SQL_Latin1_General_CP1_CI_AS
         OR ISNULL(tgt.IsLegalEntity, 0) <> ISNULL(src.juridico, 0)
         OR ISNULL(tgt.IsInactive, 0) <> ISNULL(src.inactivo, 0)
         OR ISNULL(tgt.RegisteredDate, '19000101') <> ISNULL(CAST(src.fecha_reg AS date), '19000101')
         OR tgt.IsMigrationBatch <> CASE WHEN CAST(src.fecha_reg AS date) = @CutoverDate THEN 1 ELSE 0 END
         OR ISNULL(tgt.VisitFrequency, '') <> ISNULL(f.Freq, '') COLLATE SQL_Latin1_General_CP1_CI_AS
      );

    -- Insert new versions: brand-new customers, and customers just closed out above.
    INSERT INTO dim.Dim_Customer (
        CustomerCode, CustomerName, TaxId, LegalEntityRIF, IsSpecialTaxpayer, IsRetentionAgent, CreditLimit, CreditLimitCurrencyCode,
        ZoneCode, SegmentCode, ErpSegmentCode, DefaultSalesRepCode, IsLegalEntity, IsInactive, MatrizCode,
        RegisteredDate, IsMigrationBatch, VisitFrequency, ValidFrom, ValidTo, IsCurrent
    )
    SELECT
        RTRIM(src.co_cli), src.cli_des, src.rif, src.rif, ISNULL(src.contrib, 0), ISNULL(src.contribu_e, 0), src.mont_cre, src.co_mone,
        src.co_zon, seg.seg_des, RTRIM(src.co_seg), src.co_ven, ISNULL(src.juridico, 0), ISNULL(src.inactivo, 0),
        NULLIF(RTRIM(src.matriz), ''),
        CAST(src.fecha_reg AS date), CASE WHEN CAST(src.fecha_reg AS date) = @CutoverDate THEN 1 ELSE 0 END, f.Freq,
        @Now, NULL, 1
    FROM Ncake_a.dbo.saCliente src
    LEFT JOIN Ncake_a.dbo.saSegmento seg ON RTRIM(seg.co_seg) COLLATE SQL_Latin1_General_CP1_CI_AS = RTRIM(src.co_seg) COLLATE SQL_Latin1_General_CP1_CI_AS
    OUTER APPLY (
        SELECT CASE WHEN UPPER(LTRIM(RTRIM(src.frecu_vist))) IN ('SEMANAL', 'QUINCENAL', 'MENSUAL')
                    THEN UPPER(LTRIM(RTRIM(src.frecu_vist))) END AS Freq
    ) f
    WHERE src.validador > @Watermark
      AND NOT EXISTS (
          SELECT 1 FROM dim.Dim_Customer tgt
          WHERE RTRIM(tgt.CustomerCode) = RTRIM(src.co_cli) COLLATE SQL_Latin1_General_CP1_CI_AS AND tgt.IsCurrent = 1
      );

    -- Keep MatrizCode in sync in place, unconditionally, every run -- see 0030.
    UPDATE tgt
    SET tgt.MatrizCode = NULLIF(RTRIM(src.matriz), '')
    FROM dim.Dim_Customer tgt
    INNER JOIN Ncake_a.dbo.saCliente src ON RTRIM(src.co_cli) COLLATE SQL_Latin1_General_CP1_CI_AS = RTRIM(tgt.CustomerCode)
    WHERE tgt.IsCurrent = 1
      AND ISNULL(RTRIM(tgt.MatrizCode), '') <> ISNULL(RTRIM(src.matriz), '') COLLATE SQL_Latin1_General_CP1_CI_AS;

    -- Keep ErpSegmentCode in sync in place (same treatment as SegmentCode, which holds the resolved name).
    UPDATE tgt
    SET tgt.ErpSegmentCode = RTRIM(src.co_seg)
    FROM dim.Dim_Customer tgt
    INNER JOIN Ncake_a.dbo.saCliente src ON RTRIM(src.co_cli) COLLATE SQL_Latin1_General_CP1_CI_AS = RTRIM(tgt.CustomerCode)
    WHERE tgt.IsCurrent = 1
      AND ISNULL(RTRIM(tgt.ErpSegmentCode), '') <> ISNULL(RTRIM(src.co_seg), '') COLLATE SQL_Latin1_General_CP1_CI_AS;

    -- Keep SegmentCode (resolved name) in sync in place, unconditionally, every run -- see 0031.
    UPDATE tgt
    SET tgt.SegmentCode = seg.seg_des
    FROM dim.Dim_Customer tgt
    INNER JOIN Ncake_a.dbo.saCliente src ON RTRIM(src.co_cli) COLLATE SQL_Latin1_General_CP1_CI_AS = RTRIM(tgt.CustomerCode)
    LEFT JOIN Ncake_a.dbo.saSegmento seg ON RTRIM(seg.co_seg) COLLATE SQL_Latin1_General_CP1_CI_AS = RTRIM(src.co_seg) COLLATE SQL_Latin1_General_CP1_CI_AS
    WHERE tgt.IsCurrent = 1
      AND ISNULL(RTRIM(tgt.SegmentCode), '') <> ISNULL(RTRIM(seg.seg_des), '') COLLATE SQL_Latin1_General_CP1_CI_AS;

    SET @RowCount = @@ROWCOUNT;
    SELECT @NewWatermark = ISNULL(MAX(validador), @Watermark) FROM Ncake_a.dbo.saCliente;

    UPDATE dwh.EtlWatermark
    SET LastValidador = @NewWatermark, LastRunAtUtc = SYSUTCDATETIME(), LastRowsProcessed = @RowCount
    WHERE SourceTableName = 'saCliente';
END
GO

-- One-time backfill, same treatment as 0040: the attribute is customer-level, so apply today's ERP value
-- uniformly across all versions (current and historical) without minting new SCD2 versions.
UPDATE tgt
SET tgt.IsRetentionAgent = ISNULL(src.contribu_e, 0)
FROM dim.Dim_Customer tgt
INNER JOIN Ncake_a.dbo.saCliente src ON RTRIM(src.co_cli) COLLATE SQL_Latin1_General_CP1_CI_AS = RTRIM(tgt.CustomerCode)
WHERE tgt.IsRetentionAgent <> ISNULL(src.contribu_e, 0);
GO
