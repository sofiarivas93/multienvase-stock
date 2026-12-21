import { useEffect, useRef, useState, type FormEvent } from "react";
import { ErrorApi, obtenerProducto, type Producto } from "./api";
import { buscarEnCatalogo, contarCatalogo, guardarEnCatalogo } from "./almacen";
import { Escaner } from "./Escaner";
import { registrarConteo, useSincronizacion } from "./sincronizacion";
import { formatoNumero, mensaje } from "./util";

// Busca primero en el catálogo guardado en el celular (funciona sin conexión).
// Si no está, pregunta al servidor por si es un producto nuevo.
async function buscarProducto(codigo: string): Promise<Producto> {
  const local = await buscarEnCatalogo(codigo);
  if (local) return local;
  try {
    const p = await obtenerProducto(codigo);
    await guardarEnCatalogo(p);
    return p;
  } catch (e) {
    if (e instanceof ErrorApi && e.status === 0) {
      throw new Error(
        (await contarCatalogo()) === 0
          ? "Sin conexión, y el catálogo de productos todavía no se descargó en este celular. Conectate a internet una vez para descargarlo."
          : `Sin conexión, y el código ${codigo} no está en el catálogo guardado en el celular.`,
      );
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

export function PantallaConteo({ sucursalId }: { sucursalId: number }) {
  const [codigo, setCodigo] = useState("");
  const [producto, setProducto] = useState<Producto | null>(null);
  const [buscando, setBuscando] = useState(false);
  const [errorProducto, setErrorProducto] = useState<string | null>(null);

  const [cantidad, setCantidad] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [errorGuardar, setErrorGuardar] = useState<string | null>(null);
  const [ultimoGuardado, setUltimoGuardado] = useState<{ texto: string; uuid: string } | null>(null);
  const { pendientes } = useSincronizacion();
  // Se recalcula solo: el aviso pasa a verde cuando el conteo llega al servidor.
  const ultimoEnviado = ultimoGuardado !== null && !pendientes.some((p) => p.uuid === ultimoGuardado.uuid);

  const [escaneando, setEscaneando] = useState(false);

  const cantidadRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (producto) cantidadRef.current?.focus();
  }, [producto]);

  async function buscar(valor: string) {
    const cod = valor.trim();
    if (!cod || buscando) return;
    setCodigo(cod);
    setBuscando(true);
    setErrorProducto(null);
    setUltimoGuardado(null);
    try {
      setProducto(await buscarProducto(cod));
    } catch (e) {
      setProducto(null);
      setErrorProducto(mensaje(e));
    } finally {
      setBuscando(false);
    }
  }

  function limpiar() {
    setCodigo("");
    setProducto(null);
    setCantidad("");
    setErrorProducto(null);
    setErrorGuardar(null);
  }

  const cantidadNumero = leerCantidad(cantidad);
  const cantidadInvalida = cantidad.trim() !== "" && cantidadNumero === null;

  async function guardar(e?: FormEvent) {
    e?.preventDefault();
    if (!producto || cantidadNumero === null || guardando) return;
    setGuardando(true);
    setErrorGuardar(null);
    try {
      const { uuid } = await registrarConteo({ sucursal_id: sucursalId, producto, cantidad: cantidadNumero });
      setUltimoGuardado({
        texto: `${formatoNumero.format(cantidadNumero)} ${producto.unidad ?? ""} · ${producto.nombre}`.replace(/\s+/g, " "),
        uuid,
      });
      limpiar();
    } catch (e) {
      setErrorGuardar(mensaje(e));
    } finally {
      setGuardando(false);
    }
  }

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

        {!producto ? (
          <form
            className="campo"
            onSubmit={(e) => {
              e.preventDefault();
              buscar(codigo);
            }}
          >
            <label className="etiqueta" htmlFor="codigo">Código del producto</label>
            <div className="fila">
              <input
                id="codigo"
                className="control"
                value={codigo}
                onChange={(e) => setCodigo(e.target.value)}
                placeholder="Tipeá o escaneá"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                enterKeyHint="search"
              />
              <button type="submit" className="boton boton-chico" disabled={!codigo.trim() || buscando}>
                {buscando ? "…" : "Buscar"}
              </button>
            </div>
            {errorProducto && <p className="aviso aviso-error" role="alert">{errorProducto}</p>}
          </form>
        ) : (
          <form id="form-conteo" className="producto" onSubmit={guardar}>
            <div className="tarjeta">
              <div className="tarjeta-cabecera">
                <span className="codigo">{producto.codigo}</span>
                <button type="button" className="enlace" onClick={limpiar}>Cambiar</button>
              </div>
              <p className="nombre">{producto.nombre}</p>
              <p className="detalle">
                Unidad: <strong>{producto.unidad ?? "sin unidad"}</strong>
                {producto.categoria && <> · {producto.categoria}</>}
              </p>
            </div>

            <label className="campo">
              <span className="etiqueta">Cantidad contada{producto.unidad ? ` (${producto.unidad})` : ""}</span>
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
            {cantidadInvalida && (
              <p className="aviso aviso-error">Ingresá un número mayor o igual a 0, por ejemplo 12 o 12,5.</p>
            )}
            {errorGuardar && <p className="aviso aviso-error" role="alert">{errorGuardar}</p>}
          </form>
        )}
      </main>

      <footer className="barra-inferior">
        {!producto ? (
          <button type="button" className="boton" onClick={() => setEscaneando(true)} disabled={buscando}>
            Escanear código
          </button>
        ) : (
          <button
            type="submit"
            form="form-conteo"
            className="boton"
            disabled={cantidadNumero === null || guardando}
          >
            {guardando ? "Guardando…" : "Guardar conteo"}
          </button>
        )}
      </footer>

      {escaneando && (
        <Escaner
          onCerrar={() => setEscaneando(false)}
          onDetectado={(valor) => {
            setEscaneando(false);
            buscar(valor);
          }}
        />
      )}
    </>
  );
}
