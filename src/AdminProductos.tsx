import { useEffect, useState } from "react";
import {
  importarProductosLote, obtenerEstadoCatalogo, obtenerEstadoExistencias, subirExistenciasLote, type Sucursal,
} from "./api";
import {
  decodificarCsv, leerCsvExistencias, leerCsvProductos, type ResultadoExistencias, type ResultadoProductos,
} from "./csvProductos";
import { actualizarCatalogo } from "./sincronizacion";
import { formatoNumero, mensaje } from "./util";

const TANDA = 500;

const formatoFecha = new Intl.DateTimeFormat("es-PY", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const fechaLocal = (utc: string) => formatoFecha.format(new Date(`${utc.replace(" ", "T")}Z`));

async function leerArchivo(archivo: File): Promise<string> {
  return decodificarCsv(new Uint8Array(await archivo.arrayBuffer()));
}

// Productos: subir la lista de productos y las existencias que exporta Startsoft.
export function AdminProductos({ sucursal }: { sucursal: Sucursal }) {
  return (
    <>
      <CargaProductos />
      <CargaExistencias sucursal={sucursal} />
    </>
  );
}

function Progreso({ hecho, total }: { hecho: number; total: number }) {
  return (
    <div className="progreso" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={hecho}>
      <div className="progreso-barra" style={{ width: `${total ? (100 * hecho) / total : 0}%` }} />
      <span>{formatoNumero.format(hecho)} de {formatoNumero.format(total)}</span>
    </div>
  );
}

function CargaProductos() {
  const [estado, setEstado] = useState<{ productos: number; con_barras: number; sin_costo: number } | null>(null);
  const [leido, setLeido] = useState<{ nombre: string; r: ResultadoProductos } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [progreso, setProgreso] = useState<{ hecho: number; total: number } | null>(null);
  const [recarga, setRecarga] = useState(0);

  useEffect(() => {
    let vigente = true;
    obtenerEstadoCatalogo().then((e) => vigente && setEstado(e)).catch(() => {});
    return () => {
      vigente = false;
    };
  }, [recarga]);

  async function elegir(archivo: File | undefined) {
    setError(null);
    setAviso(null);
    setLeido(null);
    if (!archivo) return;
    try {
      setLeido({ nombre: archivo.name, r: leerCsvProductos(await leerArchivo(archivo)) });
    } catch (e) {
      setError(mensaje(e));
    }
  }

  async function importar() {
    if (!leido || progreso) return;
    const { productos } = leido.r;
    setProgreso({ hecho: 0, total: productos.length });
    setError(null);
    try {
      for (let i = 0; i < productos.length; i += TANDA) {
        await importarProductosLote(productos.slice(i, i + TANDA));
        setProgreso({ hecho: Math.min(i + TANDA, productos.length), total: productos.length });
      }
      setAviso(
        `Listo: ${formatoNumero.format(productos.length)} productos actualizados. Los celulares toman el catálogo nuevo la próxima vez que abran la app con conexión.`,
      );
      setLeido(null);
      setRecarga((k) => k + 1);
      void actualizarCatalogo();
    } catch (e) {
      setError(`${mensaje(e)} Lo ya enviado quedó guardado; podés volver a importar el archivo entero sin problema.`);
    } finally {
      setProgreso(null);
    }
  }

  const r = leido?.r;
  return (
    <section className="seccion tarjeta formulario">
      <h2 className="seccion-titulo">Lista de productos de Startsoft</h2>
      {estado && (
        <p className="detalle">
          Hoy hay <strong>{formatoNumero.format(estado.productos)}</strong> productos ·{" "}
          {formatoNumero.format(estado.con_barras)} con código de barras · {formatoNumero.format(estado.sin_costo)} con
          costo 0 o vacío.
        </p>
      )}
      <p className="detalle">
        Subí el CSV de productos que exporta Startsoft. Los productos que ya existen se actualizan; si el archivo no trae
        impuesto, costo, precio o código de barras, se mantiene lo anterior. Los costos corregidos en la app no se tocan.
      </p>
      <input className="control-archivo" type="file" accept=".csv,text/csv" onChange={(e) => void elegir(e.target.files?.[0])} />
      {error && <p className="aviso aviso-error" role="alert">{error}</p>}
      {aviso && <p className="aviso aviso-ok" role="status">{aviso}</p>}
      {r && (
        <>
          <p className="detalle">
            <strong>{leido.nombre}</strong>: {formatoNumero.format(r.productos.length)} productos.
            {r.sinCodigo + r.sinNombre > 0 && <> Se saltean {r.sinCodigo + r.sinNombre} filas sin código o descripción.</>}
            {r.repetidos > 0 && <> {r.repetidos} códigos repetidos (queda la última fila).</>}
            {r.codificacionArreglada > 0 && <> Se corrigen los acentos de {r.codificacionArreglada} nombres.</>}
          </p>
          <ul className="columnas-csv">
            {Object.entries(r.columnas).map(([campo, columna]) => (
              <li key={campo}>
                <span>{campo.replace("_", " ")}</span>
                <span className={columna ? "" : "sin-columna"}>{columna ?? "no viene"}</span>
              </li>
            ))}
          </ul>
          {r.numerosInvalidos.length > 0 && (
            <p className="aviso aviso-pendiente">
              {r.numerosInvalidos.length} valores no se entendieron y quedan vacíos (por ejemplo{" "}
              {r.numerosInvalidos.slice(0, 3).join("; ")}).
            </p>
          )}
          {progreso ? (
            <Progreso {...progreso} />
          ) : (
            <button type="button" className="boton" onClick={() => void importar()}>
              Importar {formatoNumero.format(r.productos.length)} productos
            </button>
          )}
        </>
      )}
    </section>
  );
}

function CargaExistencias({ sucursal }: { sucursal: Sucursal }) {
  const [estado, setEstado] = useState<{ productos: number; actualizado_en: string | null; desconocidos: number | null } | null>(null);
  const [leido, setLeido] = useState<{ nombre: string; r: ResultadoExistencias } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [progreso, setProgreso] = useState<{ hecho: number; total: number } | null>(null);
  const [recarga, setRecarga] = useState(0);

  useEffect(() => {
    let vigente = true;
    obtenerEstadoExistencias(sucursal.id).then((e) => vigente && setEstado(e)).catch(() => {});
    return () => {
      vigente = false;
    };
  }, [sucursal.id, recarga]);

  async function elegir(archivo: File | undefined) {
    setError(null);
    setAviso(null);
    setLeido(null);
    if (!archivo) return;
    try {
      setLeido({ nombre: archivo.name, r: leerCsvExistencias(await leerArchivo(archivo)) });
    } catch (e) {
      setError(mensaje(e));
    }
  }

  async function subir() {
    if (!leido || progreso) return;
    const { filas } = leido.r;
    if (
      estado?.productos &&
      !window.confirm(`Esto reemplaza las ${formatoNumero.format(estado.productos)} existencias cargadas de ${sucursal.nombre}. ¿Seguir?`)
    ) {
      return;
    }
    setProgreso({ hecho: 0, total: filas.length });
    setError(null);
    try {
      for (let i = 0; i < filas.length; i += TANDA) {
        await subirExistenciasLote(sucursal.id, filas.slice(i, i + TANDA), i === 0);
        setProgreso({ hecho: Math.min(i + TANDA, filas.length), total: filas.length });
      }
      setAviso(`Listo: existencias de ${formatoNumero.format(filas.length)} productos en ${sucursal.nombre}.`);
      setLeido(null);
      setRecarga((k) => k + 1);
    } catch (e) {
      setError(`${mensaje(e)} Volvé a subir el archivo entero.`);
    } finally {
      setProgreso(null);
    }
  }

  return (
    <section className="seccion tarjeta formulario">
      <h2 className="seccion-titulo">Existencias de Startsoft · {sucursal.nombre}</h2>
      <p className="detalle">
        El stock que figura en Startsoft para esta sucursal, para comparar con lo contado en el Resumen. Subilo justo
        antes de empezar a contar (con el corte de movimientos).
      </p>
      {estado && (
        <p className="detalle">
          {estado.productos > 0 ? (
            <>
              Cargadas: <strong>{formatoNumero.format(estado.productos)}</strong> productos
              {estado.actualizado_en && <>, del {fechaLocal(estado.actualizado_en)}</>}
              {estado.desconocidos ? <> ({estado.desconocidos} con códigos que no están en el catálogo)</> : null}.
            </>
          ) : (
            "Todavía no hay existencias cargadas para esta sucursal."
          )}
        </p>
      )}
      <input className="control-archivo" type="file" accept=".csv,text/csv" onChange={(e) => void elegir(e.target.files?.[0])} />
      {error && <p className="aviso aviso-error" role="alert">{error}</p>}
      {aviso && <p className="aviso aviso-ok" role="status">{aviso}</p>}
      {leido && (
        <>
          <p className="detalle">
            <strong>{leido.nombre}</strong>: {formatoNumero.format(leido.r.filas.length)} productos (columnas «
            {leido.r.columnas.codigo}» y «{leido.r.columnas.existencia}»).
            {leido.r.invalidas.length > 0 && <> {leido.r.invalidas.length} filas con cantidad ilegible se saltean.</>}
          </p>
          {progreso ? (
            <Progreso {...progreso} />
          ) : (
            <button type="button" className="boton" onClick={() => void subir()}>Subir existencias</button>
          )}
        </>
      )}
    </section>
  );
}
