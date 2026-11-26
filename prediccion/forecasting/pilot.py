"""MVP Barona: series, SKU, recetas y escenario de stock. SOLO lectura.

No publica forecast_run, no escribe pedidos/stock, no envía mensajes.
El archivo privado contiene agregados; no datos de clientes, tickets ni secretos.
"""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
from dataclasses import replace
from datetime import datetime, timezone
from getpass import getpass
import json
from math import isfinite
import os
from pathlib import Path
from urllib.parse import urlparse

import pandas as pd
from dotenv import load_dotenv

from .engine import ForecastingEngine, TenantContext, build_daily_series
from .sku_recipes import SkuDemand, build_sku_daily_series, expand_sku_forecasts
from .replenishment import IngredientDemand, StockPosition, review_replenishment
from .pilot_insights import mine_baskets, build_summary, gemini_order
from .supabase_repository import SupabaseConfig, SupabaseReadRepository


PILOT_POINTS = {(1, 1), (1, 5), (12, 11), (19, 18)}
COVERAGE_DAYS = 3


def _operating_day(value, ctx):
    utc = pd.to_datetime(value, utc=True, errors="raise")
    return (utc.tz_convert(ctx.timezone_name).tz_localize(None)
            - pd.Timedelta(hours=ctx.cutoff_hour)).normalize()


def _number(value):
    if value is None or isinstance(value, bool):
        return None
    try:
        n = float(value)
    except (TypeError, ValueError):
        return None
    return n if isfinite(n) and n >= 0 else None


def _catalog(rows, ctx, *, point=False, key="id"):
    result = {}
    for row in rows:
        if row.get("negocio_id") != ctx.negocio_id or (
                point and row.get("punto_id") != ctx.punto_id):
            raise PermissionError("Catálogo/stock de otro negocio o sucursal")
        ident = int(row[key])
        if ident <= 0 or ident in result:
            raise ValueError("ID de catálogo duplicado o inválido")
        result[ident] = row
    return result


def _completed_orders(orders, ctx, now):
    ids = set()
    day = _operating_day(now, ctx)
    clean = []
    for row in orders:
        if (row.get("negocio_id"), row.get("punto_id")) != (ctx.negocio_id, ctx.punto_id):
            raise PermissionError("Pedidos fuera del alcance piloto")
        if row["id"] in ids:
            raise ValueError("Pedido repetido")
        ids.add(row["id"])
        if row["estado"] not in {"anulado", "pendiente", "confirmado", "entregado", "fiado"}:
            raise ValueError("Estado de pedido desconocido")
        if row["estado"] not in {"entregado", "confirmado", "fiado"}:
            continue
        # Excluir jornada en curso, incluso si hay ventas parciales.
        if _operating_day(row["fecha"], ctx) < day:
            clean.append(row)
    return clean, day


def _estimate(series, ctx, engine, day, prophet=False):
    e = engine.evaluate(series, ctx, include_prophet=prophet)
    f = engine.forecast(series, ctx, evaluation=e, as_of=day)
    return {
        "status": f.status, "method": f.method,
        "observed_days": f.observed_days, "sample_days": f.baseline_sample_days,
        "mae": None if f.historical_mae is None else round(float(f.historical_mae), 3),
        "folds": f.historical_mae_folds,
        "values": [{"day": pd.Timestamp(row.ds).date().isoformat(),
                    "expected": round(float(row.yhat), 3)}
                   for row in f.forecast.itertuples()],
    }


def _historical_mix(orders, ctx, sku, sample_days):
    """Distribución empírica de combinaciones reales, no una pizza imposible.

    Se pondera cada combinación por unidades vendidas, no por número de tickets.
    Nunca se interpreta como mezcla futura validada.
    """
    counts = Counter()
    for order in orders:
        if _operating_day(order["fecha"], ctx) not in sample_days:
            continue
        for item in order["items"]:
            if item.get("productoId") != sku:
                continue
            flavors = item.get("sabores")
            if not isinstance(flavors, list) or not flavors:
                raise ValueError("Faltan sabores históricos en SKU configurable")
            combo = tuple(sorted((int(f["productoId"]), float(f["porciones"])) for f in flavors))
            counts[combo] += float(item["cantidad"])
    if not counts:
        raise ValueError("Sin mezcla observada para SKU configurable")
    total = sum(counts.values())
    return [(combo, count / total) for combo, count in sorted(counts.items())]


