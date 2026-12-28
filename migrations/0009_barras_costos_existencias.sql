-- Migration number: 0009
-- Código de barras de los productos, costo corregido por administración y
-- existencias que figuran en Startsoft (para comparar con lo contado).

ALTER TABLE productos ADD COLUMN codigo_barras TEXT;
CREATE INDEX idx_productos_barras ON productos(codigo_barras);

-- Costo corregido por administración antes de exportar. La importación de productos
-- no lo toca: el Excel usa el corregido si lo hay y si no, el de Startsoft.
ALTER TABLE productos ADD COLUMN costo_corregido REAL;
ALTER TABLE productos ADD COLUMN costo_corregido_en TEXT;
ALTER TABLE productos ADD COLUMN costo_corregido_por INTEGER REFERENCES usuarios(id);

-- Stock que dice Startsoft para cada producto en cada sucursal (se sube desde la app).
CREATE TABLE existencias (
  sucursal_id INTEGER NOT NULL REFERENCES sucursales(id),
  producto_codigo TEXT NOT NULL,
  cantidad REAL NOT NULL,
  actualizado_en TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (sucursal_id, producto_codigo)
);
