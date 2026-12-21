-- Migration number: 0002 	 2026-12-21T04:50:40.900Z

-- Conteos cargados sin conexión: el celular genera un identificador único para
-- cada conteo, así reenviarlo (por ejemplo, si se cortó la señal justo después
-- de mandarlo) no lo duplica. Los conteos anteriores quedan con uuid NULL.
ALTER TABLE conteos ADD COLUMN uuid TEXT;

CREATE UNIQUE INDEX idx_conteos_uuid ON conteos(uuid);
