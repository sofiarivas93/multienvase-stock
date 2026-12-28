import { useEffect, useRef, useState, type FormEvent } from "react";
import { ErrorApi, obtenerProducto, type Producto } from "./api";
import { buscarEnCatalogo, contarCatalogo, guardarEnCatalogo } from "./almacen";
import { buscarProductos, invalidarIndice, normalizar, type Resultado } from "./busqueda";
import { Escaner } from "./Escaner";
import { registrarConteo, registrarNoEncontrado, useSincronizacion } from "./sincronizacion";
import { formatoNumero, mensaje } from "./util";

// Busca un código exacto: primero en el catálogo guardado en el celular (funciona sin
// conexión) y, si no está, en el servidor, por si es un producto nuevo.
// Devuelve null si el producto no existe.
async function buscarPorCodigo(codigo: string): Promise<Producto | null> {
  const local = (await buscarEnCatalogo(codigo)) ?? (await buscarEnCatalogo(codigo.toUpperCase()));
  if (local) return local;
  // Con espacios es una búsqueda por nombre, no un código: no hace falta preguntar al servidor.
  if (/\s/.test(codigo)) return null;
  try {
    const p = await obtenerProducto(codigo);
    await guardarEnCatalogo(p);
    invalidarIndice();
    return p;
  } catch (e) {
    if (e instanceof ErrorApi && e.status === 404) return null;
    if (e instanceof ErrorApi && e.status === 0) {
      if ((await contarCatalogo()) === 0) {
        throw new Error(
          "Sin conexión, y el catálogo de productos todavía no se descargó en este celular. Conectate a internet una vez para descargarlo.",
        );
      }
      return null;
    }
    throw e;
  }
}

// Acepta "12", "12,5" o "12.5". Devuelve null si no es un número válido >= 0.
function leerCantidad(texto: string): number | null {
  const limpio = texto.trim();
  if (!/^\d+([.,]\d+)?$/.test(limpio)) return null;
  return Number(limpio.replace(",", "."));
}

type Modo =
  | { tipo: "buscar" }
  | { tipo: "contar"; producto: Producto }
  | { tipo: "no_encontrado"; codigo: string };

