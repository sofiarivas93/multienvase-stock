-- Comentario opcional de quien cuenta (por ejemplo: "3 averiados", "caja rota").
-- NULL si no se escribió nada. No va al Excel de ajuste de Startsoft.
ALTER TABLE conteos ADD COLUMN comentario TEXT;
