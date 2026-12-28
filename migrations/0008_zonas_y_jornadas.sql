-- Migration number: 0008
-- Zonas (pasillos o estantes) de cada sucursal y jornadas de conteo.

CREATE TABLE zonas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sucursal_id INTEGER NOT NULL REFERENCES sucursales(id),
  nombre TEXT NOT NULL,
  activa INTEGER NOT NULL DEFAULT 1,
  UNIQUE (sucursal_id, nombre)
);

-- Un inventario de una sucursal. Estados: abierta (se cuenta), en_revision (no se
-- cuenta más; administración revisa) y exportada (ya salió el Excel para Startsoft).
CREATE TABLE jornadas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sucursal_id INTEGER NOT NULL REFERENCES sucursales(id),
  nombre TEXT NOT NULL,
  estado TEXT NOT NULL DEFAULT 'abierta' CHECK (estado IN ('abierta', 'en_revision', 'exportada')),
  creada_en TEXT NOT NULL DEFAULT (datetime('now')),
  creada_por INTEGER REFERENCES usuarios(id),
  cerrada_en TEXT,      -- cuándo pasó a revisión (el corte del conteo)
  exportada_en TEXT
);

-- A lo sumo una jornada sin exportar por sucursal.
CREATE UNIQUE INDEX idx_jornada_activa ON jornadas(sucursal_id) WHERE estado <> 'exportada';

-- Zonas que entran en una jornada. ronda empieza en 1 y sube con cada reconteo:
-- solo suman los conteos de la ronda actual; los anteriores quedan como historial.
CREATE TABLE jornada_zonas (
  jornada_id INTEGER NOT NULL REFERENCES jornadas(id),
  zona_id INTEGER NOT NULL REFERENCES zonas(id),
  usuario_id INTEGER REFERENCES usuarios(id),   -- responsable asignado (opcional)
  ronda INTEGER NOT NULL DEFAULT 1,
  ronda_desde TEXT NOT NULL DEFAULT (datetime('now')),  -- UTC, inicio de la ronda actual
  cerrada_en TEXT,
  cerrada_por INTEGER REFERENCES usuarios(id),
  PRIMARY KEY (jornada_id, zona_id)
);

ALTER TABLE conteos ADD COLUMN jornada_id INTEGER REFERENCES jornadas(id);
ALTER TABLE conteos ADD COLUMN zona_id INTEGER REFERENCES zonas(id);
ALTER TABLE conteos ADD COLUMN ronda INTEGER;

ALTER TABLE no_encontrados ADD COLUMN jornada_id INTEGER REFERENCES jornadas(id);
ALTER TABLE no_encontrados ADD COLUMN zona_id INTEGER REFERENCES zonas(id);
ALTER TABLE no_encontrados ADD COLUMN ronda INTEGER;

CREATE INDEX idx_conteos_jornada ON conteos(jornada_id, zona_id, ronda);
CREATE INDEX idx_no_encontrados_jornada ON no_encontrados(jornada_id);
