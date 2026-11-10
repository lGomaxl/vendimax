import json, math, datetime as dt
from pathlib import Path
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from reportlab.lib.pagesizes import letter
from reportlab.lib.units import cm
from reportlab.lib import colors
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import (SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, Image, PageBreak, KeepTogether)
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont

S = Path("/tmp/claude-1000/-home-gomax/8d508deb-f073-4482-b767-16e3fc0bfb69/scratchpad")
OUT = Path("/home/gomax/Inteligencia artificial/Proyecto_VendiMax/docs/modelo-predictivo-prophet.pdf")
F = "/usr/share/fonts/truetype/dejavu/"
pdfmetrics.registerFont(TTFont("D", F + "DejaVuSans.ttf"))
pdfmetrics.registerFont(TTFont("DB", F + "DejaVuSans-Bold.ttf"))
pdfmetrics.registerFont(TTFont("DI", F + "DejaVuSans-Oblique.ttf"))
pdfmetrics.registerFont(TTFont("DM", F + "DejaVuSansMono.ttf"))
from reportlab.pdfbase.pdfmetrics import registerFontFamily
registerFontFamily("D", normal="D", bold="DB", italic="DI", boldItalic="DB")

COBALTO = colors.HexColor("#2346E8"); NARANJA = colors.HexColor("#FF7A1A"); TINTA = colors.HexColor("#121633")
GRIS = colors.HexColor("#5B6280"); SUAVE = colors.HexColor("#EEF1FB"); BORDE = colors.HexColor("#DCE1F3")

st = {
    "titulo": ParagraphStyle("t", fontName="DB", fontSize=22, leading=27, textColor=TINTA, spaceAfter=6),
    "sub": ParagraphStyle("s", fontName="D", fontSize=11.5, leading=15, textColor=GRIS, spaceAfter=14),
    "h1": ParagraphStyle("h1", fontName="DB", fontSize=15, leading=19, textColor=COBALTO, spaceBefore=14, spaceAfter=6, keepWithNext=1),
    "h2": ParagraphStyle("h2", fontName="DB", fontSize=11.5, leading=15, textColor=TINTA, spaceBefore=8, spaceAfter=3, keepWithNext=1),
    "p": ParagraphStyle("p", fontName="D", fontSize=10, leading=14.2, textColor=TINTA, spaceAfter=5),
    "li": ParagraphStyle("li", fontName="D", fontSize=10, leading=14, textColor=TINTA, leftIndent=14, bulletIndent=4, spaceAfter=2),
    "nota": ParagraphStyle("n", fontName="DI", fontSize=8.6, leading=11.5, textColor=GRIS, spaceAfter=8),
    "f": ParagraphStyle("f", fontName="DM", fontSize=9.4, leading=13, textColor=TINTA, backColor=SUAVE,
                        borderPadding=(6, 8, 6, 8), leftIndent=8, rightIndent=8, spaceBefore=4, spaceAfter=9),
    "celda": ParagraphStyle("c", fontName="D", fontSize=8.8, leading=11.6, textColor=TINTA),
    "celdab": ParagraphStyle("cb", fontName="DB", fontSize=8.8, leading=11.6, textColor=colors.white),
}
P = lambda t, s="p": Paragraph(t, st[s])
def L(items): return [Paragraph(t, st["li"], bulletText="•") for t in items]
def tabla(filas, anchos, cabeza=True):
    datos = [[Paragraph(str(c), st["celdab" if (cabeza and i == 0) else "celda"]) for c in f] for i, f in enumerate(filas)]
    t = Table(datos, colWidths=anchos, repeatRows=1 if cabeza else 0)
    estilo = [("GRID", (0, 0), (-1, -1), 0.5, BORDE), ("VALIGN", (0, 0), (-1, -1), "TOP"),
              ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4)]
    if cabeza: estilo.append(("BACKGROUND", (0, 0), (-1, 0), COBALTO))
    for i in range(1 if cabeza else 0, len(filas)):
        if i % 2 == 0: estilo.append(("BACKGROUND", (0, i), (-1, i), SUAVE))
    t.setStyle(TableStyle(estilo)); return t

