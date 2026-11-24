"""Prueba los componentes de producción con sesiones, informes y Gemini simulados."""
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
        summary=dict(source="reglas", facts=[], telegram_preview="VISTA PREVIA · ejemplo de prueba"),
    )


def probar(engine, profile):
    with engine.launch() as browser:
        page = browser.new_page(**profile, reduced_motion="reduce")
        errors = []
        page.on("pageerror", lambda exc: errors.append(str(exc)))
        page.route("**/api/inteligencia-agente", lambda route: route.fulfill(json={"texto": "Respuesta de prueba"}))
        for suffix, negocio, puntos in [("", 1, [1, 5]), ("?mx", 12, [11])]:
            rows = [dict(negocio_id=negocio, punto_id=p, reporte=reporte(negocio, p)) for p in puntos]
            page.route("**/qa-rows", lambda route: route.fulfill(json=rows))
            page.goto(URL + suffix)
            page.get_by_role("heading", name="Quintas" if negocio == 1 else "Principal", exact=True).wait_for()
            assert page.locator(".vm-intel-hero").count() == 1
            assert page.locator(".vm-intel-card").evaluate("e => getComputedStyle(e).animationName") == "none"
            if negocio == 1:
                assert page.get_by_text("Última jornada con ventas", exact=False).is_visible()
                page.get_by_label("Sucursal del informe").select_option("5")
                page.get_by_text("Parte del historial fue reconstruida.", exact=False).wait_for()
            page.get_by_text("Consultar detalle del informe", exact=True).click()
            page.get_by_text("Ver consumo y stock", exact=True).click()
            page.get_by_text("Vista previa de Telegram", exact=True).click()
            assert "VISTA PREVIA" in page.locator(".vm-telegram-preview").inner_text()
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            page.get_by_text("Consultar Inteligencia · agente", exact=True).click()
            page.get_by_label("Pregunta al agente").fill("¿Qué vendo más?")
            page.get_by_role("button", name="Preguntar").click()
            page.get_by_text("Respuesta de prueba", exact=True).wait_for()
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
