-- Automercados Plaza's: one row per store x product x month (zero-filled). Run on DWH_AlimentosNY.
-- Gross units/amounts plus returns (by return date). The row whose code equals @Root is head office, not a store.
-- Return rate in a pivot: sum(returned) / sum(sold), never an average of row ratios. Read-only.
DECLARE @Root varchar(16) = 'J-306725024';
DECLARE @From date = '2026-04-01';   -- first full month after the ERP cutover
DECLARE @To   date = '2026-12-01';   -- exclusive (leaves out the unfinished month)
DECLARE @FromKey int = CONVERT(int, CONVERT(char(8), @From, 112));
DECLARE @ToKey   int = CONVERT(int, CONVERT(char(8), @To, 112));
DECLARE @Usd int = (SELECT CurrencyKey FROM dim.Dim_Currency WHERE RTRIM(CurrencyCode) = 'USD');

WITH Stores AS (
    SELECT c.CustomerCode, c.CustomerName, c.ZoneCode, c.DefaultSalesRepCode
    FROM dim.Dim_Customer c
    JOIN dim.Dim_LegalEntity le ON le.LegalEntityKey = c.LegalEntityKey
    WHERE c.IsCurrent = 1 AND RTRIM(le.RootCustomerCode) = @Root
),
Versions AS (   -- every historical version of each store
    SELECT v.CustomerKey, s.CustomerCode
    FROM Stores s JOIN dim.Dim_Customer v ON v.CustomerCode = s.CustomerCode
),
Sales AS (
    SELECT v.CustomerCode, p.ProductCode, f.DateKey / 100 AS Ym,
        SUM(f.QuantitySold) AS Units, SUM(f.NetAmount) AS Bs,
        CASE WHEN COUNT(*) = COUNT(NULLIF(x.RateSell, 0)) THEN SUM(f.NetAmount / NULLIF(x.RateSell, 0)) END AS Usd,
        COUNT(DISTINCT f.InvoiceNumber) AS Invoices
    FROM fact.Fact_Sales f
    JOIN Versions v ON v.CustomerKey = f.CustomerKey
    JOIN dim.Dim_Product p ON p.ProductKey = f.ProductKey
    LEFT JOIN fact.Fact_ExchangeRate x ON x.DateKey = f.DateKey AND x.CurrencyKey = @Usd
    WHERE f.IsVoided = 0 AND f.DateKey >= @FromKey AND f.DateKey < @ToKey
    GROUP BY v.CustomerCode, p.ProductCode, f.DateKey / 100
),
Returned AS (   -- by devolucion date, USD at the original invoice's rate (same as the app)
    SELECT v.CustomerCode, p.ProductCode, r.DateKey / 100 AS Ym,
        SUM(r.QuantityReturned) AS Units, SUM(r.NetAmount) AS Bs,
        CASE WHEN COUNT(*) = COUNT(NULLIF(x.RateSell, 0)) THEN SUM(r.NetAmount / NULLIF(x.RateSell, 0)) END AS Usd
    FROM fact.Fact_Returns r
    JOIN Versions v ON v.CustomerKey = r.CustomerKey
    JOIN dim.Dim_Product p ON p.ProductKey = r.ProductKey
    LEFT JOIN fact.Fact_ExchangeRate x ON x.DateKey = r.OriginalInvoiceDateKey AND x.CurrencyKey = @Usd
    WHERE r.IsVoided = 0 AND r.DateKey >= @FromKey AND r.DateKey < @ToKey
    GROUP BY v.CustomerCode, p.ProductCode, r.DateKey / 100
),
Months AS (
    SELECT DISTINCT DateKey / 100 AS Ym, YearMonth FROM dim.Dim_Date
    WHERE DateKey >= @FromKey AND DateKey < @ToKey
),
FirstSale AS (  -- a store gets rows only from the month it first bought
    SELECT v.CustomerCode, MIN(f.DateKey) / 100 AS Ym
    FROM fact.Fact_Sales f JOIN Versions v ON v.CustomerKey = f.CustomerKey
    WHERE f.IsVoided = 0 GROUP BY v.CustomerCode
),
Products AS (
    SELECT ProductCode FROM Sales UNION SELECT ProductCode FROM Returned
)
SELECT
    RTRIM(s.CustomerCode) AS CodigoTienda, s.CustomerName AS Tienda,
    RTRIM(s.ZoneCode) AS Ruta, rep.SalesRepName AS Vendedor,
    p.LineName AS Linea, p.SubLineName AS Sublinea,
    RTRIM(p.ProductCode) AS CodigoProducto, p.ProductName AS Producto,
    m.YearMonth AS Mes,
    CASE WHEN sa.Units > 0 THEN 1 ELSE 0 END AS Compro,
    ISNULL(sa.Invoices, 0) AS Facturas,
    ISNULL(sa.Units, 0) AS UnidadesVendidas,
    ISNULL(re.Units, 0) AS UnidadesDevueltas,
    ISNULL(sa.Units, 0) - ISNULL(re.Units, 0) AS UnidadesNetas,
    ISNULL(sa.Bs, 0) AS VentasBrutasBs,
    ISNULL(re.Bs, 0) AS DevolucionesBs,
    ISNULL(sa.Bs, 0) - ISNULL(re.Bs, 0) AS VentasNetasBs,
    CASE WHEN sa.CustomerCode IS NULL THEN 0 ELSE sa.Usd END AS VentasBrutasUSD,
    CASE WHEN re.CustomerCode IS NULL THEN 0 ELSE re.Usd END AS DevolucionesUSD,
    CASE WHEN sa.CustomerCode IS NULL THEN 0 ELSE sa.Usd END
      - CASE WHEN re.CustomerCode IS NULL THEN 0 ELSE re.Usd END AS VentasNetasUSD
FROM Stores s
JOIN FirstSale fs ON fs.CustomerCode = s.CustomerCode
JOIN Months m ON m.Ym >= fs.Ym
CROSS JOIN Products k
JOIN dim.Dim_Product p ON p.ProductCode = k.ProductCode AND p.IsCurrent = 1
LEFT JOIN dim.Dim_SalesRep rep ON rep.SalesRepCode = s.DefaultSalesRepCode
LEFT JOIN Sales sa ON sa.CustomerCode = s.CustomerCode AND sa.ProductCode = k.ProductCode AND sa.Ym = m.Ym
LEFT JOIN Returned re ON re.CustomerCode = s.CustomerCode AND re.ProductCode = k.ProductCode AND re.Ym = m.Ym
ORDER BY Tienda, Linea, Producto, Mes;