# ───────── Gráficas ─────────
plt.rcParams.update({"font.family": "DejaVu Sans", "font.size": 9, "axes.spines.top": False, "axes.spines.right": False})
datos = json.loads((S / "quintas_oct.json").read_text())
dias = [dt.date.fromisoformat(d) for d, _, _ in datos]; tot = [t / 1000 for _, _, t in datos]
fig, ax = plt.subplots(figsize=(7.2, 2.6))
ax.bar(dias, tot, color="#2346E8", width=0.8)
ax.set_ylabel("Ventas (miles de $)"); ax.set_title("Quintas · ventas por día, octubre 2026 (importadas de Tiendana)", fontsize=9.5, loc="left")
ax.tick_params(axis="x", labelrotation=0); fig.autofmt_xdate(rotation=0, ha="center")
import matplotlib.dates as mdates
ax.xaxis.set_major_locator(mdates.DayLocator(bymonthday=[1, 8, 15, 22, 29])); ax.xaxis.set_major_formatter(mdates.DateFormatter("%d oct"))
fig.tight_layout(); fig.savefig(S / "g_quintas.png", dpi=200); plt.close(fig)

# Descomposición ILUSTRATIVA (datos inventados para explicar los componentes)
import random
random.seed(7)
base = dt.date(2026, 1, 5); n = 84
x = [base + dt.timedelta(days=i) for i in range(n)]
tend = [400 + 1.6 * i for i in range(n)]
sem_p = {0: -110, 1: -90, 2: -60, 3: -20, 4: 120, 5: 170, 6: -10}
sem = [sem_p[d.weekday()] for d in x]
quin = [90 if d.day in (15, 16, 30, 31, 1) else 0 for d in x]
fest = [-150 if d in (dt.date(2026, 1, 12), dt.date(2026, 3, 23)) else 0 for d in x]
y = [max(0, tend[i] + sem[i] + quin[i] + fest[i] + random.gauss(0, 35)) for i in range(n)]
fig, axs = plt.subplots(4, 1, figsize=(7.2, 6.0), sharex=True)
axs[0].plot(x, y, color="#121633", lw=1); axs[0].set_title("y(t): ventas del día = suma de todo lo de abajo + ruido", fontsize=9, loc="left")
axs[1].plot(x, tend, color="#2346E8", lw=2); axs[1].set_title("g(t): tendencia (¿el negocio crece o baja?)", fontsize=9, loc="left")
axs[2].plot(x, sem, color="#FF7A1A", lw=1.2, drawstyle="steps-mid"); axs[2].set_title("s(t): patrón semanal (viernes y sábado arriba)", fontsize=9, loc="left")
axs[3].bar(x, quin, color="#16A34A", width=0.9, label="quincena"); axs[3].bar(x, fest, color="#DC2626", width=0.9, label="festivo")
axs[3].set_title("h(t): eventos — quincena (+) y festivos (−)", fontsize=9, loc="left"); axs[3].legend(fontsize=7.5, frameon=False, loc="upper left")
axs[3].xaxis.set_major_formatter(mdates.DateFormatter("%d %b"))
for a in axs: a.set_yticks([])
fig.tight_layout(); fig.savefig(S / "g_componentes.png", dpi=200); plt.close(fig)

# ───────── Documento ─────────
historia = []
def pie(c, d):
    c.saveState(); c.setFont("D", 7.5); c.setFillColor(GRIS)
    c.drawString(2 * cm, 1.2 * cm, "VendiMax · Diseño del modelo predictivo con Prophet · 9 de noviembre de 2026")
    c.drawRightString(letter[0] - 2 * cm, 1.2 * cm, f"Página {d.page}"); c.restoreState()

