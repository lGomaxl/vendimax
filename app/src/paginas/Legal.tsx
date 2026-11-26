// Términos y condiciones de VendiMax y política de privacidad de VendiMax (la plataforma, no de cada negocio).
// Públicas en /terminos y /privacidad, enlazadas en el pie de la landing y aceptadas al crear la cuenta.
// Las de cada negocio para sus clientes (tarjeta de sellos) son otras: /<negocio>/terminos y /<negocio>/privacidad.
// Salen de docs/terminos-vendimax-borrador.md, puesto al día con lo que hace la app hoy.
// OJO: es un texto base. Debe revisarlo un abogado (colombiano y, para México, mexicano) antes de darlo por definitivo.
// Si cambia algo de fondo: subir VERSION_LEGAL y la fecha de vigencia (la versión aceptada queda guardada en la cuenta).
import LogoVendiMax from '../componentes/LogoVendiMax'

export const VERSION_LEGAL = '2026-11-23'
const VIGENCIA = '23 de noviembre de 2026'

// Datos del titular y del plan. Lo que esté en null se muestra como [pendiente]: no publicar así.
export const TITULAR = {
  nombre: 'Andres David Gomez Burbano' as string | null,
  documento: 'C.C. 1.000.572.931' as string | null,
  ciudad: 'Ciudad de México, México' as string | null, // domicilio del titular (ciudad y país)
  correo: 'andresgomax0411@gmail.com' as string | null,
  whatsapp: '+57 319 587 1922' as string | null,
}
export const PLAN = {
  precioCO: '$50.000 COP al mes por negocio' as string | null,
  precioMX: '$250 MXN al mes por negocio' as string | null,
  pruebaDias: 30 as number | null, // un mes de prueba gratis (igual que la migración de suscripciones)
  medioPago: 'en México, cobro automático a tarjeta con Mercado Pago; en Colombia, pago mensual con Wompi (tarjeta, PSE, Nequi o Bancolombia)' as string | null,
  diasMora: 3, // días de gracia antes de bloquear ventas (igual que private.suscripcion_al_dia)
}

const falta = (v: string | number | null) => (v == null || v === '' ? '[pendiente]' : String(v))

export type VistaLegal = 'terminos' | 'privacidad'
export const RUTA_LEGAL: Record<VistaLegal, string> = { terminos: '/terminos', privacidad: '/privacidad' }

export function vistaLegal(): VistaLegal | undefined {
  const p = location.pathname.replace(/\/+$/, '')
  if (p === RUTA_LEGAL.terminos) return 'terminos'
  if (p === RUTA_LEGAL.privacidad) return 'privacidad'
}

export default function PaginaLegal({ vista }: { vista: VistaLegal }) {
  return (
    <div className="legal">
      <header className="legal-barra">
        <a href="/" aria-label="Ir al inicio de VendiMax">
          <LogoVendiMax tamano={26} />
        </a>
        <nav>
          <a href={RUTA_LEGAL.terminos} aria-current={vista === 'terminos' ? 'page' : undefined}>
            Términos
          </a>
          <a href={RUTA_LEGAL.privacidad} aria-current={vista === 'privacidad' ? 'page' : undefined}>
            Privacidad
          </a>
        </nav>
      </header>
      <article className="panel politica legal-texto">{vista === 'terminos' ? <Terminos /> : <Privacidad />}</article>
    </div>
  )
}

function Contacto() {
  return (
    <>
      correo <strong>{falta(TITULAR.correo)}</strong> o WhatsApp <strong>{falta(TITULAR.whatsapp)}</strong>
    </>
  )
}