def _scenario(orders, ctx, sample, catalog, ingredients, stock):
    """Replicar ritmo histórico 7 días hipotéticos; stock actual, no compra."""
    rates = sample.mean(axis=0)
    units = {i: r["unidad"] for i, r in ingredients.items()}
    totals = defaultdict(lambda: [0.0] * 7)
    fingerprint = None
    for sku, rate in rates.items():
        if rate <= 0:
            continue
        product = catalog[int(sku)]
        if product.get("sabores"):
            alternatives = _historical_mix(orders, ctx, int(sku), set(sample.index))
        else:
            alternatives = [(None, 1.0)]
        for mix, weight in alternatives:
            expanded = expand_sku_forecasts(
                [SkuDemand(ctx, int(sku), (float(rate) * weight,) * 7,
                           validated=False, flavor_portions=mix)],
                list(catalog.values()), units)
            fingerprint = expanded.catalog_fingerprint
            for ing in expanded.ingredients:
                for k, amount in enumerate(ing.daily_expected):
                    totals[ing.ingredient_id][k] += amount
    results = []
    for iid, demand in sorted(totals.items()):
        item = ingredients[iid]
        current = stock.get(iid)
        on_hand = _number(current.get("cantidad")) if current is not None else None
        minimum = _number(item.get("stock_minimo"))
        lead = _number(item.get("dias_entrega"))
        life = _number(item.get("vida_util_dias"))
        gap = None
        reason = "Falta stock, mínimo o plazo del proveedor"
        if on_hand is not None and minimum is not None and lead is not None and lead.is_integer():
            days = int(lead) + COVERAGE_DAYS
            if days > 7:
                reason = "El plazo y la cobertura exceden el escenario de siete jornadas"
            elif life is not None and (not life.is_integer() or life < 1):
                reason = "Vida útil inválida"
            else:
                position = StockPosition(ctx, iid, item["unidad"], on_hand, minimum,
                    int(lead), COVERAGE_DAYS, perishable=life is not None,
                    shelf_life_days=int(life) if life is not None else None)
                ingredient_demand = IngredientDemand(ctx, iid, item["unidad"],
                    tuple(demand), source="sku_recipe", backtested=False)
                # No se habilita la sugerencia operativa: el motor bloquea muestras no validadas.
                review = review_replenishment(ingredient_demand, position)
                if review.suggested_quantity is not None:
                    raise RuntimeError("El escenario no puede generar una compra operativa")
                # Brecha hipotética SIN entradas, reservas ni merma. No redondear a paquetes.
                gap = round(max(0.0, sum(demand[:days]) + minimum - on_hand), 3)
                reason = ("Revisar existencias, entradas, reservas y vencimientos; "
                          "no es una cantidad recomendada de compra")
        results.append({
            "id": iid, "name": str(item["nombre"]), "unit": item["unidad"],
            "daily": round(demand[0], 3), "stock": on_hand, "minimum": minimum,
            "lead_days": lead, "shelf_life_days": life, "gap": gap,
            "note": reason,
        })
    return results, fingerprint


def build_pilot_report(ctx, orders, products, ingredients, stocks, *, now=None,
                       project_host, include_prophet=True, ranker=None):
    if (ctx.negocio_id, ctx.punto_id) not in PILOT_POINTS:
        raise PermissionError("El piloto está limitado a Barona")
    now = now or datetime.now(timezone.utc)
    if pd.Timestamp(now).tzinfo is None:
        raise ValueError("now debe tener zona horaria")
    catalog = _catalog(products, ctx)
    insumos = _catalog(ingredients, ctx)
    inventory = _catalog(stocks, ctx, point=True, key="insumo_id")
    clean, day = _completed_orders(orders, ctx, now)
    sku_ctx = replace(ctx, target="unidades")
    ticket_ctx = replace(ctx, target="tickets")
    engine = ForecastingEngine()
    daily = build_daily_series(clean, ticket_ctx)
    series = build_sku_daily_series(clean, sku_ctx)
    if set(series.columns) - set(catalog):
        raise ValueError("SKU histórico no identificado en catálogo")
    # Mismas jornadas observadas para tasas históricas de pedidos, SKU y sabores.
    sample = series.dropna(how="all").tail(7)
    ticket_result = _estimate(daily, ticket_ctx, engine, day, prophet=include_prophet)
    sku_results = []
    for sku in series.columns:
        item = catalog[int(sku)]
        result = _estimate(series[sku], sku_ctx, engine, day, prophet=False)
        if not item.get("activo", True):
            result["values"] = []
            result["status"] = "producto_inactivo"
        sku_results.append({
            "id": int(sku), "name": str(item["nombre"]),
            "historical_daily": round(float(sample[sku].mean()), 3), **result,
        })
    sku_results.sort(key=lambda r: (-r["historical_daily"], r["id"]))
    scenario, fingerprint = [], None
    scenario_status = "Se necesitan al menos tres jornadas observadas"
    if len(sample) >= 3:
        try:
            scenario, fingerprint = _scenario(clean, sku_ctx, sample, catalog, insumos, inventory)
            scenario_status = "Escenario histórico, no orden de compra"
        except (ValueError, KeyError, TypeError) as exc:
            # Si falta UNA receta/mix, no publicar totales parciales.
            scenario_status = "Consumo bloqueado: datos de receta o mezcla incompletos"
    # Los días sin ventas registradas no se interpretan como días cerrados.
    observed = daily.dropna()
    report = {
        "schema": "vendimax-pilot-2", "project_host": project_host,
        "negocio_id": ctx.negocio_id, "punto_id": ctx.punto_id,
        "generated_at": pd.Timestamp(now).tz_convert("UTC").isoformat(),
        "local_day": day.date().isoformat(),
        "timezone": ctx.timezone_name,
        "last_day": None if observed.empty else observed.index[-1].date().isoformat(),
        "observed_days": len(observed),
        "historical_sample_days": len(sample),
        "historical_sample_start": None if sample.empty else sample.index[0].date().isoformat(),
        "historical_sample_end": None if sample.empty else sample.index[-1].date().isoformat(),
        "historical_orders_daily": None if observed.empty else round(float(observed.tail(7).mean()), 3),
        "tickets": ticket_result,
        "skus": sku_results,
        "ingredients": scenario,
        "scenario_status": scenario_status,
        "catalog_hash": fingerprint,
        "coverage_days": COVERAGE_DAYS,
        "disclaimer": ("Promedios de jornadas con registros, no de todos los días calendario. "
                       "Al registrar ventas constantemente mejoraremos la evaluación. "
                       "La mezcla y recetas históricas no garantizan consumo futuro. "
                       "No genera compras, alertas ni movimientos de stock."),
    }
    report["associations"] = mine_baskets(clean, ctx, catalog)
    report["summary"] = build_summary(report, report["associations"], ranker=ranker)
    return report