h = historia.append
h(P("Modelo predictivo de ventas e inventario con Prophet", "titulo"))
h(P("Diseño para VendiMax (caso piloto: Barona Pizza, sedes Quintas y Restrepo). Documento de diseño: el modelo aún no está construido; aquí se explica qué va a predecir, con qué datos, cómo funciona y cómo se va a evaluar.", "sub"))

h(P("1. Resumen", "h1"))
h(P("VendiMax es una plataforma de ventas e inventario para negocios pequeños (caja en el celular, recetas que descuentan insumos, varias sedes). El objetivo es que el dueño sepa <b>cuánto va a vender</b> en los próximos días, <b>qué productos</b> va a necesitar y <b>para cuántos días le alcanza el inventario</b>, para comprar a tiempo y no quedarse sin queso un viernes."))
h(P("Se usará <b>Prophet</b>, la librería abierta de Meta para series de tiempo. Se eligió porque está pensada para datos de negocio diarios con patrones semanales y festivos, maneja días faltantes, permite agregar eventos propios (como la quincena colombiana) y trae herramientas para medir qué tanto acierta."))
h(tabla([
    ["Predicción", "Para qué le sirve al dueño", "Salida"],
    ["1. Ventas en $ por día y por sede", "Saber qué días vienen fuertes, planear turnos y caja", "Pronóstico a 14 días con rango (mínimo–máximo)"],
    ["2. Unidades por producto", "Saber cuántas pizzas de cada tipo y bebidas preparar", "Unidades por producto y día"],
    ["3. Días que alcanza el inventario", "Comprar antes de que se acabe y cuánto pedir", "Días de cobertura y cantidad sugerida por insumo"],
], [4.3 * cm, 6.4 * cm, 5.9 * cm]))

h(P("2. Lo que hace VendiMax hoy (línea base)", "h1"))
h(P("Hoy la app no predice: usa promedios del pasado. Esto sirve como <b>línea base</b>: el modelo con Prophet solo vale la pena si acierta más que esto."))
for x_ in L([
    "<b>Sugerencia de compra:</b> consumo diario promedio de los últimos 30 días (lo que gastan las recetas de lo vendido) × 7 días + stock mínimo − lo que hay.",
    "<b>Reportes:</b> día de la semana más fuerte en promedio, hora pico, producto estrella.",
    "<b>Aviso de las 8 a. m. por Telegram:</b> insumos que ya están en su mínimo.",
]): h(x_)
h(P("Limitación: un promedio de 30 días no sabe que el viernes vende el doble que el martes, ni que en quincena o festivo cambia todo. Eso es justo lo que agrega Prophet.", "p"))

h(P("3. Cómo funciona Prophet", "h1"))
h(P("Prophet es un <b>modelo aditivo</b>: explica las ventas de cada día como la suma de varias piezas que se pueden entender por separado:"))
h(P("y(t) = g(t) + s(t) + h(t) + ε<sub>t</sub>", "f"))
for x_ in L([
    "<b>g(t) – tendencia:</b> si el negocio va creciendo o bajando. Prophet la modela como una línea que puede cambiar de pendiente en algunos puntos (<i>changepoints</i>), por ejemplo cuando abre una sede o arranca una promo.",
    "<b>s(t) – estacionalidad:</b> patrones que se repiten. El <b>semanal</b> (viernes y sábado fuertes) y, cuando haya un año de datos, el <b>anual</b> (diciembre, vacaciones). Prophet los arma con sumas de senos y cosenos (series de Fourier).",
    "<b>h(t) – eventos y festivos:</b> días especiales con efecto propio: festivos de Colombia (vienen incluidos en Prophet) y la <b>quincena</b> (días 15 y 30, cuando la gente recibe el pago), que agregamos nosotros.",
    "<b>ε<sub>t</sub> – ruido:</b> lo que el modelo no explica (un aguacero, un partido). De aquí sale el rango de incertidumbre.",
]): h(x_)
h(Image(str(S / "g_componentes.png"), width=16.6 * cm, height=13.8 * cm))
h(P("Figura 1. Ejemplo ILUSTRATIVO con datos inventados (no son de Barona): así descompone Prophet una serie de ventas diarias.", "nota"))
h(P("Prophet estima estas piezas con un método bayesiano (Stan) y devuelve para cada día futuro el valor esperado <b>yhat</b> y un rango <b>[yhat_lower, yhat_upper]</b> (por defecto, 80 % de probabilidad)."))

