-- Migration number: 0003 	 2026-12-22T19:43:23.538Z

-- Datos que pide el Excel de ajuste de stock de Startsoft.

-- Vienen de la exportación de productos (scripts/importar-productos.ts).
ALTER TABLE productos ADD COLUMN impuesto REAL;        -- 10 = gravado 10 %, 5 = gravado 5 %
ALTER TABLE productos ADD COLUMN costo REAL;
ALTER TABLE productos ADD COLUMN precio_venta REAL;

-- Códigos de sucursal y depósito en Startsoft, como texto ("01", no 1).
-- NULL hasta que se carguen los reales: el Excel avisa y usa un valor provisorio.
ALTER TABLE sucursales ADD COLUMN codigo_sucursal TEXT;
ALTER TABLE sucursales ADD COLUMN codigo_deposito TEXT;
