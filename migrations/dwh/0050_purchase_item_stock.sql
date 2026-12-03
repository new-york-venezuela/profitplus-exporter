-- Inventario de los insumos de Precios de insumos: fact.Fact_PurchaseItemStock (stock actual de los códigos mapeados en los
-- almacenes 14 = Materia Prima y 10 = Empaque, en la unidad principal de cada artículo) y la versión de
-- dwh.Load_Fact_PurchasePrice que lo refresca junto con fact.Fact_PurchasePrice (mismo bloque CORE que 0049).
-- Cambiar la lista de almacenes = nueva migración. Spec: docs/superpowers/specs/2026-12-03-purchase-prices-dwh-design.md
-- Inventory of each item in the raw-material (14) and packaging (10) warehouses, in the article's own principal unit
-- (the unit the ERP stores stock in, saArtUnidad.uni_principal = 1). Full refresh together with Fact_PurchasePrice.
IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'Fact_PurchaseItemStock' AND schema_id = SCHEMA_ID('fact'))
BEGIN
    CREATE TABLE fact.Fact_PurchaseItemStock (
        ItemKey       int            NOT NULL,
        ProductCode   char(30)       NOT NULL,
        WarehouseCode varchar(6)     NOT NULL,
        WarehouseName varchar(60)    NOT NULL,
        UnitCode      varchar(6)     NOT NULL,
        Stock         decimal(18,5)  NOT NULL,
        LoadedAtUtc   datetime2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        CONSTRAINT PK_Fact_PurchaseItemStock PRIMARY KEY (ItemKey, ProductCode, WarehouseCode),
        CONSTRAINT FK_Fact_PurchaseItemStock_Item FOREIGN KEY (ItemKey) REFERENCES dim.Dim_PurchaseItem(ItemKey) ON DELETE CASCADE
    );
END
GO