h(P("4. Datos", "h1"))
h(P("4.1 De dónde salen", "h2"))
h(tabla([
    ["Tabla (Supabase)", "Campos que se usan", "Para qué"],
    ["pedido (ventas)", "fecha, total, items (producto y cantidad), estado, punto_id, origen", "Modelos 1 y 2. Se excluyen las anuladas."],
    ["producto", "id, nombre, categoría, receta (insumo y cantidad por unidad)", "Pasar de productos a insumos (modelo 3)"],
    ["insumo y stock", "unidad, stock mínimo, cantidad actual por sede", "Días que alcanza y cuánto comprar"],
], [3.6 * cm, 7.3 * cm, 5.7 * cm]))
h(P("4.2 Preparación", "h2"))
for x_ in L([
    "Se agrupa por <b>día en hora de Colombia</b> (America/Bogota) y por sede: <font name='DM'>ds</font> = fecha, <font name='DM'>y</font> = total vendido (o unidades).",
    "Los días que el negocio <b>abrió y no vendió</b> van con 0. Los días <b>cerrados</b> (Restrepo solo abre viernes y sábado) se quitan de la serie y también de las fechas a predecir.",
    "Se excluyen ventas anuladas y las marcadas como <b>estimadas</b> (datos simulados).",
]): h(x_)
h(P("4.3 Datos disponibles hoy (honestidad del informe)", "h2"))
h(tabla([
    ["Sede", "Origen", "N.º", "Días", "Periodo", "Total", "¿Sirve para entrenar?"],
    ["Quintas", "Importadas de Tiendana", "270", "29", "1–31 oct 2026", "$6.462.700", "Con cuidado: las fechas se repartieron al importar"],
    ["Quintas", "Hechas en VendiMax", "2", "1", "8 nov 2026", "$29.500", "Sí, pero son muy pocas"],
    ["Restrepo", "Simuladas (estimado)", "317", "14", "oct 2026 (vie–sáb)", "$8.463.600", "Solo para demostrar el código"],
], [1.9 * cm, 2.6 * cm, 1.5 * cm, 1.2 * cm, 2.3 * cm, 2.3 * cm, 4.8 * cm]))
h(P("Las ventas de octubre en Quintas son reales en productos y totales, pero <b>no en el día exacto</b>: Tiendana solo dejó ver el listado y las fechas se repartieron a lo largo del mes al importarlas. Por eso el patrón semanal que aprenda Prophet con esos datos <b>no es confiable</b>. En el informe se presentan como datos de prueba del método y el modelo se re-entrena con las ventas reales que VendiMax va guardando desde noviembre."))
h(Image(str(S / "g_quintas.png"), width=16.6 * cm, height=6.0 * cm))
h(P("Figura 2. Ventas por día de Quintas en octubre (datos importados; el día exacto de cada venta es aproximado).", "nota"))
h(P("Mínimos recomendados: <b>8 a 12 semanas</b> de ventas reales para que el patrón semanal sea estable, y <b>1 año</b> para activar el patrón anual.", "p"))