function Terminos() {
  return (
    <>
      <h1>Términos y condiciones de VendiMax</h1>
      <p className="muted pequeno">Vigentes desde el {VIGENCIA}</p>
      <p>
        Estos términos regulan el uso de VendiMax. Al crear una cuenta los aceptas. Léelos: son cortos y están escritos
        para que se entiendan.
      </p>

      <h2>1. Quiénes somos</h2>
      <p>
        VendiMax es un servicio de <strong>{falta(TITULAR.nombre)}</strong>, persona natural, identificado con{' '}
        {falta(TITULAR.documento)} y domiciliado en {falta(TITULAR.ciudad)} ("VendiMax"). Contacto: <Contacto />.
      </p>
      <p>"El Negocio" es la persona o empresa que crea una cuenta en VendiMax para su negocio.</p>

      <h2>2. Qué es VendiMax</h2>
      <p>
        Un sistema en la nube para negocios de comida y negocios pequeños de Colombia y México. Incluye caja y ventas
        (también en el celular), inventario con recetas, egresos, reportes, plan de compras, tarjeta de sellos con código
        QR, recibos y comandas impresas, pantalla para el cliente, avisos y ventas por audio en Telegram, cobro con
        datáfono Mercado Pago Point y un asistente de ayuda con inteligencia artificial. Las funciones pueden cambiar o
        mejorar con el tiempo.
      </p>
      <p>
        <strong>VendiMax no es un sistema de facturación electrónica.</strong> Los recibos son comprobantes de venta, no
        facturas electrónicas de la DIAN ni CFDI del SAT. Cada Negocio responde por sus obligaciones tributarias y
        contables.
      </p>

      <h2>3. Cuenta y acceso</h2>
      <ul>
        <li>El Negocio debe dar datos reales al crear su cuenta y mantenerlos al día.</li>
        <li>
          El dueño responde por lo que se haga con su cuenta y con las de su equipo, por los PIN de sus cajeros y por los
          celulares de caja que vincule.
        </li>
        <li>Debe guardar sus contraseñas y PIN, y avisarnos si cree que alguien más los conoce.</li>
        <li>Para crear una cuenta hay que ser mayor de edad.</li>
      </ul>

      <h2>4. Precio y pagos</h2>
      <ul>
        <li>
          <strong>Precio:</strong> en Colombia, {falta(PLAN.precioCO)}; en México, {falta(PLAN.precioMX)}.
        </li>
        <li>
          <strong>Prueba gratis:</strong> {falta(PLAN.pruebaDias)} días desde que se crea el negocio. Al terminar, la cuenta
          sigue activa si se paga el primer mes. En México, si se activa el pago automático durante la prueba, el primer
          cobro llega cuando la prueba termina.
        </li>
        <li>
          <strong>Cobro:</strong> por mes anticipado: {falta(PLAN.medioPago)}. El pago automático se puede cancelar en
          Configuración → Suscripción; lo ya pagado sigue valiendo hasta el final del mes.
        </li>
        <li>
          <strong>Atraso:</strong> si el mes no se paga, hay {PLAN.diasMora} días de gracia. Después no se puede abrir caja
          ni registrar ventas, pero los datos se conservan y se pueden consultar. Al pagar, la cuenta se reactiva sola.
        </li>
        <li>
          <strong>Cambio de precio:</strong> se avisa con al menos 30 días. Si el Negocio no está de acuerdo, puede
          cancelar antes de que aplique.
        </li>
        <li>
          <strong>Reembolsos:</strong> no se devuelven meses ya pagados, salvo que VendiMax no haya prestado el servicio
          por causas propias.
        </li>
        <li>
          Los cobros que el Negocio hace a sus propios clientes con el datáfono van directo a su cuenta de Mercado Pago:
          VendiMax no recibe ni guarda ese dinero.
        </li>
      </ul>

      <h2>5. Los datos son del Negocio</h2>
      <p>
        Las ventas, los productos, el inventario, los egresos y la lista de clientes son del Negocio. VendiMax los usa solo
        para prestar el servicio, no los vende y no los usa para su propia publicidad. El Negocio puede pedir una copia en
        cualquier momento; las ventas se descargan en Excel desde Reportes.
      </p>
      <p>
        Sobre los datos personales de sus clientes (nombre, celular, cumpleaños y compras), el Negocio es el{' '}
        <strong>responsable</strong> y VendiMax es el <strong>encargado</strong> del tratamiento (Ley 1581 de 2012 en
        Colombia; Ley Federal de Protección de Datos Personales en Posesión de los Particulares en México). Esta sección es
        el contrato de transmisión o encargo que piden esas leyes.
      </p>
      <p>
        <strong>VendiMax se compromete a:</strong>
      </p>
      <ul>
        <li>Tratar esos datos solo para prestar el servicio y según las instrucciones del Negocio.</li>
        <li>
          Protegerlos con medidas razonables: cada negocio solo ve lo suyo, contraseñas cifradas y conexiones cifradas.
        </li>
        <li>Guardar confidencialidad, también después de terminado el servicio.</li>
        <li>Ayudar al Negocio a responder las consultas y reclamos de sus clientes.</li>
        <li>Avisar al Negocio sin demora si ocurre un incidente de seguridad que afecte sus datos.</li>
      </ul>
      <p>
        <strong>El Negocio se compromete a:</strong>
      </p>
      <ul>
        <li>
          Pedir la autorización o el consentimiento de sus clientes antes de registrarlos (VendiMax lo facilita con la
          casilla del registro por QR y la del formulario de la caja).
        </li>
        <li>Tener al día sus datos de contacto en el recibo, porque su política de datos los muestra.</li>
        <li>Atender las consultas y reclamos de sus clientes en los plazos de la ley.</li>
      </ul>
      <p>
        Los proveedores que usa VendiMax para funcionar están en la{' '}
        <a href={RUTA_LEGAL.privacidad}>política de privacidad</a>.
      </p>

      <h2>6. Disponibilidad y soporte</h2>
      <ul>
        <li>
          VendiMax hace lo razonable para que el servicio funcione todo el tiempo, pero no garantiza que nunca falle.
        </li>
        <li>
          Puede haber interrupciones por mantenimiento (en lo posible de madrugada y avisadas) o por fallas de los
          proveedores o del internet.
        </li>
        <li>
          Soporte: <Contacto />.
        </li>
      </ul>

      <h2>7. Uso correcto</h2>
      <p>
        El Negocio no puede usar VendiMax para actividades ilegales, intentar entrar a datos de otros negocios o atacar el
        sistema, revender el servicio sin permiso, ni copiar o desarmar el software. Si lo hace, VendiMax puede suspender o
        cerrar la cuenta.
      </p>

      <h2>8. Lo que VendiMax no garantiza</h2>
      <ul>
        <li>
          El plan de compras, los avisos de inventario y las cifras de ahorro de la página de inicio son estimaciones, no
          promesas. Las decisiones de compra son del Negocio.
        </li>
        <li>
          Las respuestas del asistente y la lectura de los audios las hace inteligencia artificial y pueden equivocarse.
          Las ventas por audio piden confirmación antes de registrarse.
        </li>
        <li>El cuadre de caja depende de lo que registren el Negocio y su equipo.</li>
        <li>
          Los servicios de terceros (Telegram, WhatsApp, Mercado Pago, la impresora) dependen de esos proveedores.
        </li>
      </ul>

      <h2>9. Límite de responsabilidad</h2>
      <p>
        En lo que permita la ley, la responsabilidad total de VendiMax frente al Negocio se limita a lo que el Negocio pagó
        en los 3 meses anteriores al hecho que causó el daño. VendiMax no responde por lucro cesante ni por daños
        indirectos. Este límite no aplica a daños causados con dolo o culpa grave.
      </p>

      <h2>10. Propiedad intelectual</h2>
      <p>
        El software, la marca y el diseño de VendiMax son de {falta(TITULAR.nombre)}. El Negocio puede usarlos mientras su
        cuenta esté activa y conserva sus propias marcas, logos y datos.
      </p>

      <h2>11. Duración y terminación</h2>
      <ul>
        <li>El servicio es mes a mes. El Negocio puede cancelar cuando quiera, avisando antes del siguiente cobro.</li>
        <li>
          VendiMax puede terminarlo avisando con 30 días, o de inmediato si hay un incumplimiento grave de estos términos.
        </li>
        <li>
          Al terminar, el Negocio tiene 30 días para pedir una copia de sus datos. Después se borran, salvo lo que deba
          conservarse por ley.
        </li>
      </ul>

      <h2>12. Cambios a estos términos</h2>
      <p>
        Los cambios importantes se avisan con al menos 15 días, por correo o dentro de la app. Si el Negocio sigue usando
        el servicio después de esa fecha, acepta los nuevos términos.
      </p>

      <h2>13. Ley aplicable</h2>
      <p>
        Para Negocios en México estos términos se rigen por las leyes de México y, para Negocios en Colombia, por las de
        Colombia, en especial las de protección de datos personales de cada país. Las diferencias se intentarán resolver
        primero de forma directa; si no se logra, las resolverán los jueces competentes de Ciudad de México, salvo que la
        ley del país del Negocio diga otra cosa.
      </p>
    </>
  )
}

