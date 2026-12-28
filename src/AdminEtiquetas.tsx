import { useEffect, useState } from "react";
import type { Producto } from "./api";
import { buscarProductos, normalizar, type Resultado } from "./busqueda";
import { sePuedeCodificar, svgCode128 } from "./code128";

type Elegido = { producto: Producto; copias: number };
type Tamano = "chica" | "grande";

// Etiquetas: hoja para imprimir con el código de barras del código interno de cada
// producto, para los que no traen código de barras de fábrica.
export function AdminEtiquetas() {
  const [consulta, setConsulta] = useState("");
  const [resultado, setResultado] = useState<{ consulta: string; r: Resultado } | null>(null);
  const [elegidos, setElegidos] = useState<Elegido[]>([]);
  const [tamano, setTamano] = useState<Tamano>("chica");

  const normalizada = normalizar(consulta);
  useEffect(() => {
    if (normalizada.length < 2) return;
    let vigente = true;
    const t = setTimeout(() => {
      void buscarProductos(normalizada, 20).then((r) => vigente && setResultado({ consulta: normalizada, r }));
    }, 150);
    return () => {
      vigente = false;
      clearTimeout(t);
    };
  }, [normalizada]);
  const resultados = normalizada.length >= 2 && resultado?.consulta === normalizada ? resultado.r.productos : [];

  function agregar(productos: Producto[]) {
    setElegidos((actual) => {
      const nuevos = productos.filter((p) => !actual.some((e) => e.producto.codigo === p.codigo));
      return [...actual, ...nuevos.map((producto) => ({ producto, copias: 1 }))];
    });
  }

  const etiquetas = elegidos.flatMap((e) => Array.from({ length: e.copias }, () => e.producto));
  const noSe = elegidos.filter((e) => !sePuedeCodificar(e.producto.codigo));

  return (
    <>
      <p className="detalle">
        Para productos sin código de barras de fábrica: se imprime el código interno de Startsoft como código de barras
        (Code 128), que la cámara de la app lee igual. Buscá los productos, elegí cuántas copias e imprimí en A4.
      </p>
      <input
        className="control"
        type="search"
        value={consulta}
        onChange={(e) => setConsulta(e.target.value)}
        placeholder="Buscar productos por código o nombre…"
      />
      {resultados.length > 0 && (
        <>
          <ul className="lista">
            {resultados.map((p) => (
              <li key={p.codigo}>
                <button type="button" className="item item-boton" onClick={() => agregar([p])}>
                  <span className="item-texto">
                    <span className="item-nombre">{p.nombre}</span>
                    <span className="item-detalle">
                      <span className="codigo">{p.codigo}</span>
                      {p.codigo_barras ? <> · ya tiene código de barras ({p.codigo_barras})</> : null}
                    </span>
                  </span>
                  <span className="enlace">Agregar</span>
                </button>
              </li>
            ))}
          </ul>
          <button type="button" className="enlace" onClick={() => agregar(resultados)}>
            Agregar los {resultados.length} resultados
          </button>
        </>
      )}

      {elegidos.length > 0 && (
        <section className="seccion">
          <h2 className="seccion-titulo">Para imprimir ({etiquetas.length} etiquetas)</h2>
          <ul className="lista">
            {elegidos.map((e) => (
              <li key={e.producto.codigo} className="item">
                <div className="item-texto">
                  <p className="item-nombre">{e.producto.nombre}</p>
                  <p className="item-detalle"><span className="codigo">{e.producto.codigo}</span></p>
                </div>
                <input
                  className="control control-copias"
                  type="number"
                  min={0}
                  max={200}
                  value={e.copias}
                  aria-label={`Copias de ${e.producto.nombre}`}
                  onChange={(ev) => {
                    const copias = Math.max(0, Math.min(200, Number(ev.target.value) || 0));
                    setElegidos((lista) => lista.map((x) => (x === e ? { ...x, copias } : x)));
                  }}
                />
                <button
                  type="button"
                  className="enlace enlace-peligro"
                  onClick={() => setElegidos((lista) => lista.filter((x) => x !== e))}
                >
                  Quitar
                </button>
              </li>
            ))}
          </ul>
          {noSe.length > 0 && (
            <p className="aviso aviso-pendiente">
              {noSe.map((e) => e.producto.codigo).join(", ")}: el código tiene caracteres que no entran en un código de
              barras; la etiqueta sale solo con el texto.
            </p>
          )}
          <label className="campo">
            <span className="etiqueta">Tamaño</span>
            <select className="control" value={tamano} onChange={(ev) => setTamano(ev.target.value as Tamano)}>
              <option value="chica">Chica (3 por fila, 24 por hoja)</option>
              <option value="grande">Grande (2 por fila, 12 por hoja)</option>
            </select>
          </label>
          <div className="fila">
            <button type="button" className="boton" disabled={etiquetas.length === 0} onClick={() => window.print()}>
              Imprimir
            </button>
            <button type="button" className="boton boton-claro" onClick={() => setElegidos([])}>Vaciar</button>
          </div>
          <p className="detalle">Vista previa:</p>
        </section>
      )}

      {etiquetas.length > 0 && (
        <div className={`hoja-etiquetas hoja-${tamano}`}>
          {etiquetas.map((p, i) => (
            <div key={`${p.codigo}-${i}`} className="etiqueta-impresa">
              {sePuedeCodificar(p.codigo) && (
                <div className="etiqueta-barras" dangerouslySetInnerHTML={{ __html: svgCode128(p.codigo) }} />
              )}
              <div className="etiqueta-codigo">{p.codigo}</div>
              <div className="etiqueta-nombre">{p.nombre}</div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
