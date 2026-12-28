-- Migration number: 0007
-- Un conteo o un no encontrado equivocado no se borra: se anula. Queda en la base
-- con quién y cuándo lo anuló, y deja de sumar en el resumen y en el Excel.
ALTER TABLE conteos ADD COLUMN anulado_en TEXT;
ALTER TABLE conteos ADD COLUMN anulado_por INTEGER REFERENCES usuarios(id);

ALTER TABLE no_encontrados ADD COLUMN anulado_en TEXT;
ALTER TABLE no_encontrados ADD COLUMN anulado_por INTEGER REFERENCES usuarios(id);

CREATE INDEX idx_conteos_sucursal_fecha ON conteos(sucursal_id, creado_en);