def main():
    parser = argparse.ArgumentParser(description="Informe privado de Barona, solo lectura")
    parser.add_argument("--negocio", required=True, type=int)
    parser.add_argument("--punto", required=True, type=int)
    parser.add_argument("--sin-prophet", action="store_true")
    parser.add_argument("--gemini", action="store_true", help="Priorizar frases con Gemini")
    parser.add_argument("--confirmar-envio-agregados", action="store_true",
        help="Autoriza enviar indicadores agregados sin nombres a Gemini")
    args = parser.parse_args()
    if (args.negocio, args.punto) not in PILOT_POINTS:
        parser.error("Solo Barona: 1/1, 1/5, 12/11")
    root = Path(__file__).resolve().parents[1]
    load_dotenv(root / ".env")
    ranker = None
    if args.gemini:
        if not args.confirmar_envio_agregados:
            parser.error("--gemini requiere --confirmar-envio-agregados")
        key = os.getenv("VENDIMAX_PILOT_GEMINI_KEY")
        if not key:
            parser.error("Configura VENDIMAX_PILOT_GEMINI_KEY en .env privado")
        model = os.getenv("VENDIMAX_PILOT_GEMINI_MODEL", "gemini-3.5-flash-lite")
        ranker = lambda ids, metadata: gemini_order(ids, metadata, api_key=key, model=model)
    config = SupabaseConfig(os.environ["SUPABASE_URL"], os.environ["SUPABASE_PUBLISHABLE_KEY"])
    email = os.getenv("VENDIMAX_EMAIL") or input("Correo usuario normal: ").strip()
    pwd = getpass("Contraseña (no se guarda): ")
    repo = SupabaseReadRepository.sign_in(config, email, pwd)
    del pwd
    try:
        ctx = repo.context(args.negocio, args.punto, target="unidades")
        report = build_pilot_report(ctx, repo.orders(ctx), repo.products(ctx),
            repo.ingredients(ctx), repo.stock(ctx),
            project_host=urlparse(config.url).hostname,
            include_prophet=not args.sin_prophet, ranker=ranker)
    finally:
        repo.close()
    folder = root / "notebooks" / "privado"
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"piloto-{args.negocio}-{args.punto}.json"
    # Evitar que el archivo local quede accesible a otros usuarios del equipo.
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | getattr(os, "O_NOFOLLOW", 0), 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as file:
        os.fchmod(file.fileno(), 0o600)
        json.dump(report, file, ensure_ascii=False, indent=2, allow_nan=False)
    print("Informe privado:", path)
    print("Pedidos:", report["tickets"]["status"], "· SKU:", len(report["skus"]))
    print("Consumo:", report["scenario_status"], "· insumos:", len(report["ingredients"]))
    print("Asociaciones:", report["associations"]["status"], "· reglas:", len(report["associations"]["rules"]))
    print("Resumen:", report["summary"]["source"])
    print("Sin escrituras en Supabase ni mensajes.")


if __name__ == "__main__":
    main()