h(P("5. Los tres modelos", "h1"))
h(P("Modelo 1 – Ventas en $ por día y por sede", "h2"))
h(P("Un modelo de Prophet por sede. Configuración propuesta:"))
h(P("m = Prophet(weekly_seasonality=True, yearly_seasonality=False,\n            interval_width=0.80, changepoint_prior_scale=0.05)\nm.add_country_holidays(country_name='CO')\nm.add_regressor('quincena')   # 1 los días 14–16 y 29–1, 0 el resto\nm.fit(df)                     # df: ds, y, quincena\nfuturo = m.make_future_dataframe(periods=14)\npronostico = m.predict(futuro)   # yhat, yhat_lower, yhat_upper".replace("\n", "<br/>").replace("  ", "&nbsp;&nbsp;"), "f"))
for x_ in L([
    "<b>Horizonte:</b> 14 días. Se recorta a 0 cualquier valor negativo.",
    "<b>Quincena:</b> se prueba como regresor (0/1) y como evento con ventana (lower_window/upper_window). Se queda la que mejor acierte en la validación.",
    "<b>Respuesta para el dueño:</b> “¿qué día del mes vende más?” sale de sumar el efecto semanal + quincena + festivos del pronóstico.",
]): h(x_)
h(P("Modelo 2 – Unidades por producto", "h2"))
h(P("Hay 28 productos activos y muchos se venden poco. Se usan dos caminos:"))
for x_ in L([
    "<b>Productos frecuentes</b> (por ejemplo, 30 o más ventas en el periodo): un Prophet por producto con la misma configuración.",
    "<b>Productos poco frecuentes:</b> pronóstico <i>top-down</i>: ventas totales en unidades del modelo de la sede × participación histórica del producto (sus ventas / total de las últimas semanas). Así no se entrenan modelos con casi puros ceros.",
]): h(x_)
h(P("Modelo 3 – Días que alcanza el inventario (sin entrenar nada nuevo)", "h2"))
h(P("Se combinan las unidades pronosticadas con las recetas. Para cada insumo i y día futuro d:"))
h(P("consumo(i, d) = Σ<sub>productos p</sub> unidades(p, d) × receta(p, i)<br/>días que alcanza = primer día d en que stock(i) − Σ consumo(i, hasta d) &lt; 0<br/>cantidad a comprar = Σ consumo(i, próximos 7 días) + stock mínimo(i) − stock(i)", "f"))
h(P("Para no quedarse cortos, la cantidad a comprar usa la banda alta del pronóstico (<b>yhat_upper</b>) en lugar del valor esperado: funciona como stock de seguridad. Esta parte reemplaza la fórmula de promedio de 30 días que usa la app hoy."))

h(P("6. Cómo se mide si acierta", "h1"))
h(P("Se usa la validación cruzada de series de tiempo de Prophet: se entrena con los primeros días, se predice la semana siguiente, se compara con lo que realmente pasó, y se repite corriendo la ventana hacia adelante."))
h(P("from prophet.diagnostics import cross_validation, performance_metrics<br/>cv = cross_validation(m, initial='28 days', period='7 days', horizon='7 days')<br/>metricas = performance_metrics(cv)   # mae, rmse, mape, coverage", "f"))
h(tabla([
    ["Métrica", "Qué significa", "Cómo se lee"],
    ["MAE", "Error promedio en pesos (o unidades)", "“En promedio se equivoca por $X al día”"],
    ["RMSE", "Como el MAE pero castiga más los errores grandes", "Útil para ver si falla feo algunos días"],
    ["MAPE / sMAPE", "Error en porcentaje", "Con días en 0 se usa sMAPE o MAE (el MAPE se dispara)"],
    ["Cobertura", "% de días reales que cayeron dentro del rango", "Debería acercarse al 80 % configurado"],
], [2.6 * cm, 6.6 * cm, 7.4 * cm]))
h(P("<b>Criterio de éxito:</b> Prophet debe tener menor MAE que dos líneas base sencillas: (a) el promedio de los últimos 30 días y (b) el <i>naive estacional</i>: “el próximo viernes vende lo mismo que el promedio de los últimos 4 viernes”. Si no les gana, la app sigue usando la línea base hasta que haya más datos; esto también es un resultado válido para el informe."))

