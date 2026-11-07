// Panel "Por pedir" de un punto: lo que está bajo el mínimo y el botón que abre WhatsApp con el pedido escrito para el dueño.
import { useNegocio } from '../data/store'
import { cantidadLegible, linkWhatsApp, mensajePedido, numeroWhatsApp, porPedir } from '../pedidoInventario'

export default function PedidoWhatsApp({ puntoId, conTitulo = true }: { puntoId: number; conTitulo?: boolean }) {
  const negocio = useNegocio()
  if (!negocio) return null
  const punto = negocio.datos.puntos.find((p) => p.id === puntoId)
  const varios = negocio.datos.puntos.length > 1
  const lista = porPedir(negocio, puntoId)
  if (lista.length === 0) return null
  const texto = mensajePedido(negocio, varios ? punto?.nombre : undefined, lista)
  const conNumero = numeroWhatsApp(negocio.telefono) != null

  return (
    <div className="panel pedido-wa">
      {conTitulo && (
        <h2 className="subtitulo">
          Por pedir{varios && punto ? ` · ${punto.nombre}` : ''} <span className="muted pequeno">({lista.length})</span>
        </h2>
      )}
      {lista.map(({ insumo: i, hay, minimo, pedir }) => (
        <div key={i.id} className="linea-detalle">
          <span>
            {i.nombre}{' '}
            <span className={`pequeno ${hay <= 0 ? 'texto-falta' : 'muted'}`}>
              {hay <= 0 ? 'agotado' : `hay ${cantidadLegible(hay, i.unidad)}`}
              {minimo != null && ` · mínimo ${cantidadLegible(minimo, i.unidad)}`}
            </span>
          </span>
          <strong>{pedir > 0 ? cantidadLegible(pedir, i.unidad) : '—'}</strong>
        </div>
      ))}
      <div className="en-fila pedido-wa-acciones">
        <a className="boton primario boton-wa" href={linkWhatsApp(texto, negocio.telefono)} target="_blank" rel="noopener noreferrer">
          📲 {conNumero ? 'Enviar pedido al dueño por WhatsApp' : 'Enviar pedido por WhatsApp'}
        </a>
        {!conNumero && (
          <span className="muted pequeno">Pon el WhatsApp del dueño en Configuración para que llegue directo.</span>
        )}
      </div>
    </div>
  )
}