function Privacidad() {
  return (
    <>
      <h1>Política de privacidad de VendiMax</h1>
      <p className="muted pequeno">Vigente desde el {VIGENCIA}</p>
      <p>
        Esta política explica qué datos guarda VendiMax de las personas que crean una cuenta y de sus equipos, para qué los
        usa y cómo ejercer tus derechos. Cumple la Ley 1581 de 2012 y el Decreto 1377 de 2013 (Colombia) y sirve como aviso
        de privacidad según la Ley Federal de Protección de Datos Personales en Posesión de los Particulares (México).
      </p>

      <h2>1. Responsable</h2>
      <p>
        {falta(TITULAR.nombre)}, {falta(TITULAR.documento)}, domiciliado en {falta(TITULAR.ciudad)}. Contacto
        para datos personales: <Contacto />.
      </p>

      <h2>2. Qué datos guardamos</h2>
      <ul>
        <li>De quien crea la cuenta: nombre, correo, celular, ciudad, nombre del negocio y contraseña (cifrada).</li>
        <li>Del equipo: correo de los encargados y nombre y PIN (cifrado) de los cajeros.</li>
        <li>
          Datos técnicos: fecha de aceptación de estos textos, dirección IP (para frenar abusos) y registros de uso
          necesarios para que el sistema funcione y sea seguro.
        </li>
      </ul>
      <p>
        No pedimos datos sensibles. Los datos de los clientes de cada negocio (tarjeta de sellos) son responsabilidad de ese
        negocio, y cada uno tiene su propia política en su página del QR. VendiMax solo los guarda por encargo.
      </p>

      <h2>3. Para qué los usamos</h2>
      <ul>
        <li>Crear y mantener tu cuenta, dejarte entrar y proteger el acceso.</li>
        <li>Prestar el servicio: caja, inventario, reportes, avisos y soporte.</li>
        <li>Enviarte correos necesarios del servicio (confirmar el correo, cambiar la contraseña, avisos de cambios).</li>
        <li>
          Cobrar el servicio. Los datos de tu tarjeta los recibe directamente Mercado Pago o Wompi: VendiMax nunca los ve
          ni los guarda.
        </li>
      </ul>
      <p>No vendemos tus datos ni los usamos para publicidad de terceros.</p>

      <h2>4. Con quién se comparten</h2>
      <p>Solo con los proveedores que hacen funcionar VendiMax, que pueden guardarlos o procesarlos fuera de tu país:</p>
      <ul>
        <li>Supabase: base de datos, cuentas e imágenes.</li>
        <li>Cloudflare: aloja la app.</li>
        <li>Telegram: avisos y ventas por audio, si los conectas.</li>
        <li>Google (Gemini): entiende los audios de venta y responde la ayuda.</li>
        <li>NVIDIA y DeepSeek: respaldo del asistente de ayuda.</li>
        <li>Mercado Pago: cobros con el datáfono Point, si lo conectas, y el pago de la suscripción en México.</li>
        <li>Wompi (Bancolombia): el pago de la suscripción en Colombia.</li>
      </ul>
      <p>
        Al asistente de ayuda solo se le envían las preguntas que escribes y la pantalla en la que estás, nunca tus ventas
        ni tus clientes. Aun así, no le escribas datos personales. También compartimos datos si una autoridad lo ordena
        conforme a la ley.
      </p>

      <h2>5. Tus derechos</h2>
      <p>
        Puedes conocer, actualizar, rectificar y pedir que se borren tus datos, revocar tu autorización y oponerte a un uso
        (derechos de habeas data en Colombia y derechos ARCO en México). Escríbenos a <Contacto /> diciendo quién eres y qué
        pides. Respondemos las consultas en máximo 10 días hábiles y los reclamos en máximo 15 días hábiles (en México, 20
        días). Si no quedas conforme, en Colombia puedes acudir a la Superintendencia de Industria y Comercio y en México a
        la autoridad de protección de datos.
      </p>

      <h2>6. Cuánto tiempo los guardamos</h2>
      <p>
        Mientras tu cuenta esté activa. Al cerrarla, tienes 30 días para pedir una copia y luego se borran, salvo lo que
        deba conservarse por ley.
      </p>

      <h2>7. Cookies y almacenamiento</h2>
      <p>
        VendiMax no usa cookies de publicidad ni de rastreo. Guarda en tu navegador solo lo necesario para funcionar: tu
        sesión, preferencias como el modo oscuro y una copia para trabajar sin internet. La primera vez que entras te lo
        avisamos y guardamos en tu navegador lo que elegiste. Con «Aceptar todas» las letras de la página se cargan desde
        Google Fonts, que recibe la dirección IP de tu equipo para entregarlas; con «Solo las necesarias» no se cargan y
        se usa la letra de tu equipo. Para cambiar tu elección, borra los datos de este sitio en tu navegador.
      </p>

      <h2>8. Cambios</h2>
      <p>
        Si esta política cambia en algo importante, te avisamos por correo o dentro de la app antes de que aplique. Ver
        también los <a href={RUTA_LEGAL.terminos}>términos y condiciones</a>.
      </p>
    </>
  )
}