h(P("7. Cómo se conecta con VendiMax", "h1"))
h(tabla([
    ["Paso", "Dónde", "Qué hace"],
    ["1. Notebook", "Jupyter en el PC", "Análisis para el informe: exploración, entrenamiento, validación cruzada y gráficas"],
    ["2. Script nocturno", "pronostico.py en GitHub Actions (cron, gratis)", "Cada noche lee las ventas de Supabase, entrena los modelos y guarda el pronóstico"],
    ["3. Tablas de pronóstico", "Supabase", "pronostico_ventas, pronostico_producto, pronostico_insumo (fecha, sede, yhat, rango)"],
    ["4. App", "Reportes e Inventario", "Gráfica de los próximos 14 días y “te alcanza para N días” por insumo"],
    ["5. Bot de Telegram", "Aviso de las 8 a. m.", "“El queso se acaba el jueves; el viernes es quincena: pide 6 kg”"],
], [3.3 * cm, 4.8 * cm, 8.5 * cm]))
h(P("El mismo código sirve para el notebook y para el script nocturno. Prophet corre en Python, así que no se ejecuta dentro de la app ni del servidor de Supabase. La llave de acceso a la base va como secreto de GitHub, nunca en el código."))

h(P("8. Riesgos y limitaciones", "h1"))
for x_ in L([
    "<b>Pocos datos reales:</b> con menos de 8 semanas el modelo puede no ganarle a la línea base. Se mide y se informa.",
    "<b>Fechas aproximadas de octubre:</b> sirven para probar el método, no para sacar conclusiones del patrón semanal.",
    "<b>Recetas estimadas:</b> el modelo 3 es tan bueno como las recetas (gramos por porción). Las 10 pizzas ya están con el libro de costos real.",
    "<b>Cambios del negocio:</b> promos, precios nuevos o una sede nueva cambian la tendencia. Se pueden marcar como eventos.",
    "<b>Inventario mal contado:</b> si el stock en el sistema no coincide con el real, los “días que alcanza” fallan aunque el pronóstico sea bueno.",
]): h(x_)

h(P("9. Plan de trabajo", "h1"))
h(tabla([
    ["Fase", "Entregable"],
    ["1. Diseño (este documento)", "Variables, modelos, métrica y arquitectura"],
    ["2. Notebook", "Exploración de datos, modelo 1 por sede, validación cruzada contra la línea base, gráficas para el informe"],
    ["3. Modelos 2 y 3", "Unidades por producto y días de inventario con las recetas"],
    ["4. En VendiMax", "Script nocturno, tablas de pronóstico, gráfica en la app y aviso por Telegram"],
    ["5. Re-entrenamiento", "Con 8–12 semanas de ventas reales: repetir la validación y actualizar el informe"],
], [4.8 * cm, 11.8 * cm]))

h(P("Glosario", "h2"))
h(tabla([
    ["Término", "Significado"],
    ["Serie de tiempo", "Datos medidos día a día (o por hora) en orden"],
    ["Estacionalidad", "Patrón que se repite cada cierto tiempo (cada semana, cada año)"],
    ["Regresor", "Variable extra que ayuda a explicar las ventas (ej. 1 si es quincena)"],
    ["Horizonte", "Cuántos días hacia adelante se predice"],
    ["Línea base", "Método sencillo contra el que se compara el modelo"],
], [4.2 * cm, 12.4 * cm], ))
h(Spacer(1, 6))
h(P("Referencias: Taylor, S. J. y Letham, B. (2018). <i>Forecasting at Scale</i>. The American Statistician, 72(1), 37–45. Documentación de Prophet: facebook.github.io/prophet.", "nota"))

doc = SimpleDocTemplate(str(OUT), pagesize=letter, leftMargin=2 * cm, rightMargin=2 * cm, topMargin=1.8 * cm, bottomMargin=2 * cm,
                        title="Modelo predictivo con Prophet – VendiMax", author="VendiMax")
historia = [x for x in historia if x is not None]
doc.build(historia, onFirstPage=pie, onLaterPages=pie)
print(OUT)
