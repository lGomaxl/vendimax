import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useNube } from "../data/store";

// Solo el equipo admin de VendiMax: revisa la caja del celular desde el computador, en un marco del
// tamaño de un teléfono. Dueños, encargados y cajeros no ven el botón.
// El marco carga la misma app con ?vercelular=<negocio> (ver negocioVistaCelular en CajaMovil.tsx).
export default function VerComoCelular({ negocioId }: { negocioId: number }) {
  const { admin } = useNube();
  const [abierto, setAbierto] = useState(false);
  const [vuelta, setVuelta] = useState(0);

  useEffect(() => {
    if (!abierto) return;
    const tecla = (e: KeyboardEvent) => e.key === "Escape" && setAbierto(false);
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, [abierto]);

  if (!admin) return null;
  return (
    <>
      <button className="enlace volver" onClick={() => setAbierto(true)}>
        Ver como celular
      </button>
      {abierto &&
        createPortal(
          <div
            className="ver-celular"
            role="dialog"
            aria-modal="true"
            aria-label="Caja vista como celular"
            onClick={() => setAbierto(false)}
          >
            <div
              className="ver-celular-barra"
              onClick={(e) => e.stopPropagation()}
            >
              <button className="boton" onClick={() => setAbierto(false)}>
                ← Volver a la web
              </button>
              <button className="boton" onClick={() => setVuelta((v) => v + 1)}>
                Recargar
              </button>
            </div>
            <div
              className="ver-celular-telefono"
              onClick={(e) => e.stopPropagation()}
            >
              <iframe
                key={vuelta}
                src={`/?vercelular=${negocioId}`}
                title="Caja del celular"
              />
            </div>
            <p className="ver-celular-nota">
              Es la caja real: lo que registres aquí queda guardado.
            </p>
          </div>,
          document.body,
        )}
    </>
  );
}
