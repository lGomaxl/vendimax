// Términos y condiciones de la tarjeta de fidelidad de un negocio. Pública en /<negocio>/terminos; el registro del QR
// la enlaza y se acepta con la misma casilla de la autorización de datos.
// Las reglas salen de la configuración del negocio (meta, premio, bono, mínimo) y de cómo funciona el sistema
// (sellosDe y tarjetaDe en data/store.ts, bloqueo de clave en la migración clave_tarjeta): si eso cambia, cambiar aquí.
// OJO: es un texto base. Debe revisarlo un abogado antes de darlo por definitivo.
import type { NegocioPublico } from '../data/publico'
import { DIAS_CODIGO } from '../data/sellos'
import { dinero } from '../formato'

export const VIGENCIA_TERMINOS = '10 de noviembre de 2026'

export default function TerminosTarjeta({ negocio }: { negocio: NegocioPublico }) {
  const { nombre, slug, contacto } = negocio
  const { meta, premio, bonoPrimera, minimo } = negocio.fidelidad
  const mx = negocio.pais === 'MX'
  const compraValida = minimo > 0 ? `toda compra de ${dinero(minimo)} o más` : 'toda compra'

  return (
    <article className="panel politica">
      <h1>Términos de la tarjeta de fidelidad</h1>
      <p className="muted pequeno">Vigentes desde el {VIGENCIA_TERMINOS}</p>

      <p>
        Estos términos explican cómo funciona la tarjeta de fidelidad de <strong>{nombre}</strong>. Al crear tu tarjeta
        los aceptas. La tarjeta es gratis y no te obliga a comprar nada.
      </p>

      <h2>Cómo ganas sellos</h2>
      <ul>
        <li>
          Suma sello {compraValida}. Las compras de menor valor quedan en tu historial pero no suman.
        </li>
        <li>
          Tu primera compra que sume cuenta {bonoPrimera === 1 ? '1 sello' : `${bonoPrimera} sellos`}; cada compra
          siguiente, 1 sello.
        </li>
        <li>
          Para sumar, pide en la caja el código de tu compra y escríbelo en tu tarjeta. Cada código sirve una sola vez y
          vence a los {DIAS_CODIGO} días.
        </li>
        <li>Si una compra se anula o se devuelve, sus sellos se descuentan.</li>
      </ul>

      <h2>Tu premio</h2>
      <ul>
        <li>
          Con {meta} sellos te ganas <strong>{premio.toLowerCase()}</strong>.
        </li>
        <li>Lo reclamas en la caja de {nombre} mostrando tu tarjeta llena. Al entregarlo, la tarjeta vuelve a empezar.</li>
        <li>Si ganas sellos de más con la tarjeta llena, se guardan para la siguiente.</li>
        <li>El premio no se cambia por dinero ni por otros productos, salvo que el negocio lo ofrezca.</li>
        <li>Los sellos no vencen mientras el programa esté vigente.</li>
      </ul>

      <h2>Tu tarjeta y tu clave</h2>
      <ul>
        <li>Hay una tarjeta por número de celular. Es personal y no se puede pasar a otra persona.</li>
        <li>
          Tu clave de 4 números protege tu tarjeta. Si la escribes mal 5 veces seguidas se pausa 15 minutos; con 10
          fallos se bloquea y en la caja te ponen una clave nueva.
        </li>
        <li>No compartas tu clave. {nombre} no responde por sellos o premios usados por alguien que la conocía.</li>
      </ul>

      <h2>Uso indebido</h2>
      <p>
        Si hay fraude, como códigos ajenos, varias tarjetas de la misma persona o fallas aprovechadas a propósito, {nombre}{' '}
        puede quitar los sellos mal ganados o cerrar la tarjeta.
      </p>

      <h2>Cambios y fin del programa</h2>
      <p>
        {nombre} puede cambiar el premio, la cantidad de sellos o estas reglas, y también terminar el programa. Lo avisará
        en el negocio y en esta página antes de que el cambio aplique. Los premios ya completos al momento del aviso se
        podrán reclamar con las reglas anteriores.
      </p>

      <h2>Tus datos y contacto</h2>
      <p>
        Tus datos se tratan según {mx ? 'el' : 'la'}{' '}
        <a href={`/${slug}/privacidad`}>{mx ? 'aviso de privacidad' : 'política de tratamiento de datos'}</a>. Para dudas o
        reclamos sobre la tarjeta, pregunta en la caja de {nombre}
        {contacto.telefono ? ` o llama al ${contacto.telefono}` : ''}.{' '}
        {mx
          ? 'Estos términos se rigen por las leyes de los Estados Unidos Mexicanos, incluida la Ley Federal de Protección al Consumidor; si no quedas conforme, puedes acudir a la Procuraduría Federal del Consumidor (Profeco).'
          : 'Estos términos se rigen por las leyes de Colombia, incluido el Estatuto del Consumidor (Ley 1480 de 2011).'}
      </p>

      <p className="centrado">
        <a className="boton" href={`/${slug}/registro`}>
          Volver a la tarjeta
        </a>
      </p>
    </article>
  )
}
