import { useEffect, useRef, useState } from "react";

type Detector = {
  detect(fuente: HTMLVideoElement): Promise<{ rawValue: string }[]>;
};

type DetectorNativo = {
  new (opciones: { formats: string[] }): Detector;
  getSupportedFormats(): Promise<string[]>;
};

const FORMATOS = [
  "ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "code_93", "itf", "codabar", "qr_code",
] as const;

// Usa el lector nativo del navegador (Chrome en Android) y, si no existe
// (Safari en iPhone), carga uno en WebAssembly que se sirve desde la propia app.
async function crearDetector(): Promise<Detector> {
  const Nativo = (globalThis as { BarcodeDetector?: DetectorNativo }).BarcodeDetector;
  if (Nativo) {
    const soportados = await Nativo.getSupportedFormats();
    const formatos = FORMATOS.filter((f) => soportados.includes(f));
    if (formatos.length > 0) return new Nativo({ formats: formatos });
  }

  const [{ BarcodeDetector, setZXingModuleOverrides }, { default: wasmUrl }] = await Promise.all([
    import("barcode-detector/ponyfill"),
    import("zxing-wasm/reader/zxing_reader.wasm?url"),
  ]);
  setZXingModuleOverrides({
    locateFile: (ruta: string, prefijo: string) => (ruta.endsWith(".wasm") ? wasmUrl : prefijo + ruta),
  });
  return new BarcodeDetector({ formats: [...FORMATOS] });
}

function mensajeDeError(e: unknown): string {
  if (!navigator.mediaDevices?.getUserMedia) {
    return "Este navegador no permite usar la cámara aquí. La app tiene que abrirse con https://.";
  }
  if (e instanceof DOMException) {
    if (e.name === "NotAllowedError") return "No hay permiso para usar la cámara. Habilitalo en la configuración del navegador.";
    if (e.name === "NotFoundError") return "No se encontró ninguna cámara.";
    if (e.name === "NotReadableError") return "La cámara está siendo usada por otra app.";
  }
  return "No se pudo abrir la cámara.";
}

type Props = {
  onDetectado: (codigo: string) => void;
  onCerrar: () => void;
};

export function Escaner({ onDetectado, onCerrar }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [listo, setListo] = useState(false);

  // Se guarda en una ref para no reiniciar la cámara si el padre cambia la función.
  const onDetectadoRef = useRef(onDetectado);
  useEffect(() => {
    onDetectadoRef.current = onDetectado;
  });

  useEffect(() => {
    let cancelado = false;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function iniciar() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("sin getUserMedia");
        const [detector, s] = await Promise.all([
          crearDetector(),
          navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
            audio: false,
          }),
        ]);
        stream = s;
        if (cancelado) return;

        const video = videoRef.current!;
        video.srcObject = s;
        await video.play();
        if (cancelado) return;
        setListo(true);

        const buscar = async () => {
          if (cancelado) return;
          try {
            if (video.readyState >= 2) {
              const [encontrado] = await detector.detect(video);
              const valor = encontrado?.rawValue.trim();
              if (valor && !cancelado) {
                navigator.vibrate?.(80);
                onDetectadoRef.current(valor);
                return;
              }
            }
          } catch {
            // Un cuadro que no se pudo leer: se sigue con el próximo.
          }
          timer = setTimeout(buscar, 150);
        };
        buscar();
      } catch (e) {
        if (!cancelado) setError(mensajeDeError(e));
      }
    }

    iniciar();
    return () => {
      cancelado = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  return (
    <div className="escaner" role="dialog" aria-label="Escanear código">
      <video ref={videoRef} className="escaner-video" playsInline muted />
      {!error && <div className="escaner-marco" aria-hidden="true" />}
      <p className="escaner-ayuda">
        {error ?? (listo ? "Apuntá al código de barras" : "Abriendo la cámara…")}
      </p>
      <div className="barra-inferior">
        <button type="button" className="boton boton-secundario" onClick={onCerrar}>
          {error ? "Volver y tipear el código" : "Cancelar"}
        </button>
      </div>
    </div>
  );
}
