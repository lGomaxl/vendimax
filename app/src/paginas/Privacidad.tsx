// Política de tratamiento de datos personales de un negocio (Ley 1581 de 2012, Decreto 1377 de 2013).
// Pública en /<negocio>/privacidad; el registro del QR la enlaza y pide aceptarla.
// El responsable es el negocio (con los datos de su recibo); VendiMax es el encargado que guarda la información.
// OJO: es un texto base. Debe revisarlo un abogado antes de darlo por definitivo.
import type { NegocioPublico } from '../data/publico'

export const VIGENCIA_POLITICA = '10 de noviembre de 2026'

export default function PoliticaDatos({ negocio }: { negocio: NegocioPublico }) {
  const { nombre, contacto, slug } = negocio
  const datos = [
    contacto.nit && `NIT ${contacto.nit}`,
    contacto.direccion,
    contacto.telefono && `teléfono ${contacto.telefono}`,
  ].filter(Boolean)
  const canal = contacto.telefono
    ? `en la caja de ${nombre} o al teléfono ${contacto.telefono}`
    : `directamente en la caja de ${nombre}`

  return (
    <article className="panel politica">
      <h1>Política de tratamiento de datos personales</h1>
      <p className="muted pequeno">Vigente desde el {VIGENCIA_POLITICA}</p>

      <h2>¿Quién es responsable de tus datos?</h2>
      <p>
        <strong>{nombre}</strong>
        {datos.length > 0 && <>, {datos.join(', ')}</>}. Es quien decide para qué se usan tus datos.
      </p>
      <p>
        {nombre} usa <strong>VendiMax</strong>, un sistema de ventas en la nube, para guardar la información de su
        tarjeta de fidelidad. VendiMax actúa como encargado: solo trata los datos por cuenta de {nombre} y para lo que
        dice esta política.
      </p>

      <h2>¿Qué datos recogemos?</h2>
      <ul>
        <li>Tu nombre y tu número de celular.</li>
        <li>Tu fecha de cumpleaños (día y mes), solo si decides darla.</li>
        <li>La clave de 4 números de tu tarjeta. Se guarda cifrada: nadie la puede leer, ni el negocio.</li>
        <li>Las compras que asocias a tu tarjeta (fecha, valor y productos) y los premios que reclamas.</li>
      </ul>
      <p>No pedimos datos sensibles (salud, origen étnico, creencias, datos biométricos ni similares).</p>

      <h2>¿Para qué los usamos?</h2>
      <ul>
        <li>Crear y manejar tu tarjeta de fidelidad: sumar sellos, entregarte premios y reconocerte en la caja.</li>
        <li>Contactarte por WhatsApp, mensaje o llamada sobre tu tarjeta, tus premios y tu detalle de cumpleaños.</li>
        <li>Enviarte beneficios y promociones de {nombre}. Puedes pedir que no te las envíen cuando quieras.</li>
        <li>Saber qué se vende más y mejorar el servicio, con cifras generales que no te identifican.</li>
      </ul>
      <p>Tus datos no se venden ni se entregan a otras empresas para su publicidad.</p>

      <h2>Tus derechos</h2>
      <p>Como titular de los datos tienes derecho a:</p>
      <ul>
        <li>Conocer, actualizar y corregir tus datos.</li>
        <li>Pedir prueba de la autorización que diste.</li>
        <li>Saber cómo se han usado tus datos.</li>
        <li>Revocar la autorización y pedir que borren tus datos, cuando no exista un deber legal de conservarlos.</li>
        <li>Consultar tus datos gratis.</li>
        <li>Presentar quejas ante la Superintendencia de Industria y Comercio (SIC), después de hacer tu reclamo al negocio.</li>
      </ul>

      <h2>¿Cómo ejercerlos?</h2>
      <p>
        Pídelo {canal}. Las consultas se responden en máximo 10 días hábiles y los reclamos (corregir, actualizar o
        borrar) en máximo 15 días hábiles, como manda la ley.
      </p>

      <h2>Seguridad y conservación</h2>
      <p>
        Solo el personal de {nombre} que maneja la caja puede ver tus datos. La información viaja cifrada y se guarda en
        servidores de proveedores de nube que pueden estar fuera de Colombia, con medidas de seguridad adecuadas.
        Conservamos tus datos mientras tengas la tarjeta o hasta que pidas borrarlos.
      </p>

      <h2>Menores de edad</h2>
      <p>Si eres menor de edad, regístrate con permiso de tu mamá, papá o acudiente.</p>

      <p className="centrado">
        <a className="boton" href={`/${slug}/registro`}>
          Volver a la tarjeta
        </a>
      </p>
    </article>
  )
}