export function PantallaConteo({ sucursalId }: { sucursalId: number }) {
  const [modo, setModo] = useState<Modo>({ tipo: "buscar" });
  const [consulta, setConsulta] = useState("");
  const [resultado, setResultado] = useState<{ consulta: string; r: Resultado } | null>(null);
  const [buscando, setBuscando] = useState(false);
  // Código buscado que no está en el catálogo: se ofrece registrarlo como no encontrado.
  const [noExiste, setNoExiste] = useState<string | null>(null);
  const [errorBuscar, setErrorBuscar] = useState<string | null>(null);

  const [cantidad, setCantidad] = useState("");
  const [descripcion, setDescripcion] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [errorGuardar, setErrorGuardar] = useState<string | null>(null);
  const [ultimoGuardado, setUltimoGuardado] = useState<{ texto: string; uuid: string } | null>(null);
  const { pendientes, productosEnCatalogo } = useSincronizacion();
  // Se recalcula solo: el aviso pasa a verde cuando el registro llega al servidor.
  const ultimoEnviado = ultimoGuardado !== null && !pendientes.some((p) => p.uuid === ultimoGuardado.uuid);

  const [escaneando, setEscaneando] = useState(false);
  const cantidadRef = useRef<HTMLInputElement>(null);
  const descripcionRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (modo.tipo === "contar") cantidadRef.current?.focus();
    if (modo.tipo === "no_encontrado") descripcionRef.current?.focus();
  }, [modo]);

  // Resultados mientras se escribe (desde 2 letras), sobre el catálogo del celular.
  const consultaNormalizada = normalizar(consulta);
  useEffect(() => {
    if (consultaNormalizada.length < 2) return;
    let vigente = true;
    const t = setTimeout(() => {
      void buscarProductos(consultaNormalizada).then((r) => {
        if (vigente) setResultado({ consulta: consultaNormalizada, r });
      });
    }, 150);
    return () => {
      vigente = false;
      clearTimeout(t);
    };
  }, [consultaNormalizada, productosEnCatalogo]);
  const resultados = consultaNormalizada.length >= 2 && resultado?.consulta === consultaNormalizada ? resultado.r : null;

  function elegir(producto: Producto) {
    setModo({ tipo: "contar", producto });
    setUltimoGuardado(null);
    setNoExiste(null);
    setErrorBuscar(null);
  }

  // Enter, el botón Buscar o un código escaneado: si es un código exacto (o hay un solo
  // resultado) se elige directo; si no, quedan los resultados para tocar uno.
  async function buscar(valor: string) {
    const texto = valor.trim();
    if (!texto || buscando) return;
    setConsulta(texto);
    setBuscando(true);
    setErrorBuscar(null);
    setNoExiste(null);
    setUltimoGuardado(null);
    try {
      const exacto = await buscarPorCodigo(texto);
      if (exacto) return elegir(exacto);
      const r = await buscarProductos(texto);
      setResultado({ consulta: normalizar(texto), r });
      if (r.total === 1) return elegir(r.productos[0]);
      if (r.total === 0) setNoExiste(texto);
    } catch (e) {
      setErrorBuscar(mensaje(e));
    } finally {
      setBuscando(false);
    }
  }

  function volverABuscar() {
    setModo({ tipo: "buscar" });
    setConsulta("");
    setResultado(null);
    setNoExiste(null);
    setErrorBuscar(null);
    setCantidad("");
    setDescripcion("");
    setErrorGuardar(null);
  }

  function registrarComoNoEncontrado(codigo: string) {
    setModo({ tipo: "no_encontrado", codigo });
    setUltimoGuardado(null);
    // Si lo que se escribió no parece un código, sirve de punto de partida para la descripción.
    setDescripcion(/\d/.test(codigo) && !/\s/.test(codigo) ? "" : codigo);
  }

  const cantidadNumero = leerCantidad(cantidad);
  const cantidadInvalida = cantidad.trim() !== "" && cantidadNumero === null;
  const puedeGuardar =
    cantidadNumero !== null && !guardando && (modo.tipo === "contar" || (modo.tipo === "no_encontrado" && descripcion.trim() !== ""));

  async function guardar(e?: FormEvent) {
    e?.preventDefault();
    if (!puedeGuardar || cantidadNumero === null) return;
    setGuardando(true);
    setErrorGuardar(null);
    try {
      if (modo.tipo === "contar") {
        const { producto } = modo;
        const { uuid } = await registrarConteo({ sucursal_id: sucursalId, producto, cantidad: cantidadNumero });
        setUltimoGuardado({
          texto: `${formatoNumero.format(cantidadNumero)} ${producto.unidad ?? ""} · ${producto.nombre}`.replace(/\s+/g, " "),
          uuid,
        });
      } else if (modo.tipo === "no_encontrado") {
        const { uuid } = await registrarNoEncontrado({
          sucursal_id: sucursalId,
          codigo: modo.codigo,
          descripcion,
          cantidad: cantidadNumero,
        });
        setUltimoGuardado({
          texto: `${formatoNumero.format(cantidadNumero)} · No encontrado: ${descripcion.trim()}`,
          uuid,
        });
      }
      volverABuscar();
    } catch (e) {
      setErrorGuardar(mensaje(e));
    } finally {
      setGuardando(false);
    }
  }

  const campoCantidad = (unidad: string | null) => (
    <label className="campo">
      <span className="etiqueta">Cantidad contada{unidad ? ` (${unidad})` : ""}</span>
      <input
        ref={cantidadRef}
        className="control control-cantidad"
        value={cantidad}
        onChange={(e) => setCantidad(e.target.value)}
        inputMode="decimal"
        autoComplete="off"
        enterKeyHint="done"
        placeholder="0"
        aria-invalid={cantidadInvalida}
      />
    </label>
  );

  return (
    <>
      <main className="contenido">
        {ultimoGuardado && (
          <p className={`aviso ${ultimoEnviado ? "aviso-ok" : "aviso-pendiente"}`} role="status">
            ✓ Guardado: {ultimoGuardado.texto}
            {!ultimoEnviado && (
              <span className="aviso-nota">Quedó en el celular y se envía solo cuando haya conexión.</span>
            )}
          </p>
        )}

        {modo.tipo === "buscar" && (
          <>
            <form
              className="campo"
              onSubmit={(e) => {
                e.preventDefault();
                void buscar(consulta);
              }}
            >
              <label className="etiqueta" htmlFor="consulta">Código o nombre del producto</label>
              <div className="fila">
                <input
                  id="consulta"
                  className="control"
                  type="search"
                  value={consulta}
                  onChange={(e) => {
                    setConsulta(e.target.value);
                    setNoExiste(null);
                    setErrorBuscar(null);
                  }}
                  placeholder="Ej.: 1927 o bolsa cristal 20x30"
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  enterKeyHint="search"
                />
                <button type="submit" className="boton boton-chico" disabled={!consulta.trim() || buscando}>
                  {buscando ? "…" : "Buscar"}
                </button>
              </div>
            </form>

            {errorBuscar && <p className="aviso aviso-error" role="alert">{errorBuscar}</p>}

            {productosEnCatalogo === 0 && consultaNormalizada.length >= 2 && (
              <p className="aviso aviso-pendiente">
                El catálogo todavía no se descargó en este celular: por ahora solo se puede buscar por código exacto, con
                conexión.
              </p>
            )}

            {noExiste !== null ? (
              <div className="aviso aviso-error" role="alert">
                No hay ningún producto con «{noExiste}» en el catálogo.
                <button type="button" className="boton boton-secundario boton-aviso" onClick={() => registrarComoNoEncontrado(noExiste)}>
                  Registrar como no encontrado
                </button>
              </div>
            ) : (
              resultados && (
                <>
                  {resultados.total === 0 ? (
                    <p className="vacio">Sin resultados. Probá con otra palabra o tocá Buscar.</p>
                  ) : (
                    <ul className="lista">
                      {resultados.productos.map((p) => (
                        <li key={p.codigo}>
                          <button type="button" className="item item-boton" onClick={() => elegir(p)}>
                            <span className="item-texto">
                              <span className="item-nombre">{p.nombre}</span>
                              <span className="item-detalle">
                                <span className="codigo">{p.codigo}</span>
                                {p.unidad && <> · {p.unidad}</>}
                              </span>
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {resultados.total > resultados.productos.length && (
                    <p className="detalle">
                      Hay {resultados.total} productos: se muestran {resultados.productos.length}. Escribí más palabras para
                      achicar la lista.
                    </p>
                  )}
                  <button type="button" className="enlace" onClick={() => registrarComoNoEncontrado(consulta.trim())}>
                    ¿No está en la lista? Registrar como no encontrado
                  </button>
                </>
              )
            )}
          </>
        )}

        {modo.tipo === "contar" && (
          <form id="form-guardar" className="producto" onSubmit={guardar}>
            <div className="tarjeta">
              <div className="tarjeta-cabecera">
                <span className="codigo">{modo.producto.codigo}</span>
                <button type="button" className="enlace" onClick={volverABuscar}>Cambiar</button>
              </div>
              <p className="nombre">{modo.producto.nombre}</p>
              <p className="detalle">
                Unidad: <strong>{modo.producto.unidad ?? "sin unidad"}</strong>
                {modo.producto.categoria && <> · {modo.producto.categoria}</>}
              </p>
            </div>
            {campoCantidad(modo.producto.unidad)}
            {cantidadInvalida && (
              <p className="aviso aviso-error">Ingresá un número mayor o igual a 0, por ejemplo 12 o 12,5.</p>
            )}
            {errorGuardar && <p className="aviso aviso-error" role="alert">{errorGuardar}</p>}
          </form>
        )}

        {modo.tipo === "no_encontrado" && (
          <form id="form-guardar" className="producto" onSubmit={guardar}>
            <div className="tarjeta">
              <div className="tarjeta-cabecera">
                <span className="etiqueta">Producto no encontrado</span>
                <button type="button" className="enlace" onClick={volverABuscar}>Cancelar</button>
              </div>
              <p className="detalle">
                Queda anotado para que administración lo revise y lo dé de alta en Startsoft.
              </p>
            </div>
            <label className="campo">
              <span className="etiqueta">Código de la etiqueta (si tiene)</span>
              <input
                className="control"
                value={modo.codigo}
                onChange={(e) => setModo({ tipo: "no_encontrado", codigo: e.target.value })}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
              />
            </label>
            <label className="campo">
              <span className="etiqueta">¿Qué producto es?</span>
              <textarea
                ref={descripcionRef}
                className="control control-texto"
                value={descripcion}
                onChange={(e) => setDescripcion(e.target.value.slice(0, 500))}
                placeholder="Ej.: bolsa cristal 25x35, paquete de 100, marca X"
                rows={3}
              />
            </label>
            {campoCantidad(null)}
            {cantidadInvalida && (
              <p className="aviso aviso-error">Ingresá un número mayor o igual a 0, por ejemplo 12 o 12,5.</p>
            )}
            {errorGuardar && <p className="aviso aviso-error" role="alert">{errorGuardar}</p>}
          </form>
        )}
      </main>

      <footer className="barra-inferior">
        {modo.tipo === "buscar" ? (
          <button type="button" className="boton" onClick={() => setEscaneando(true)} disabled={buscando}>
            Escanear código
          </button>
        ) : (
          <button type="submit" form="form-guardar" className="boton" disabled={!puedeGuardar}>
            {guardando ? "Guardando…" : modo.tipo === "contar" ? "Guardar conteo" : "Guardar no encontrado"}
          </button>
        )}
      </footer>

      {escaneando && (
        <Escaner
          onCerrar={() => setEscaneando(false)}
          onDetectado={(valor) => {
            setEscaneando(false);
            void buscar(valor);
          }}
        />
      )}
    </>
  );
}
