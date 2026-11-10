// Política de tratamiento de datos personales de un negocio (Ley 1581 de 2012, Decreto 1377 de 2013).
// Pública en /<negocio>/privacidad; el registro del QR la enlaza y pide aceptarla.
// El responsable es el negocio (con los datos de su recibo); VendiMax es el encargado que guarda la información.
// OJO: es un texto base. Debe revisarlo un abogado antes de darlo por definitivo.
// Negocios de México: AvisoPrivacidadMX (Ley Federal de Protección de Datos Personales en Posesión de los
// Particulares de 2025). También es BORRADOR: falta que lo revise un abogado mexicano.
import type { NegocioPublico } from '../data/publico'

export const VIGENCIA_POLITICA = '10 de noviembre de 2026'

export default function PoliticaDatos({ negocio }: { negocio: NegocioPublico }) {
  if (negocio.pais === 'MX') return <AvisoPrivacidadMX negocio={negocio} />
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

// Aviso de privacidad integral para negocios de México. BORRADOR pendiente de revisión por un abogado mexicano.
function AvisoPrivacidadMX({ negocio }: { negocio: NegocioPublico }) {
  const { nombre, contacto, slug } = negocio
  const domicilio = contacto.direccion ? `con domicilio en ${contacto.direccion}` : 'con domicilio en su establecimiento'
  const rfc = contacto.nit ? `, RFC ${contacto.nit}` : ''
  const canal = contacto.telefono
    ? `en la caja de ${nombre} o al teléfono ${contacto.telefono}`
    : `directamente en la caja de ${nombre}`

  return (
    <article className="panel politica">
      <h1>Aviso de privacidad</h1>
      <p className="muted pequeno">Última actualización: {VIGENCIA_POLITICA}</p>

      <h2>¿Quién es responsable de tus datos?</h2>
      <p>
        <strong>{nombre}</strong>
        {rfc}, {domicilio}, es responsable del tratamiento de tus datos personales.
      </p>
      <p>
        {nombre} usa <strong>VendiMax</strong>, un sistema de ventas en la nube, para guardar la información de su
        tarjeta de fidelidad. VendiMax actúa como encargado: solo trata los datos por cuenta de {nombre} y para lo que
        dice este aviso.
      </p>

      <h2>¿Qué datos personales usamos?</h2>
      <ul>
        <li>Datos de identificación y contacto: tu nombre y tu número de celular.</li>
        <li>Tu fecha de cumpleaños (día y mes), solo si decides darla.</li>
        <li>La clave de 4 números de tu tarjeta. Se guarda cifrada: nadie la puede leer, ni el negocio.</li>
        <li>Las compras que asocias a tu tarjeta (fecha, valor y productos) y los premios que reclamas.</li>
      </ul>
      <p>No usamos datos personales sensibles (salud, origen étnico, creencias, datos biométricos ni similares).</p>

      <h2>¿Para qué los usamos?</h2>
      <p>Finalidades necesarias para darte el servicio de la tarjeta:</p>
      <ul>
        <li>Crear y manejar tu tarjeta de fidelidad: sumar sellos, entregarte premios y reconocerte en la caja.</li>
        <li>Contactarte por WhatsApp, mensaje o llamada sobre tu tarjeta y tus premios.</li>
      </ul>
      <p>Finalidades adicionales, que no son necesarias para la tarjeta:</p>
      <ul>
        <li>Enviarte promociones de {nombre} y un detalle en tu cumpleaños.</li>
        <li>Saber qué se vende más y mejorar el servicio, con cifras generales que no te identifican.</li>
      </ul>
      <p>
        Si no quieres que usemos tus datos para las finalidades adicionales, puedes decirlo {canal} en cualquier
        momento. Negarte no afecta tu tarjeta.
      </p>

      <h2>¿Con quién compartimos tus datos?</h2>
      <p>
        No vendemos ni transferimos tus datos a otras empresas para su publicidad. Solo los comunicamos a los
        proveedores que nos dan el servicio (VendiMax y sus proveedores de nube, que pueden tener servidores fuera de
        México), que los tratan por cuenta de {nombre} y con medidas de seguridad adecuadas, y a autoridades cuando la
        ley lo exija.
      </p>

      <h2>Tus derechos ARCO</h2>
      <p>
        Tienes derecho a <strong>Acceder</strong> a tus datos, <strong>Rectificarlos</strong> si están mal,{' '}
        <strong>Cancelarlos</strong> (pedir que los borremos) y <strong>Oponerte</strong> a que los usemos para ciertos
        fines. También puedes revocar tu consentimiento.
      </p>
      <p>
        Pídelo {canal}, diciendo tu nombre, tu celular registrado y qué quieres hacer. Te responderemos en un plazo
        máximo de 20 días hábiles y, si procede, lo haremos efectivo en los 15 días hábiles siguientes. Si no quedas
        conforme, puedes acudir a la autoridad de protección de datos personales.
      </p>

      <h2>Seguridad y conservación</h2>
      <p>
        Solo el personal de {nombre} que maneja la caja puede ver tus datos. La información viaja cifrada. Conservamos
        tus datos mientras tengas la tarjeta o hasta que pidas cancelarlos.
      </p>

      <h2>Menores de edad</h2>
      <p>Si eres menor de edad, regístrate con permiso de tu mamá, papá o tutor.</p>

      <h2>Cambios a este aviso</h2>
      <p>Si cambiamos este aviso, lo publicaremos en esta misma página con su nueva fecha.</p>

      <p className="centrado">
        <a className="boton" href={`/${slug}/registro`}>
          Volver a la tarjeta
        </a>
      </p>
    </article>
  )
}