-- Full idempotent refresh (no watermark). The block between the CORE markers is executed verbatim by the parity
-- test against temp-table copies of the dim/fact tables, so keep every table it reads schema-qualified as below.
CREATE OR ALTER PROCEDURE dwh.Load_Fact_PurchasePrice
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRANSACTION;
    DELETE FROM fact.Fact_PurchasePrice;
    DELETE FROM fact.Fact_PurchaseItemStock;

    -- BEGIN CORE
    ;WITH Lines AS (
        SELECT it.ItemKey, it.Unidad, a.ProductCode,
               RTRIM(r.doc_num) AS InvoiceNumber, r.reng_num AS LineNumber, RTRIM(r.co_uni) AS UnitCode,
               RTRIM(f.co_mone) AS CoMone, CONVERT(int, CONVERT(char(8), f.fec_emis, 112)) AS DateKey, CAST(f.fec_emis AS date) AS EmisDate,
               r.cost_unit, r.cost_unit_om, r.total_art AS Quantity, sup.SupplierKey
        FROM dim.Dim_PurchaseItem it
        INNER JOIN dim.Dim_PurchaseItemArticle a ON a.ItemKey = it.ItemKey
        INNER JOIN Ncake_a.dbo.saFacturaCompraReng r
            ON RTRIM(r.co_art) COLLATE SQL_Latin1_General_CP1_CI_AS = RTRIM(a.ProductCode)
        INNER JOIN Ncake_a.dbo.saFacturaCompra f ON f.doc_num = r.doc_num
        LEFT JOIN dim.Dim_Supplier sup
            ON RTRIM(sup.SupplierCode) = RTRIM(f.co_prov) COLLATE SQL_Latin1_General_CP1_CI_AS
        WHERE it.PrecioFijoUsd IS NULL AND ISNULL(f.anulado, 0) = 0
    ),
    Priced AS (
        SELECT l.*,
               CASE
                   WHEN l.UnitCode COLLATE Latin1_General_100_BIN2 <> l.Unidad COLLATE Latin1_General_100_BIN2 THEN NULL
                   WHEN l.CoMone = 'BS' THEN NULL
                   WHEN l.CoMone IN ('USD', 'US$') THEN CASE WHEN l.cost_unit_om > 0 THEN l.cost_unit_om END
                   WHEN rt.RateSell > 0 THEN CAST(l.cost_unit / rt.RateSell AS decimal(28,10))
               END AS PriceUsd,
               CASE
                   WHEN l.UnitCode COLLATE Latin1_General_100_BIN2 <> l.Unidad COLLATE Latin1_General_100_BIN2 THEN 'unidad'
                   WHEN l.CoMone = 'BS' THEN 'moneda'
               END AS BaseReason
        FROM Lines l
        OUTER APPLY (
            SELECT TOP 1 tx.tasa_v AS RateSell
            FROM Ncake_a.dbo.saTasa tx
            WHERE RTRIM(tx.co_mone) IN ('USD', 'US$') AND CAST(tx.fecha AS date) <= l.EmisDate
            ORDER BY tx.fecha DESC
        ) rt
    ),
    Valid AS (
        SELECT p.*,
               PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY p.PriceUsd) OVER (PARTITION BY p.ItemKey) AS Med,
               COUNT(*) OVER (PARTITION BY p.ItemKey) AS N
        FROM Priced p
        WHERE p.BaseReason IS NULL AND p.PriceUsd IS NOT NULL AND p.PriceUsd * p.Quantity >= 0.25
    )
    INSERT INTO fact.Fact_PurchasePrice
        (ItemKey, DateKey, SupplierKey, InvoiceNumber, LineNumber, ProductCode, Quantity, UnitCode, PriceUsd, DiscardReason)
    SELECT v.ItemKey, v.DateKey, v.SupplierKey, v.InvoiceNumber, v.LineNumber, v.ProductCode, v.Quantity, v.UnitCode, v.PriceUsd,
           CASE WHEN v.N >= 3 AND (v.PriceUsd > v.Med * 5 OR v.PriceUsd < v.Med / 5) THEN 'atipica' END
    FROM Valid v
    UNION ALL
    SELECT p.ItemKey, p.DateKey, p.SupplierKey, p.InvoiceNumber, p.LineNumber, p.ProductCode, p.Quantity, p.UnitCode, p.PriceUsd,
           COALESCE(p.BaseReason, CASE WHEN p.PriceUsd IS NULL THEN 'sin_tasa' ELSE 'atipica' END)
    FROM Priced p
    WHERE p.BaseReason IS NOT NULL OR p.PriceUsd IS NULL OR p.PriceUsd * p.Quantity < 0.25;
    -- END CORE

    -- BEGIN STOCK
    -- Warehouses counted as inventory: 14 = Materia Prima (Deposito Urbina), 10 = Material Empaque Palo Verde.
    -- Changing the list means a new migration.
    INSERT INTO fact.Fact_PurchaseItemStock (ItemKey, ProductCode, WarehouseCode, WarehouseName, UnitCode, Stock)
    SELECT a.ItemKey, a.ProductCode, RTRIM(s.co_alma), ISNULL(RTRIM(w.des_alma), RTRIM(s.co_alma)),
           ISNULL((SELECT TOP 1 RTRIM(au.co_uni) FROM Ncake_a.dbo.saArtUnidad au
                   WHERE RTRIM(au.co_art) = RTRIM(s.co_art) AND au.uni_principal = 1), ''),
           s.stock
    FROM dim.Dim_PurchaseItem it
    INNER JOIN dim.Dim_PurchaseItemArticle a ON a.ItemKey = it.ItemKey
    INNER JOIN Ncake_a.dbo.saStockAlmacen s ON RTRIM(s.co_art) COLLATE SQL_Latin1_General_CP1_CI_AS = RTRIM(a.ProductCode)
    LEFT JOIN Ncake_a.dbo.saAlmacen w ON RTRIM(w.co_alma) = RTRIM(s.co_alma)
    WHERE it.PrecioFijoUsd IS NULL AND RTRIM(s.tipo) = 'ACT' AND s.stock <> 0 AND RTRIM(s.co_alma) IN ('14', '10');
    -- END STOCK

    COMMIT TRANSACTION;
END
GO
