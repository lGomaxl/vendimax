// Manual del botón de Ayuda: uso básico + errores comunes.
// Sin IA se busca por palabras; con IA (Gemini, worker/index.ts) este mismo texto es su manual.
// Mantenerlo fiel a cómo funciona la app: si cambia una regla, cambiar aquí también.

export interface Articulo {
  id: string
  titulo: string
  // Secciones donde se sugiere primero ('' = Inicio, 'panel' = página principal de VendiMax)
  pantallas: string[]
  // Palabras con que la gente lo pregunta (sin tildes, en minúscula)
  palabras: string[]
  respuesta: string
  pasos?: string[]
  // Sección a la que lleva el botón "Ir a…"
  ir?: { ruta: string; nombre: string }
}

export const ARTICULOS: Articulo[] = [
  // ——— Uso básico ———
  {
    id: 'registrar-venta',
    titulo: 'Cómo registrar una venta',
    pantallas: ['caja-movil', 'ventas', ''],
    palabras: ['registrar', 'registro', 'vender', 'venta', 'cobrar', 'nueva', 'pedido', 'facturar', 'cobro'],
    respuesta:
      'Las ventas se registran en Ventas, y solo con la caja del punto abierta (si está cerrada, ahí mismo te pide abrirla con la base). Al cobrar, el inventario se descuenta solo según la receta de cada producto.',
    pasos: [
      'Ve a Ventas. Si la caja está cerrada, escribe la base de efectivo y toca "Abrir caja".',
      'Toca cada producto para agregarlo (puedes filtrar por categoría arriba). Con − y + cambias la cantidad.',
      'Si el cliente tiene tarjeta de sellos, búscalo por nombre o celular en "Cliente (sellos)". Es opcional.',
      'Elige el método de pago. Si es efectivo, escribe lo recibido y la app te dice el cambio.',
      'Toca "Cobrar". Si no elegiste cliente y la compra llega al mínimo, sale un código de sellos para dárselo.',
    ],
    ir: { ruta: 'ventas', nombre: 'Ventas' },
  },
  {
    id: 'abrir-caja',
    titulo: 'Abrir y cerrar la caja del día',
    pantallas: ['ingresos', 'ventas', ''],
    palabras: ['abrir', 'abierta', 'cerrar', 'cerrada', 'caja', 'base', 'turno', 'sesion', 'banner', 'rojo', 'no', 'deja', 'vender', 'cierre'],
    respuesta:
      'Cada punto tiene una sola caja, compartida por el computador y los celulares de caja de ese local. Sin caja abierta no se puede vender. Al abrirla se escribe la base (el efectivo con que arranca). Mientras está abierta sale un aviso rojo arriba y no se puede cerrar sesión en el computador. Al cerrar, el efectivo que debe haber es: base + ventas en efectivo − gastos pagados en efectivo desde que se abrió. No deja cerrar si hay cuentas abiertas sin cobrar.',
    pasos: [
      'Abrir: Ingresos → pestaña "Caja" (o Ventas, si está cerrada), escribe la base y toca "Abrir caja". En el celular: Venta → "Abrir caja".',
      'Durante el día vende normal: en la pestaña Caja ves lo vendido en el turno y cuánto efectivo debe haber.',
      'Cerrar: cobra o cancela las cuentas abiertas, cuenta todo el efectivo (base incluida), escríbelo y toca "Cerrar caja".',
    ],
    ir: { ruta: 'ingresos', nombre: 'Ingresos' },
  },
  {
    id: 'responsable-caja',
    titulo: 'Responsable de caja con PIN',
    pantallas: ['ingresos', 'ventas', 'configuracion'],
    palabras: ['responsable', 'empleado', 'pin', 'cajero', 'quien', 'abrio', 'cuadra', 'turno', 'codigo', 'trabajador'],
    respuesta:
      'Cada empleado tiene un PIN de 4 números que le pone el dueño en Configuración → Cajeros (de un punto o de todos). Al abrir la caja en el computador se elige el responsable y él pone su PIN: las ventas, cuentas, anulaciones y el cierre de ese turno quedan a su nombre, así que si la caja no cuadra se sabe con quién hablar. Para cerrar se pide el PIN de nuevo; el dueño puede cerrar sin PIN si el empleado se fue sin cerrar (el turno sigue a nombre del responsable). Con 10 PIN mal puestos el empleado queda bloqueado hasta que el dueño le ponga uno nuevo. Si el punto no tiene empleados, la caja se abre a nombre de quien entró.',
    pasos: [
      'Configuración → Cajeros → "+ Agregar cajero": nombre, PIN de 4 números y punto. Entrégale el PIN en persona.',
      'Para abrir: Ingresos → Caja (o Ventas), escribe la base, elige el responsable y que ponga su PIN.',
      'Para cerrar: cuenta el efectivo, elige quién cierra y que ponga su PIN.',
    ],
    ir: { ruta: 'configuracion', nombre: 'Configuración' },
  },
  {
    id: 'cuentas-abiertas',
    titulo: 'Cuentas abiertas (pagan después)',
    pantallas: ['ventas', 'ingresos'],
    palabras: ['cuenta', 'cuentas', 'abierta', 'abiertas', 'mesa', 'pausa', 'despues', 'comiendo', 'pendiente', 'guardar', 'dejar', 'cancelar'],
    respuesta:
      'Si el cliente paga al final (por ejemplo, mientras come), arma la venta y toca "Dejar abierta", con la mesa o el nombre ("Mesa 3", "Laura"). Puedes tener varias a la vez; salen arriba del carrito (en el celular, arriba de los productos). Tócala para agregarle cosas, cobrarla o cancelarla. El inventario se descuenta cuando se cobra. Son del día: la caja no se deja cerrar mientras haya cuentas abiertas.',
    pasos: [
      'En Ventas agrega los productos y toca "Dejar abierta (pagan después)". Escribe la mesa o el nombre.',
      'Para agregar más: toca la cuenta arriba, suma productos y toca "Guardar y dejar abierta".',
      'Para cobrar: toca la cuenta, elige el pago y "Cobrar". Si no la van a pagar: "Cancelar cuenta".',
    ],
    ir: { ruta: 'ventas', nombre: 'Ventas' },
  },
  {
    id: 'impresora-usb',
    titulo: 'Imprimir directo en la impresora USB (Sunmi)',
    pantallas: ['configuracion', 'ventas', 'ingresos'],
    palabras: ['impresora', 'usb', 'sunmi', 'sat', 'termica', 'imprimir', 'ticket', 'recibo', 'cable', 'no imprime', 'comanda'],
    respuesta:
      'Si la impresora térmica está conectada por cable USB al equipo de la caja (por ejemplo la Sunmi), ve a Configuración → Impresora y recibo → Impresora USB directa, toca "Conectar impresora USB", elígela en la lista de Chrome y toca "Imprimir prueba por USB". Desde ahí los recibos y comandas de ese equipo salen solos, sin ventana de imprimir, y cortan el papel. Debajo puedes elegir el corte (parcial, completo o sin cortar) y si corta justo al terminar o deja unos renglones de margen. Si falla, sale un aviso con "Reintentar" o "Usar ventana de imprimir". Si dice que otra aplicación tiene tomada la impresora, desconecta y vuelve a conectar el cable. Solo funciona en Chrome y se configura en cada equipo.',
    pasos: [
      'Conecta la impresora por USB y préndela.',
      'Configuración → Impresora y recibo → "Conectar impresora USB" y elígela.',
      'Toca "Imprimir prueba por USB". Si no aparece en la lista, usa "ver todos los dispositivos USB".',
    ],
    ir: { ruta: 'configuracion', nombre: 'Configuración' },
  },
  {
    id: 'datafono-point',
    titulo: 'Cobrar con el datáfono Mercado Pago Point',
    pantallas: ['ventas', 'ingresos', 'configuracion'],
    palabras: ['datafono', 'datáfono', 'point', 'mercado pago', 'terminal', 'tarjeta', 'rechazada', 'no llega', 'cobro', 'pos'],
    respuesta:
      'Si el punto tiene un datáfono Point asignado, al cobrar con Tarjeta el monto aparece solo en la terminal. Pide al cliente que pase la tarjeta y espera: cuando Mercado Pago aprueba, la venta se registra sola como débito o crédito. Si la rechazan, se acaba el tiempo o la cancelas, no se registra nada y puedes intentar otra vez o cobrar de otra forma. Si el cobro no aparece en la terminal, toca "Actualizar" o el botón verde del datáfono. Si el pago quedó aprobado pero la venta no se guardó (por ejemplo sin internet), toca Cobrar otra vez: no se vuelve a cobrar. El datáfono lo asigna el equipo de VendiMax en Configuración → Datáfono Mercado Pago Point.',
    pasos: [
      'Arma la venta y elige Tarjeta.',
      'Toca Cobrar: el monto aparece en el datáfono.',
      'El cliente paga en la terminal y la venta queda registrada sola.',
    ],
    ir: { ruta: 'ventas', nombre: 'Ventas' },
  },
  {
    id: 'suscripcion',
    titulo: 'Pagar la suscripción de VendiMax',
    pantallas: ['configuracion', 'inicio', 'ventas', 'ingresos'],
    palabras: ['suscripcion', 'suscripción', 'pagar', 'precio', 'prueba', 'mensualidad', 'vencio', 'venció', 'bloqueado', 'no deja vender', 'wompi', 'mercado pago', 'cancelar'],
    respuesta:
      'Cada negocio nuevo tiene 1 mes de prueba gratis. Después cuesta $250 MXN al mes en México y $50.000 COP al mes en Colombia. En México se activa el pago automático con Mercado Pago: metes tu tarjeta una vez y se cobra solo cada mes (si lo activas en la prueba, el primer cobro llega cuando termina). En Colombia pagas cada mes con Wompi: tarjeta, PSE, Nequi o Bancolombia. Si se vence hay 3 días de gracia; después no se puede abrir caja ni vender hasta pagar, pero tus datos siguen ahí. Si pagaste y no se actualiza, toca "Ya pagué: revisar". Solo el dueño del negocio puede pagar.',
    pasos: [
      'Entra a Configuración → Suscripción de VendiMax.',
      'Toca "Activar pago automático" (México) o "Pagar un mes con Wompi" (Colombia).',
      'Paga en la página de Mercado Pago o Wompi y vuelve a VendiMax.',
    ],
    ir: { ruta: 'configuracion', nombre: 'Configuración' },
  },
  {
    id: 'descuentos',
    titulo: 'Hacer un descuento al cobrar',
    pantallas: ['ventas', 'ingresos'],
    palabras: ['descuento', 'descuentos', 'rebaja', 'rebajar', 'porcentaje', 'promocion', 'precio', 'menos', 'cortesia'],
    respuesta:
      'Al cobrar toca "+ Agregar descuento" y elige si es por porcentaje (%) o por valor ($). Escribe el número: el total se actualiza solo y el cliente lo ve en su pantalla. Por porcentaje va de 1 a 100 %; por valor, hasta el total de la venta. El descuento queda guardado en la venta, en el historial y en el recibo. Los sellos se cuentan con el total ya rebajado.',
    pasos: [
      'En Ventas (o en Cobrar del celular) toca "+ Agregar descuento".',
      'Elige "% Porcentaje" o "$ Valor" y escribe cuánto.',
      'Revisa el total con descuento y cobra. Para quitarlo, toca "Quitar".',
    ],
    ir: { ruta: 'ventas', nombre: 'Ventas' },
  },
  {
    id: 'pantalla-cliente',
    titulo: 'Pantalla del cliente (segundo monitor)',
    pantallas: ['ventas'],
    palabras: ['pantalla', 'cliente', 'monitor', 'segunda', 'dos', 'pantallas', 'mostrar', 've', 'pedido', 'sunmi', 'televisor', 'tv'],
    respuesta:
      'Con un segundo monitor o televisor conectado al computador de la caja, el cliente ve su pedido mientras lo armas: productos, total y vueltas. Al cobrar le sale "¡Gracias!", sus vueltas y el código de sellos con el QR de la tarjeta. Cuando no hay venta muestra el logo, el QR de sellos y los productos con foto. Funciona en el mismo computador, sin internet extra.',
    pasos: [
      'Conecta el segundo monitor al computador de la caja.',
      'En Ventas (con la caja abierta) toca "Pantalla del cliente". En Chrome puede pedir permiso para ver tus pantallas y la abre sola en el otro monitor; si no, arrastra la ventana hasta allá.',
      'En esa ventana toca "Pantalla completa".',
      'Si el navegador dice que bloqueó la ventana, permite las ventanas emergentes de VendiMax y vuelve a tocar el botón.',
    ],
    ir: { ruta: 'ventas', nombre: 'Ventas' },
  },
  {
    id: 'ver-ventas',
    titulo: 'Ver las ventas que se hicieron',
    pantallas: ['ingresos'],
    palabras: ['ver', 'ventas', 'historial', 'lista', 'hoy', 'ayer', 'buscar', 'pedidos', 'cuantas', 'vendi', 'detalle'],
    respuesta:
      'En Ingresos, pestaña "Historial de ventas", está la lista con número, fecha, método de pago, estado y total. Arriba eliges el rango de fechas con "Desde" y "Hasta", y ves cuántas ventas y cuánto suman.',
    pasos: ['Ve a Ingresos → pestaña "Historial de ventas".', 'Ajusta "Desde" y "Hasta".', 'Toca una venta para ver qué productos llevó.'],
    ir: { ruta: 'ingresos', nombre: 'Ingresos' },
  },
  {
    id: 'agregar-producto',
    titulo: 'Agregar un producto nuevo al menú',
    pantallas: ['productos'],
    palabras: ['agregar', 'nuevo', 'producto', 'crear', 'menu', 'pizza', 'plato', 'bebida', 'anadir', 'categoria'],
    respuesta:
      'Los productos son lo que vendes. Se crean en Productos y ahí mismo les pones la receta, que es lo que se descuenta del inventario en cada venta.',
    pasos: [
      'Ve a Productos y toca "+ Agregar producto".',
      'Escribe nombre, categoría (puedes elegir una que ya existe o escribir una nueva) y precio de venta. Si quieres, sube una foto.',
      'En Receta usa "+ Agregar insumo a la receta…" y escribe cuánto gasta una unidad de cada insumo.',
      'Toca "Guardar". Ya aparece en Ingresos para vender.',
    ],
    ir: { ruta: 'productos', nombre: 'Productos' },
  },
  {
    id: 'agregar-insumo',
    titulo: 'Agregar un insumo nuevo al inventario',
    pantallas: ['inventario'],
    palabras: ['agregar', 'nuevo', 'insumo', 'ingrediente', 'materia', 'prima', 'crear', 'inventario', 'unidad', 'costo', 'minimo'],
    respuesta:
      'Los insumos son lo que usas para preparar (harina, queso, bebidas…). Se crean en Inventario.',
    pasos: [
      'Ve a Inventario y toca "+ Agregar insumo".',
      'Escribe el nombre y elige la unidad: gramos, mililitros o unidades.',
      'Pon el stock actual. Si quieres, agrega el stock mínimo (para que avise cuando se esté acabando) y el costo por unidad.',
      'Toca "Guardar". Después lo agregas a la receta de los productos que lo usan.',
    ],
    ir: { ruta: 'inventario', nombre: 'Inventario' },
  },
  {
    id: 'compra-insumos',
    titulo: 'Registrar una compra de insumos (sumar al inventario)',
    pantallas: ['inventario'],
    palabras: ['compra', 'compre', 'llego', 'surtir', 'reponer', 'sumar', 'entrada', 'salida', 'restar', 'botar', 'dano', 'stock'],
    respuesta:
      'En Inventario cada insumo tiene la columna "Entrada / salida". Escribe la cantidad y toca + para sumar (lo que compraste) o − para restar (lo que se dañó o se botó). Por ahora esto no registra el gasto: el módulo de Egresos está en construcción.',
    pasos: ['Ve a Inventario.', 'En la fila del insumo, escribe la cantidad en "Entrada / salida".', 'Toca + para sumar o − para restar.'],
    ir: { ruta: 'inventario', nombre: 'Inventario' },
  },
  {
    id: 'cerrar-caja',
    titulo: 'Cuadrar caja: cuánto debería haber en efectivo y en banco',
    pantallas: ['caja-movil', 'caja'],
    palabras: ['caja', 'cerrar', 'cierre', 'cierro', 'cuadrar', 'revisar', 'final', 'dia', 'turno', 'cuanto', 'debe', 'haber', 'efectivo', 'banco'],
    respuesta:
      'Cuadrar caja te dice cuánto debería haber en Efectivo (billetes y monedas) y en Banco (transferencias, Nequi, DaviPlata y tarjetas) en un periodo de días, restando los egresos. Para abrir y cerrar la caja del turno se usa Ingresos → Caja.',
    pasos: [
      'Ve a Cuadrar caja y pon el día en "Desde" y "Hasta".',
      'En "Efectivo contado" escribe lo que contaste en la caja.',
      'En "Saldo que ves en el banco" escribe lo que te muestra el banco.',
      'La app te dice si cuadra exacto, si sobra o si falta.',
    ],
    ir: { ruta: 'caja', nombre: 'Cuadrar caja' },
  },
  {
    id: 'ver-reportes',
    titulo: 'Ver cómo va el negocio (reportes)',
    pantallas: ['reportes', ''],
    palabras: ['reporte', 'reportes', 'estadisticas', 'mejor', 'dia', 'hora', 'producto', 'estrella', 'vende', 'mas', 'menos', 'descargar', 'excel', 'mes', 'ganancia'],
    respuesta:
      'Inicio muestra el resumen del mes: ingresos, ventas por día, lo más vendido y el inventario por reponer. Reportes va más a fondo: mejor y peor día, hora pico, producto estrella, lo que menos se vende, cómo te pagan y los clientes con tarjeta.',
    pasos: [
      'Ve a Reportes y elige el rango con "Desde" y "Hasta".',
      'Mira "Respuestas rápidas" y los gráficos.',
      'Para llevar las ventas a Excel, toca "Descargar ventas (Excel)".',
    ],
    ir: { ruta: 'reportes', nombre: 'Reportes' },
  },
  // ——— Problemas comunes ———
  {
    id: 'inventario-no-alcanza',
    titulo: 'Al vender dice "No alcanza el inventario"',
    pantallas: ['ingresos', 'inventario'],
    palabras: ['alcanza', 'inventario', 'stock', 'insumo', 'falta', 'negativo', 'agotado', 'vender'],
    respuesta:
      'La receta del producto gasta más insumo del que hay registrado. Puedes vender igual: el insumo queda en negativo hasta que lo repongas.',
    pasos: [
      'Ve a Inventario y busca el insumo que aparece en el aviso.',
      'En "Entrada / salida" escribe lo que compraste y toca +.',
      'Si la cantidad que gasta cada producto está mal, corrígela en Productos → editar → receta.',
    ],
    ir: { ruta: 'inventario', nombre: 'Inventario' },
  },
  {
    id: 'inventario-no-cuadra',
    titulo: 'El inventario no cuadra con lo que hay',
    pantallas: ['inventario', 'productos'],
    palabras: ['inventario', 'cuadra', 'stock', 'mal', 'receta', 'gramos', 'descuenta', 'diferente'],
    respuesta:
      'Cada venta descuenta insumos según la receta del producto. Si las recetas tienen gramos estimados, el inventario se va desviando. Las ventas que vinieron de Tiendana no descontaron nada.',
    pasos: [
      'Cuenta lo que hay de verdad y ajusta cada insumo en Inventario con "Entrada / salida".',
      'Revisa los gramos de las recetas en Productos para que el descuento sea el real.',
    ],
    ir: { ruta: 'productos', nombre: 'Productos' },
  },
  {
    id: 'anular-venta',
    titulo: 'Me equivoqué en una venta',
    pantallas: ['ingresos', 'caja'],
    palabras: ['equivoque', 'error', 'anular', 'cancelar', 'borrar', 'venta', 'mal', 'devolver', 'corregir', 'metodo'],
    respuesta:
      'Las ventas no se editan, se anulan y se vuelven a registrar bien. Al anular, el inventario se devuelve y, si tenía cliente, se le quitan los sellos.',
    pasos: [
      'Ve a Ingresos → pestaña Ventas.',
      'Toca la venta para abrirla y luego "Anular venta".',
      'Regístrala de nuevo en Ventas con los datos correctos.',
    ],
    ir: { ruta: 'ingresos', nombre: 'Ingresos' },
  },
  {
    id: 'caja-no-cuadra',
    titulo: 'La caja no cuadra con lo contado',
    pantallas: ['caja'],
    palabras: ['caja', 'cuadra', 'efectivo', 'banco', 'nequi', 'daviplata', 'transferencia', 'falta', 'sobra', 'plata', 'dinero', 'contado'],
    respuesta:
      'Al cerrar la caja, el efectivo que debe haber es la base + las ventas en efectivo − los gastos pagados en efectivo desde que se abrió. Lo más común es una venta registrada con el método equivocado, un gasto pagado con la caja que no se anotó en Egresos o haber contado sin la base.',
    pasos: [
      'En Ingresos → Caja mira el cierre del turno que no cuadró (o en Cuadrar caja, el día).',
      'En Ingresos → Historial de ventas revisa el método de pago de las ventas de ese día.',
      'Si una está mal, anúlala y regístrala con el método correcto.',
    ],
    ir: { ruta: 'caja', nombre: 'Cuadrar caja' },
  },
  {
    id: 'codigo-no-existe',
    titulo: 'El cliente dice "Ese código no existe"',
    pantallas: ['clientes', 'ingresos'],
    palabras: ['codigo', 'existe', 'no', 'sirve', 'funciona', 'sello', 'tarjeta', 'cliente', 'invalido'],
    respuesta:
      'Casi siempre está mal escrito: los códigos tienen 6 caracteres y no usan 0, O, 1, I ni L. También pasa si el cliente abrió el QR de otro negocio.',
    pasos: [
      'Revisa que el código esté bien escrito (está en Ingresos → Ventas, al abrir la venta).',
      'Si no funciona, elige al cliente en la caja en la próxima compra: los sellos se suman directo, sin código.',
    ],
    ir: { ruta: 'ingresos', nombre: 'Ingresos' },
  },
  {
    id: 'codigo-usado-vencido',
    titulo: 'El código ya fue usado o venció',
    pantallas: ['clientes'],
    palabras: ['codigo', 'usado', 'uso', 'vencio', 'vencido', 'otra', 'persona', 'dias'],
    respuesta:
      'Cada código sirve una sola vez y dura 7 días. Si dice "ya lo usó otra persona", alguien más lo escribió primero. Un código vencido ya no se puede usar.',
    pasos: ['En la próxima compra, elige al cliente en la caja para que los sellos se sumen directo.'],
  },
  {
    id: 'no-salio-codigo',
    titulo: 'Al cobrar no salió el código de sellos',
    pantallas: ['ingresos'],
    palabras: ['codigo', 'salio', 'aparece', 'sello', 'cobrar', 'minimo', 'no'],
    respuesta:
      'El código solo sale si la compra llega al mínimo para sumar sello (en Barona, una porción: $13.000). Si elegiste al cliente antes de cobrar, tampoco sale: los sellos se suman directo a su tarjeta.',
  },
  {
    id: 'entregar-premio',
    titulo: 'Un cliente completó su tarjeta',
    pantallas: ['clientes'],
    palabras: ['premio', 'completo', 'lleno', 'tarjeta', 'gratis', 'canjear', 'entregar', '10', 'diez'],
    respuesta:
      'Cuando alguien llega a 10 sellos, en Clientes aparece el botón "Entregar premio". Al tocarlo, su tarjeta vuelve a empezar.',
    pasos: ['Ve a Clientes.', 'Busca al cliente (los que tienen premio listo salen de primeros).', 'Toca "Entregar premio".'],
    ir: { ruta: 'clientes', nombre: 'Clientes' },
  },
  {
    id: 'cliente-perdio-tarjeta',
    titulo: 'El cliente cambió de celular, olvidó la clave o la tarjeta está bloqueada',
    pantallas: ['clientes'],
    palabras: ['perdio', 'celular', 'cambio', 'tarjeta', 've', 'entrar', 'registrado', 'otra', 'vez', 'clave', 'olvido', 'bloqueada', 'contraseña'],
    respuesta:
      'Al registrarse, el cliente crea una clave de 4 números y la tarjeta queda recordada en ese celular. En otro celular abre el QR, toca "¿Ya tienes tarjeta? Entra con tu celular y tu clave" y escribe los dos. Si olvidó la clave o la tarjeta quedó bloqueada (cada 5 claves mal la espera crece: 15 minutos, 1 hora, 4 horas… nunca para siempre), en Clientes toca "Poner clave nueva" en su fila y escribe la clave que él te diga. Los clientes que agregas a mano salen "Sin clave": ponles una para que puedan ver su tarjeta.',
  },
  {
    id: 'imprimir-qr',
    titulo: 'Cómo imprimir el QR para los clientes',
    pantallas: ['clientes'],
    palabras: ['qr', 'imprimir', 'descargar', 'codigo', 'registro', 'mesa', 'poner'],
    respuesta: 'En Clientes está el QR grande. Tócalo en "Descargar QR" y lo imprimes o lo pones en la caja y las mesas.',
    ir: { ruta: 'clientes', nombre: 'Clientes' },
  },
  {
    id: 'no-se-guardo',
    titulo: '"No se guardó el último cambio"',
    pantallas: ['', 'panel', 'productos', 'inventario', 'ingresos', 'clientes'],
    palabras: ['guardar', 'guardo', 'guardó', 'internet', 'conexion', 'error', 'aviso', 'rojo', 'amarillo', 'cambio', 'perdi'],
    respuesta:
      'Los datos se guardan en la nube, así que hace falta internet. Si se cae la conexión, arriba sale "No se guardó el último cambio" y la pantalla vuelve a mostrar lo que sí quedó guardado.',
    pasos: ['Revisa el wifi o los datos del celular.', 'Vuelve a hacer el cambio cuando tengas internet.', 'Si al cobrar sale error, el carrito se queda: toca Cobrar otra vez.'],
  },
  {
    id: 'otro-computador',
    titulo: 'Mi socio no ve lo que yo registré',
    pantallas: ['', 'panel', 'ingresos'],
    palabras: ['socio', 'otro', 'computador', 'celular', 'aparece', 've', 'datos', 'perdi', 'borro', 'sincroniza', 'compartir'],
    respuesta:
      'Todo se guarda en la nube y se ve al instante en cualquier celular o computador donde entren con una cuenta del negocio. Si tu socio no lo ve, puede que esté en otra cuenta, sin internet, o que la app lleve rato abierta sin actualizarse.',
    pasos: [
      'Revisa que los dos hayan entrado con una cuenta que tenga este negocio.',
      'Cierra y vuelve a abrir la app (o recarga la página) para traer lo último.',
      'Revisa que haya internet.',
    ],
  },
  {
    id: 'precio-producto',
    titulo: 'Cambiar el precio o la receta de un producto',
    pantallas: ['productos'],
    palabras: ['precio', 'cambiar', 'producto', 'receta', 'editar', 'foto', 'modificar', 'eliminar'],
    respuesta: 'En Productos tocas el producto para editarlo: nombre, precio, categoría, foto y receta.',
    ir: { ruta: 'productos', nombre: 'Productos' },
  },
  {
    id: 'modo-oscuro',
    titulo: 'Poner la app en modo oscuro',
    pantallas: ['', 'panel'],
    palabras: ['oscuro', 'claro', 'modo', 'noche', 'tema', 'brillo', 'color'],
    respuesta:
      'Toca el botón de la luna (junto al logo de VendiMax). Cada negocio y la página principal recuerdan su modo por separado.',
  },
  {
    id: 'puntos-de-venta',
    titulo: 'Puntos de venta (sedes)',
    pantallas: ['configuracion', 'inicio', 'inventario', 'ingresos'],
    palabras: ['punto', 'puntos', 'sede', 'sedes', 'sucursal', 'local', 'quintas', 'restrepo', 'todos'],
    respuesta:
      'Cada punto de venta tiene su propio inventario y sus ventas; los productos y precios son los mismos en todos. Los agregas o desactivas en Configuración. En la barra lateral eliges qué punto ver: "Todos los puntos" suma todo y en Inicio muestra cuánto vendió cada uno, pero para vender o mover inventario tienes que elegir un punto. En la caja del celular el punto sale arriba y se cambia en el menú ≡.',
  },
  {
    id: 'cajeros',
    titulo: 'Cajeros y PIN',
    pantallas: ['configuracion', 'caja'],
    palabras: ['cajero', 'cajeros', 'empleado', 'empleados', 'pin', 'clave', 'turno', 'trabajador', 'mesero'],
    respuesta:
      'Los cajeros se crean en Configuración → Cajeros con un nombre y un PIN de 4 números. En el celular de caja cada uno toca su nombre y escribe su PIN; sus ventas, anulaciones y cierres quedan a su nombre. Al terminar el turno toca ≡ → "Cambiar de cajero". Si alguien se va, desactívalo y sale de la caja de una. Si un PIN falla 5 veces, la caja se bloquea 5 minutos.',
  },
  {
    id: 'vincular-celular',
    titulo: 'Usar un celular del local como caja',
    pantallas: ['configuracion'],
    palabras: ['vincular', 'celular', 'tablet', 'caja', 'codigo', 'aparato', 'telefono', 'desvincular'],
    respuesta:
      'En la web entra a Configuración → Celulares de caja, elige el punto y toca "Vincular un celular": sale un código de 8 letras que sirve 15 minutos. En el celular abre VendiMax, toca "Usar este celular como caja de un punto" y escribe el código. Ese celular solo ve y vende en ese punto, sin tu correo ni tu contraseña. Para quitarlo, toca "Desvincular".',
  },
  {
    id: 'cierres-guardados',
    titulo: 'Cierres de caja guardados',
    pantallas: ['caja'],
    palabras: ['cierre', 'cierres', 'cerrar', 'caja', 'faltante', 'sobrante', 'falta', 'sobra', 'turno', 'anuladas'],
    respuesta:
      'En la caja del celular, "Cierre de caja" muestra lo vendido desde que se abrió la caja de ese punto. El cajero cuenta todo el efectivo (base incluida), lo escribe y toca "Cerrar caja": queda guardado con su nombre, la base, lo que faltó o sobró y las ventas anuladas. Después de un cierre, el cajero ya no puede anular esas ventas (solo el dueño). Los cierres de hoy se ven en la web en Ingresos → Caja, y todos en Cuadrar caja → Cierres de caja.',
  },
  {
    id: 'egresos',
    titulo: 'Registrar un egreso (gasto o compra)',
    pantallas: ['egresos', 'inicio', 'caja'],
    palabras: ['egreso', 'egresos', 'gasto', 'gastos', 'pago', 'compra', 'proveedor', 'arriendo', 'nomina', 'servicios', 'utilidad', 'balance', 'margen'],
    respuesta:
      'En Egresos toca "+ Registrar egreso": fecha, concepto, categoría, valor y con qué se pagó. Si es una compra de un insumo, elige "¿Entra al inventario?" y la cantidad: se suma solo al inventario del punto (si borras el egreso, se resta). Los egresos se restan en el Balance de Inicio y de lo que debería haber en Cuadrar caja (efectivo o banco según cómo se pagó). Un gasto pagado en efectivo mientras la caja está abierta también se resta del efectivo que debe haber al cerrarla.',
  },
  {
    id: 'imprimir-recibo',
    titulo: 'Imprimir el recibo de una venta',
    pantallas: ['configuracion', 'ingresos'],
    palabras: ['imprimir', 'impresora', 'recibo', 'tiquete', 'factura', 'comprobante', 'termica', 'papel', 'ticket'],
    respuesta:
      'Configura el recibo en Configuración → Impresora y recibo: ancho del papel (58 u 80 mm), NIT, dirección, teléfono y mensaje final; toca "Imprimir prueba". Después de cada venta sale "Imprimir recibo" (y en Ingresos, al abrir una venta del historial). Puedes marcar que imprima solo en ese computador. En la ventana de imprimir elige la impresora, márgenes "Ninguno" y quita encabezados y pies de página. Es un comprobante de venta, no factura electrónica.',
  },
  {
    id: 'pedido-whatsapp',
    titulo: 'Pedir inventario por WhatsApp',
    pantallas: ['inicio', 'inventario', 'configuracion'],
    palabras: ['whatsapp', 'pedido', 'pedir', 'proveedor', 'faltante', 'falta', 'minimo', 'reponer', 'comprar', 'inventario', 'avisar'],
    respuesta:
      'Pon el WhatsApp del dueño en Configuración → Pedidos de inventario por WhatsApp. Cuando un insumo llega a su mínimo, en Inicio y en Inventario sale "Por pedir" con la cantidad sugerida (el mínimo más unos 7 días de lo que se vende) y el botón "Enviar pedido por WhatsApp": abre WhatsApp con la lista escrita y solo hay que darle enviar. En el celular de la caja el cajero usa "Solicitar inventario" (ver ese artículo). Para que funcione, cada insumo debe tener su stock mínimo.',
  },
  {
    id: 'solicitar-inventario',
    titulo: 'Solicitar inventario desde la caja',
    pantallas: ['caja-movil', 'inicio', 'inventario'],
    palabras: ['solicitar', 'solicitud', 'inventario', 'pedir', 'aprobar', 'rechazar', 'llego', 'mercancia', 'compra', 'comprado', 'proveedor', 'cajero', 'jefe'],
    respuesta:
      'En el celular de la caja, el cajero toca "Solicitar inventario": ya salen los insumos que están por acabarse con la cantidad sugerida; puede corregir, quitar o buscar otros, y toca "Enviar al jefe". El jefe la ve en Inicio e Inventario (o en su celular, en "Solicitudes de inventario") y la aprueba o la rechaza. Aprobada, "Pedir al proveedor" abre WhatsApp con el pedido escrito. Cuando llega, "Ya llegó: confirmar compra": corrige lo que llegó distinto (0 = no llegó) y, si quiere, pone el valor; al confirmar se suma al inventario del punto y, con valor, queda también en Egresos. El cajero ve en su pantalla si su solicitud está esperando, aprobada, rechazada o comprada. La caja ya no suma inventario sola.',
  },
  {
    id: 'avisos-telegram-jefe',
    titulo: 'Qué avisos le llegan al jefe por Telegram',
    pantallas: ['configuracion', 'caja', 'inicio'],
    palabras: ['telegram', 'aviso', 'avisos', 'bot', 'cierre', 'anulada', 'anular', 'resumen', 'jefe', 'dueno', 'notificacion', 'sobro', 'falto'],
    respuesta:
      'Con tu Telegram conectado (Configuración → Avisos por Telegram) el bot te escribe solo: cada cierre de caja apenas lo guardan, con lo vendido, el efectivo esperado y el contado, y si cuadró, faltó o sobró; cada venta anulada, con el número, los productos, quién la vendió, quién la anuló y cuánto tiempo después (si en un punto van varias en el día, te lo marca); cada mañana a las 7 el resumen de ayer: total, comparación con el mismo día de la semana pasada, cada punto, pagos, lo más vendido, anuladas, cierres y qué punto vendió sin cerrar caja (el día va de 6 a. m. a 6 a. m., así entran las noches que pasan de medianoche; si ayer no hubo movimiento no llega nada); a las 8 los insumos en su mínimo; y cada solicitud de inventario de un cajero. Les llega a todos los jefes conectados del negocio.',
  },
  {
    id: 'venta-por-audio',
    titulo: 'Registrar una venta con un audio en Telegram',
    pantallas: ['caja-movil', 'inicio', 'configuracion'],
    palabras: ['audio', 'voz', 'telegram', 'bot', 'olvide', 'olvido', 'registrar', 'venta', 'cobrar', 'mensaje'],
    respuesta:
      'Si se te olvidó cobrar una venta en la app: primero conecta tu Telegram en la caja del celular (menú ≡ → "Conectar mi Telegram" → Iniciar). Después mándale al bot un audio o un mensaje como "una hawaiana y una botella de agua, pagó en efectivo". El bot te muestra lo que entendió y el total; si no dijiste cómo pagó, te pregunta (efectivo, Nequi, tarjeta…). Con "Registrar venta" queda como una venta normal a tu nombre y en tu punto (descuenta inventario y sale en el cierre). Solo entiende productos del menú; si algo no está, te avisa. El dueño ve y desconecta los Telegram de los cajeros en Configuración → Avisos por Telegram.',
  },
  {
    id: 'agregar-negocio',
    titulo: 'Agregar un negocio nuevo a VendiMax',
    pantallas: ['panel'],
    palabras: ['agregar', 'nuevo', 'negocio', 'cliente', 'barberia', 'restaurante', 'crear', 'link'],
    respuesta:
      'En la página principal toca "+ Agregar cliente". Su link propio se arma con el nombre (por ejemplo /barberia-el-corte) y lo puedes cambiar ahí mismo.',
  },
]

const normalizar = (t: string) =>
  t
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()

// Puntúa cada artículo por palabras en común con la pregunta; las de la pantalla actual desempatan.
export function buscarAyuda(pregunta: string, pantalla: string): Articulo[] {
  const palabras = normalizar(pregunta)
    .split(/[^a-z0-9]+/)
    .filter((p) => p.length > 2 || /^\d+$/.test(p))
  if (palabras.length === 0) return []
  return ARTICULOS.map((a) => {
    const claves = new Set([...a.palabras, ...normalizar(a.titulo).split(/[^a-z0-9]+/)])
    let puntos = 0
    for (const p of palabras) {
      if (claves.has(p)) puntos += 2
      else if ([...claves].some((c) => c.length > 3 && (c.startsWith(p) || p.startsWith(c)))) puntos += 1
    }
    if (puntos > 0 && a.pantallas.includes(pantalla)) puntos += 1
    return { a, puntos }
  })
    .filter((x) => x.puntos >= 2)
    .sort((x, y) => y.puntos - x.puntos)
    .slice(0, 3)
    .map((x) => x.a)
}

export const sugeridos = (pantalla: string) => ARTICULOS.filter((a) => a.pantallas.includes(pantalla)).slice(0, 4)
