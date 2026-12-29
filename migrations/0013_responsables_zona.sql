-- Varias personas asignadas a una misma zona de una jornada.
-- Reemplaza a jornada_zonas.usuario_id, que queda sin uso (se copian sus valores acá).
CREATE TABLE jornada_zona_usuarios (
  jornada_id INTEGER NOT NULL,
  zona_id INTEGER NOT NULL,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  PRIMARY KEY (jornada_id, zona_id, usuario_id),
  FOREIGN KEY (jornada_id, zona_id) REFERENCES jornada_zonas(jornada_id, zona_id)
);

INSERT INTO jornada_zona_usuarios (jornada_id, zona_id, usuario_id)
SELECT jornada_id, zona_id, usuario_id FROM jornada_zonas WHERE usuario_id IS NOT NULL;
