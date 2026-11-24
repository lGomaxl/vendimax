"""Pruebas responsive de datos y seguridad de representación de Inteligencia."""
from datetime import datetime, timezone
from playwright.sync_api import sync_playwright

URL = "http://127.0.0.1:4181/tests/intelligence/"


def reporte(negocio, punto):
    estimate = dict(status="bloqueado_por_antiguedad", method=None, observed_days=5,
                    sample_days=5, mae=None, folds=0, values=[])
    return dict(
        schema="vendimax-pilot-3", negocio_id=negocio, punto_id=punto, research_only=punto == 5,
        project_host="gkrphmtkaavjyimfzvbd.supabase.co", generated_at=datetime.now(timezone.utc).isoformat(),
        local_day="2026-11-23", last_day="2026-10-31", observed_days=5, historical_sample_days=5,
        historical_sample_start="2026-10-20", historical_sample_end="2026-10-31", historical_orders_daily=2,
        tickets=estimate, skus=[dict(estimate, id=1, name="Producto de prueba", historical_daily=2)],
        ingredients=[], scenario_status="Datos insuficientes", coverage_days=3, disclaimer="Ejemplo de prueba",
        associations=dict(status="datos_insuficientes", baskets=10, min_count=3, min_support=.05,
                          min_confidence=.25, min_lift=1.05, rules=[]),
        summary=dict(source="reglas", facts=[], telegram_preview="BORRADOR no visible"),
    )


def probar(engine, profile):
    with engine.launch() as browser:
        page = browser.new_page(**profile, reduced_motion="reduce")
        errors = []
        peticiones = []
        page.on("pageerror", lambda exc: errors.append(str(exc)))

        def responder_agente(route):
            peticiones.append(route.request.post_data_json)
            if route.request.post_data_json.get("pregunta") == "Diagnóstico de informe":
                route.fulfill(status=404, json={"error": "sin-resultados", "etapa": "informe"})
                return
            route.fulfill(json={
                "texto": "Respuesta de prueba con datos autorizados",
                "modo": "respaldo",
                "aviso": "Gemini no está configurado; informe disponible.",
            })
        page.route("**/api/inteligencia-agente", responder_agente)
        for suffix, negocio, puntos in [("", 1, [1, 5]), ("?mx", 12, [11])]:
            rows = [dict(negocio_id=negocio, punto_id=p, reporte=reporte(negocio, p)) for p in puntos]
            page.route("**/qa-rows", lambda route: route.fulfill(json=rows))
            page.goto(URL + suffix)
            page.get_by_role("heading", name="Resumen de " + ("Quintas" if negocio == 1 else "Principal")).wait_for()
            assert page.locator(".vm-intel-kpi").count() == 4
            assert page.locator(".vm-intel-top-layout .vm-assistant-teaser").count() == 1
            assert page.evaluate("""() => {
              const tarjeta = document.querySelector('.vm-assistant-teaser');
              const kpi = document.querySelector('.vm-intel-kpi');
              return tarjeta && kpi && Boolean(tarjeta.compareDocumentPosition(kpi) & Node.DOCUMENT_POSITION_FOLLOWING);
            }""")
            assert page.get_by_role("heading", name="Actividad histórica").is_visible()
            assert page.get_by_role("list", name="Histograma de demanda por día de la semana").is_visible()
            assert page.get_by_role("heading", name="Asistente de VendiMax").is_visible()
            assert page.get_by_role("heading", name="Consumo e inventario").is_visible()
            assert page.locator("details").count() == 0
            assert "BORRADOR" not in page.locator("body").inner_text()
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            if negocio == 1:
                # Quintas: fechas conocidas, horas inexactas: histograma diario sí; horario no.
                assert page.get_by_role("list", name="Histograma de pedidos por hora").count() == 0
                assert "Tiendana se incluyen por día" in page.locator("body").inner_text()
                page.get_by_role("navigation", name="Elegir sucursal para todos los indicadores").get_by_role("button", name="Restrepo").click()
                page.get_by_role("heading", name="Resumen de Restrepo").wait_for()
                assert page.get_by_role("list", name="Histograma de pedidos por hora").is_visible()
                assert "tickets reconstruidos" in page.locator("body").inner_text()
            # Los atajos consultan realmente el endpoint aislado, no la ayuda.
            page.get_by_role("button", name="¿Qué productos se venden más?").click()
            page.get_by_text("Respuesta de prueba con datos autorizados", exact=True).wait_for()
            assert peticiones[-1]["negocio_id"] == negocio
            assert peticiones[-1]["punto_id"] == (5 if negocio == 1 else 11)
            assert peticiones[-1]["historial"] == []
            assert "Gemini no está configurado" in page.locator(".vm-assistant-thread").inner_text()
            assert page.get_by_role("button", name="Volver a Inteligencia").is_visible()
            assert page.locator(".vm-intel-top-layout .vm-assistant-chat").count() == 1
            assert page.get_by_role("heading", name="Actividad histórica").count() == 0
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            # La flecha regresa al dashboard; reabrir conserva el hilo de la sucursal.
            page.get_by_role("button", name="Volver a Inteligencia").click()
            assert page.get_by_role("heading", name="Actividad histórica").is_visible()
            page.get_by_role("button", name="Abrir chat").click()
            assert page.get_by_text("Respuesta de prueba con datos autorizados", exact=True).is_visible()
            page.get_by_label("Tu pregunta").fill("Diagnóstico de informe")
            page.get_by_role("button", name="Consultar", exact=True).click()
            page.get_by_text("No hay un informe visible", exact=False).wait_for()
            assert peticiones[-1]["historial"] == ["¿Qué productos se venden más?"]
            assert "HTTP 404" in page.locator(".vm-assistant-thread").inner_text()
            page.get_by_role("button", name="Volver a Inteligencia").click()
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            page.unroute("**/qa-rows")
        assert not errors, errors


if __name__ == "__main__":
    with sync_playwright() as pw:
        for engine, profile, name in [
            (pw.chromium, {"viewport": {"width": 1280, "height": 850}}, "Escritorio"),
            (pw.chromium, pw.devices["Pixel 7"], "Pixel 7"),
            (pw.webkit, pw.devices["iPhone 13"], "iPhone 13"),
        ]:
            probar(engine, profile)
            print(name, "OK", flush=True)
