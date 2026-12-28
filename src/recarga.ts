// "Volver a cargar" después de anular desde Lo contado: deja anotado qué producto abrir y
// la pantalla Contar lo lee al montarse (verRecarga) y lo descarta (olvidarRecarga). Vive en memoria: si se recarga la
// página, el pedido se pierde y se busca el producto a mano.
export type PedidoRecarga = {
  sucursal_id: number;
  zona_id: number | null;
  tipo: "conteo" | "no_encontrado";
  codigo: string | null;
  nombre: string; // nombre del producto o descripción del no encontrado
};

let pedido: PedidoRecarga | null = null;

export function pedirRecarga(p: PedidoRecarga) {
  pedido = p;
}

// Sin efectos: se puede llamar más de una vez (React lo hace en desarrollo).
export function verRecarga(sucursalId: number, zonaId: number): PedidoRecarga | null {
  if (!pedido || pedido.sucursal_id !== sucursalId || (pedido.zona_id !== null && pedido.zona_id !== zonaId)) return null;
  return pedido;
}

export function olvidarRecarga() {
  pedido = null;
}
