-- Códigos de Startsoft de cada sucursal para el Excel de ajuste (texto, con el cero adelante).
-- Cada sucursal usa el mismo código como sucursal y como depósito.
UPDATE sucursales SET codigo_sucursal = '05', codigo_deposito = '05' WHERE id = 1; -- Depósito Mariano R. Alonso
UPDATE sucursales SET codigo_sucursal = '07', codigo_deposito = '07' WHERE id = 2; -- Salón Mariano R. Alonso
UPDATE sucursales SET codigo_sucursal = '02', codigo_deposito = '02' WHERE id = 3; -- Show room José Martí y Torreani Viera
UPDATE sucursales SET codigo_sucursal = '06', codigo_deposito = '06' WHERE id = 4; -- Mercado Abasto
