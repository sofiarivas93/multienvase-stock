-- Migration number: 0006
-- Ingreso con usuario y PIN, y registro de productos que no están en el catálogo.

CREATE TABLE usuarios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario TEXT NOT NULL UNIQUE COLLATE NOCASE,  -- lo que se escribe al entrar, por ejemplo "maria"
  nombre TEXT NOT NULL,                         -- nombre para mostrar
  pin_hash TEXT NOT NULL,                       -- PBKDF2-SHA256, hexadecimal
  pin_sal TEXT NOT NULL,                        -- sal aleatoria, hexadecimal
  rol TEXT NOT NULL DEFAULT 'empleado' CHECK (rol IN ('empleado', 'admin')),
  sucursal_id INTEGER REFERENCES sucursales(id),  -- sucursal habitual (se preselecciona)
  activo INTEGER NOT NULL DEFAULT 1,
  intentos_fallidos INTEGER NOT NULL DEFAULT 0,
  bloqueado_hasta TEXT,                         -- UTC; tras 5 PIN incorrectos seguidos
  creado_en TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Solo se guarda el hash del token, así una copia de la base no sirve para entrar.
CREATE TABLE sesiones (
  token_hash TEXT PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  creado_en TEXT NOT NULL DEFAULT (datetime('now')),
  expira_en TEXT NOT NULL
);

CREATE INDEX idx_sesiones_usuario ON sesiones(usuario_id);

ALTER TABLE conteos ADD COLUMN usuario_id INTEGER REFERENCES usuarios(id);

-- Lo que se encontró en la sucursal pero no está en el catálogo de Startsoft.
CREATE TABLE no_encontrados (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT NOT NULL UNIQUE,                    -- generado en el celular, evita duplicados al reenviar
  sucursal_id INTEGER NOT NULL REFERENCES sucursales(id),
  usuario_id INTEGER REFERENCES usuarios(id),
  codigo TEXT,                                  -- el código leído o tipeado, si lo hay
  descripcion TEXT NOT NULL,
  cantidad REAL NOT NULL,
  creado_en TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_no_encontrados_sucursal ON no_encontrados(sucursal_id, creado_en);
