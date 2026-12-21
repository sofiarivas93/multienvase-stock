-- Migration number: 0001 	 2026-12-21T04:05:27.287Z
CREATE TABLE sucursales (
  id INTEGER PRIMARY KEY,
  nombre TEXT NOT NULL
);

CREATE TABLE productos (
  codigo TEXT PRIMARY KEY,          -- código de Startsoft
  nombre TEXT NOT NULL,
  unidad TEXT,                      -- Kg, unidad, paquete
  categoria TEXT
);

CREATE TABLE conteos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sucursal_id INTEGER NOT NULL REFERENCES sucursales(id),
  producto_codigo TEXT NOT NULL REFERENCES productos(codigo),
  cantidad REAL NOT NULL,
  costo REAL,                       -- opcional, según se decida
  usuario TEXT,
  creado_en TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_conteos_sucursal ON conteos(sucursal_id, producto_codigo);

INSERT INTO sucursales (id, nombre) VALUES
  (1, 'Depósito Mariano R. Alonso'),
  (2, 'Salón Mariano R. Alonso'),
  (3, 'Show room José Martí y Torreani Viera'),
  (4, 'Mercado Abasto');