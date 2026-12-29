import { useEffect, useRef, useState, type FormEvent } from "react";
import { COMENTARIO_MAX, ErrorApi, obtenerProducto, type Producto } from "./api";
import { buscarEnCatalogo, contarCatalogo, guardarEnCatalogo } from "./almacen";
import { buscarPorBarras, buscarProductos, invalidarIndice, normalizar, type Resultado } from "./busqueda";
import { Escaner } from "./Escaner";
import { accionZona, responsablesDe } from "./api";
import { actualizarJornada, elegirZona, useJornada, useZonaElegida } from "./jornada";
import { olvidarRecarga, verRecarga } from "./recarga";
import { useUsuario } from "./sesion";
import {
  anularRegistro, esAnulacion, registrarConteo, registrarNoEncontrado, useSincronizacion, type Lugar,
} from "./sincronizacion";
import { formatoNumero, mensaje } from "./util";
import { PillUnidad } from "./PillUnidad";
import { VistaListado } from "./VistaListado";

// El botón de escanear con la cámara está oculto por ahora: se busca escribiendo el código
// (también el de barras). Poner en true para mostrarlo.
const MOSTRAR_ESCANER = false;

// Busca un código exacto: primero en el catálogo guardado en el celular (funciona sin
// conexión) y, si no está, en el servidor, por si es un producto nuevo.
// Devuelve null si el producto no existe.
async function buscarPorCodigo(codigo: string): Promise<Producto | null> {
  const local =
    (await buscarEnCatalogo(codigo)) ?? (await buscarEnCatalogo(codigo.toUpperCase())) ?? (await buscarPorBarras(codigo));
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

type UltimoGuardado = {
  texto: string;
  uuid: string;
  tipo: "conteo" | "no_encontrado";
  codigo: string | null;
  nombre: string;
  unidad: string | null;
  cantidad: number;
  anulado?: boolean;
};

type Modo =
  | { tipo: "buscar" }
  | { tipo: "contar"; producto: Producto }
  | { tipo: "no_encontrado"; codigo: string };

// Contar: primero la zona de la jornada abierta, después los productos.
export function PantallaConteo({ sucursalId }: { sucursalId: number }) {
  const activa = useJornada(sucursalId);
  const zonaId = useZonaElegida(sucursalId);
  const usuario = useUsuario();
  const [cerrando, setCerrando] = useState(false);
  const [errorZona, setErrorZona] = useState<string | null>(null);
  const [listadoDe, setListadoDe] = useState<number | null>(null); // zona cuyo listado se está viendo
  const { pendientes } = useSincronizacion();

  if (activa === null) {
    return (
      <main className="contenido">
        <p className="vacio">
          Cargando la jornada de conteo… Si no aparece, conectate a internet: hace falta descargarla una vez.
        </p>
      </main>
    );
  }
  const { jornada, zonas: todas } = activa;
  if (!jornada) {
    return (
      <main className="contenido">
        <p className="vacio">No hay una jornada de conteo abierta en esta sucursal. Pedí a administración que la abra.</p>
        <button type="button" className="enlace" onClick={() => void actualizarJornada(sucursalId)}>Volver a revisar</button>
      </main>
    );
  }
  if (jornada.estado !== "abierta") {
    return (
      <main className="contenido">
        <p className="vacio">
          La jornada «{jornada.nombre}» está en revisión: ya no se puede contar. Si falta algo, pedí a administración
          que la reabra.
        </p>
      </main>
    );
  }

  // El empleado ve solo las zonas que tiene asignadas (el servidor ya las filtra; esto cubre
  // una jornada guardada en el celular antes del cambio). Administración ve todas, primero las suyas.
  const esMia = (z: (typeof todas)[number]) => responsablesDe(z).some((r) => r.id === usuario?.id);
  const esAdmin = usuario?.rol === "admin";
  const zonas = esAdmin ? todas : todas.filter(esMia);
  if (zonas.length === 0) {
    return (
      <main className="contenido">
        <p className="vacio">
          {esAdmin
            ? `La jornada «${jornada.nombre}» todavía no tiene zonas. Agregalas en la pestaña Jornada.`
            : `No tenés zonas asignadas en la jornada «${jornada.nombre}». Pedile a administración que te asigne una.`}
        </p>
        <button type="button" className="enlace" onClick={() => void actualizarJornada(sucursalId)}>Volver a revisar</button>
      </main>
    );
  }
  const ordenadas = [...zonas].sort((a, b) => Number(esMia(b)) - Number(esMia(a)));
  const zona = zonas.find((z) => z.zona_id === zonaId) ?? null;

  async function cerrarZona() {
    if (!zona || !jornada || cerrando) return;
    if (!window.confirm(`¿Terminaste de contar «${zona.nombre}»? Después ya no se le pueden agregar conteos.`)) return;
    setCerrando(true);
    setErrorZona(null);
    try {
      await accionZona(jornada.id, zona.zona_id, "cerrar");
      await actualizarJornada(sucursalId);
    } catch (e) {
      setErrorZona(mensaje(e));
    } finally {
      setCerrando(false);
    }
  }

  return (
    <>
      <div className="barra-zona">
        <label className="campo">
          <span className="etiqueta">Zona · {jornada.nombre}</span>
          <select
            className="control"
            value={zona ? zona.zona_id : ""}
            onChange={(e) => elegirZona(sucursalId, e.target.value ? Number(e.target.value) : null)}
          >
            <option value="">Elegí la zona…</option>
            {ordenadas.map((z) => (
              <option key={z.zona_id} value={z.zona_id}>
                {z.nombre}
                {esAdmin && esMia(z) ? " (asignada a vos)" : ""}
                {z.cerrada_en ? " · cerrada" : ""}
              </option>
            ))}
          </select>
        </label>
        {zona && !zona.cerrada_en && (
          <button type="button" className="enlace" onClick={() => void cerrarZona()} disabled={cerrando}>
            {cerrando ? "Cerrando…" : "Terminé esta zona"}
          </button>
        )}
        {errorZona && <p className="aviso aviso-error" role="alert">{errorZona}</p>}
      </div>
      {!zona ? (
        <main className="contenido">
          <p className="vacio">Elegí la zona (pasillo o estante) donde vas a contar.</p>
        </main>
      ) : zona.cerrada_en && listadoDe === zona.zona_id ? (
        <VistaListado
          jornadaId={jornada.id}
          zonaId={zona.zona_id}
          sinEnviar={
            pendientes.filter(
              (p) => !p.error && !esAnulacion(p) && p.jornada_id === jornada.id && p.zona_id === zona.zona_id,
            ).length
          }
          onVolver={() => setListadoDe(null)}
        />
      ) : zona.cerrada_en ? (
        <main className="contenido">
          <p className="vacio">
            «{zona.nombre}» ya se cerró. Si falta contar algo, pedí a administración que la reabra, o elegí otra zona.
          </p>
          <button type="button" className="boton boton-claro" onClick={() => setListadoDe(zona.zona_id)}>
            Ver listado para descargar o imprimir
          </button>
        </main>
      ) : (
        <Contador
          key={`${zona.zona_id}-${zona.ronda}`}
          lugar={{ sucursal_id: sucursalId, jornada_id: jornada.id, zona_id: zona.zona_id, zona_nombre: zona.nombre }}
        />
      )}
    </>
  );
}

function Contador({ lugar }: { lugar: Lugar }) {
  const [pedido] = useState(() => verRecarga(lugar.sucursal_id, lugar.zona_id));
  const [modo, setModo] = useState<Modo>(() =>
    pedido?.tipo === "no_encontrado" ? { tipo: "no_encontrado", codigo: pedido.codigo ?? "" } : { tipo: "buscar" },
  );
  const [consulta, setConsulta] = useState("");
  const [resultado, setResultado] = useState<{ consulta: string; r: Resultado } | null>(null);
  const [buscando, setBuscando] = useState(false);
  // Código buscado que no está en el catálogo: se ofrece registrarlo como no encontrado.
  const [noExiste, setNoExiste] = useState<string | null>(null);
  const [errorBuscar, setErrorBuscar] = useState<string | null>(null);

  const [cantidad, setCantidad] = useState("");
  const [comentario, setComentario] = useState("");
  const [descripcion, setDescripcion] = useState(pedido?.tipo === "no_encontrado" ? pedido.nombre : "");
  const [guardando, setGuardando] = useState(false);
  const [errorGuardar, setErrorGuardar] = useState<string | null>(null);
  // Lo último guardado, para el aviso y para poder anularlo ahí mismo si fue un error de tipeo.
  const [ultimoGuardado, setUltimoGuardado] = useState<UltimoGuardado | null>(null);
  const [anulandoUltimo, setAnulandoUltimo] = useState(false);
  const { pendientes, productosEnCatalogo } = useSincronizacion();
  // Se recalcula solo: el aviso pasa a verde cuando el registro llega al servidor.
  const ultimoEnviado = ultimoGuardado !== null && !pendientes.some((p) => p.uuid === ultimoGuardado.uuid);

  const [escaneando, setEscaneando] = useState(false);
  const cantidadRef = useRef<HTMLInputElement>(null);
  const descripcionRef = useRef<HTMLTextAreaElement>(null);

  // "Volver a cargar" pedido desde Lo contado después de anular: un no encontrado ya arranca
  // abierto (ver los useState de arriba); un producto se busca por su código.
  useEffect(() => {
    if (!pedido) return;
    olvidarRecarga();
    if (pedido.tipo !== "conteo" || !pedido.codigo) return;
    const codigo = pedido.codigo;
    let vigente = true;
    buscarPorCodigo(codigo)
      .then((producto) => {
        if (!vigente) return;
        if (producto) setModo({ tipo: "contar", producto });
        else setConsulta(codigo);
      })
      .catch(() => vigente && setConsulta(codigo));
    return () => {
      vigente = false;
    };
  }, [pedido]);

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
    setComentario("");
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
        const { uuid } = await registrarConteo({ ...lugar, producto, cantidad: cantidadNumero, comentario });
        const nota = comentario.trim() ? ` · «${comentario.trim()}»` : "";
        setUltimoGuardado({
          texto: `${formatoNumero.format(cantidadNumero)} ${producto.unidad ?? ""} · ${producto.nombre}${nota}`.replace(/\s+/g, " "),
          uuid, tipo: "conteo", codigo: producto.codigo, nombre: producto.nombre, unidad: producto.unidad,
          cantidad: cantidadNumero,
        });
      } else if (modo.tipo === "no_encontrado") {
        const { uuid } = await registrarNoEncontrado({
          ...lugar,
          codigo: modo.codigo,
          descripcion,
          cantidad: cantidadNumero,
        });
        setUltimoGuardado({
          texto: `${formatoNumero.format(cantidadNumero)} · No encontrado: ${descripcion.trim()}`,
          uuid, tipo: "no_encontrado", codigo: modo.codigo.trim() || null, nombre: descripcion.trim(), unidad: null,
          cantidad: cantidadNumero,
        });
      }
      volverABuscar();
    } catch (e) {
      setErrorGuardar(mensaje(e));
    } finally {
      setGuardando(false);
    }
  }

  async function anularUltimo() {
    if (!ultimoGuardado || anulandoUltimo) return;
    setAnulandoUltimo(true);
    try {
      await anularRegistro({ ...ultimoGuardado, sucursal_id: lugar.sucursal_id });
      setUltimoGuardado({ ...ultimoGuardado, anulado: true });
    } catch (e) {
      setErrorBuscar(mensaje(e));
    } finally {
      setAnulandoUltimo(false);
    }
  }

  // Después de anular lo último guardado: vuelve a abrir ese producto para cargar la cantidad correcta.
  function recargarUltimo() {
    if (!ultimoGuardado) return;
    const u = ultimoGuardado;
    if (u.tipo === "no_encontrado") {
      registrarComoNoEncontrado(u.codigo ?? "");
      setDescripcion(u.nombre);
    } else if (u.codigo) {
      void buscar(u.codigo);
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
        {ultimoGuardado?.anulado ? (
          <div className="aviso aviso-neutro aviso-con-accion" role="status">
            <span>Anulado: {ultimoGuardado.texto}.</span>
            <button type="button" className="enlace" onClick={recargarUltimo}>
              Volver a cargar
            </button>
          </div>
        ) : (
          ultimoGuardado && (
            <div className={`aviso aviso-con-accion ${ultimoEnviado ? "aviso-ok" : "aviso-pendiente"}`} role="status">
              <span>
                ✓ Guardado: {ultimoGuardado.texto}
                {!ultimoEnviado && (
                  <span className="aviso-nota">Quedó en el celular y se envía solo cuando haya conexión.</span>
                )}
              </span>
              <button type="button" className="enlace" onClick={() => void anularUltimo()} disabled={anulandoUltimo}>
                {anulandoUltimo ? "Anulando…" : "Anular"}
              </button>
            </div>
          )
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
                              <span className="item-detalle item-detalle-pill">
                                <span className="codigo">{p.codigo}</span>
                                <PillUnidad unidad={p.unidad} />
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
              <p className="detalle detalle-pill">
                {modo.producto.unidad ? <PillUnidad unidad={modo.producto.unidad} /> : "Sin unidad"}
                {modo.producto.categoria && <span>{modo.producto.categoria}</span>}
              </p>
            </div>
            {campoCantidad(modo.producto.unidad)}
            {cantidadInvalida && (
              <p className="aviso aviso-error">Ingresá un número mayor o igual a 0, por ejemplo 12 o 12,5.</p>
            )}
            <label className="campo">
              <span className="etiqueta">Comentario (opcional)</span>
              <textarea
                className="control control-texto"
                value={comentario}
                onChange={(e) => setComentario(e.target.value.slice(0, COMENTARIO_MAX))}
                placeholder="Ej.: 3 averiados, caja rota, vencido"
                rows={2}
                enterKeyHint="done"
                // Enter guarda, igual que en la cantidad (el comentario es de una línea).
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    e.currentTarget.form?.requestSubmit();
                  }
                }}
              />
            </label>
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

      {(modo.tipo !== "buscar" || MOSTRAR_ESCANER) && <footer className="barra-inferior">
        {modo.tipo === "buscar" ? (
          <button type="button" className="boton" onClick={() => setEscaneando(true)} disabled={buscando}>
            Escanear código
          </button>
        ) : (
          <button type="submit" form="form-guardar" className="boton" disabled={!puedeGuardar}>
            {guardando ? "Guardando…" : modo.tipo === "contar" ? "Guardar conteo" : "Guardar no encontrado"}
          </button>
        )}
      </footer>}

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
