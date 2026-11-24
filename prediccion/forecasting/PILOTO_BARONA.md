# MVP piloto Barona (sin migración)

P0 de seguridad aprobado en [CI](https://github.com/lGomaxl/vendimax/actions/runs/45302363158). El piloto **NO** activa el escritor ni las tablas forecast V2. Staging comercial sigue pendiente.

Desde prediccion/ y tu entorno de Python:
```bash
python -m unittest discover -s tests -p 'test_*.py' -v
python -m forecasting.pilot --negocio 1 --punto 5 --sin-prophet
python -m forecasting.pilot --negocio 1 --punto 1 --sin-prophet
python -m forecasting.pilot --negocio 12 --punto 11 --sin-prophet
```

Cada comando pide la contraseña de usuario normal, consulta solo el tenant/punto permitido y guarda agregados privados en notebooks/privado/piloto-N-P.json (gitignore). No subir ni compartir los archivos. No se guardan tickets individuales, clientes o claves. El día operativo en curso queda excluido. Los estados pendiente y anulado no cuentan.

En app/:
```bash
VITE_FORECAST_PILOT_ENABLED=true npm run dev
```
Iniciar sesión en el negocio y sucursal correspondiente, abrir Inteligencia e importar el archivo JSON local. Si se ven todas las sucursales, solo se puede importar un informe de una sucursal visible. El modo es únicamente de desarrollo; no puede activar el piloto en un build productivo. No utilizar VITE_FORECAST_V2_ENABLED: las tablas todavía no existen.

## Interpretación
- Forecast diario por tickets y SKU con evaluate() / forecast(); en SKU se usan baselines. No hay predicción operativa sin datos suficientes y recientes.
- Promedio histórico sobre hasta 7 jornadas registradas, no calendario; con una sola jornada es descriptivo. Nunca se rellenan días sin tickets con cero.
- Escenario de consumo (mínimo 3 jornadas): repite el ritmo histórico y combina recetas actuales con distribución empírica de combinaciones observadas, ponderadas por unidades. Si falta una receta o sabor, se bloquea el total completo. No afirma predecir sabores futuros.
- El escenario de stock usa el stock registrado al generar el informe. La brecha teórica supone sin recepciones, reservas ni merma, cobertura de 3 jornadas y plazo registrado del proveedor. No es una cantidad de compra, no sustituye plan_compras y no se utiliza para alertas. Los perecederos requieren lotes y vencimientos.
- Requiere validar cada cuenta, datos actuales, estados, corte horario y casos reales antes de clientes externos. No usar snapshots obsoletos como previsiones operativas. Sin despliegue ni merge a main.

## P1: FP-Growth, resumen y Telegram de muestra

El informe v2 contiene reglas direccionales de pares mediante FP-Growth (mlxtend), con soporte, confianza, lift y recuento de pedidos. Se usan solo tickets elegibles de la sucursal, presencia del SKU principal y ninguna unidad extra por sabor. Se requieren al menos 20 tickets, 3 coocurrencias y 5% de soporte; confianza >= 25% y lift >= 1.05. Son umbrales exploratorios, no evidencia causal.

El resumen y el mensaje de Telegram se construyen por defecto con frases deterministas a partir de los agregados del motor. No se envía ningún mensaje. Si quieres demostrar Gemini, instala las dependencias actualizadas y configura SOLO en prediccion/.env privado:

```dotenv
VENDIMAX_PILOT_GEMINI_KEY=tu_clave_privada
VENDIMAX_PILOT_GEMINI_MODEL=gemini-3.5-flash-lite
```

```bash
python -m forecasting.pilot --negocio 1 --punto 5 --sin-prophet --gemini --confirmar-envio-agregados
```

El uso es opt-in: envía únicamente conteos/categorías agregados, sin identidad, productos, montos ni pedidos; la respuesta solo puede reordenar frases preaprobadas. Si falla la API se usa el resumen determinista y se marca el origen. No se han probado credenciales reales en CI. Regenera el JSON privado (schema vendimax-pilot-2) antes de importarlo en Inteligencia. No subir archivos ni secretos a GitHub.

No usar las reglas para activar promociones, compras o notificaciones sin intervención del dueño. El bot existente de Gomax permanece intacto; la integración de alertas en vivo y despliegue siguen pendientes de aprobación.



> **Actualización:** la carga manual del JSON fue reemplazada en la rama por publicación a Supabase y consulta automática. Ver [Arquitectura de Inteligencia](ARQUITECTURA_INTELIGENCIA.md). La CLI piloto de archivos queda sólo como diagnóstico offline, no como UI final.
