"""FP-Growth y comunicación del piloto. Sin escritura ni envío de Telegram.

El resumen usa únicamente frases verificables. El LLM opcional ordena los
identificadores de esas frases; nunca genera cifras ni instrucciones de compra.
"""
from __future__ import annotations

from collections import Counter
import json
from math import ceil, nextafter
import re

import pandas as pd
import requests


MIN_BASKETS = 20
MIN_COOCCURRENCE = 3
MIN_SUPPORT = 0.05
MIN_CONFIDENCE = 0.25
MIN_LIFT = 1.05


def mine_baskets(orders, ctx, catalog):
    """FP-Growth de pares, por pedido (presencia, no cantidad ni sabores)."""
    baskets = []
    seen = set()
    for row in orders:
        if (row.get("negocio_id"), row.get("punto_id")) != (ctx.negocio_id, ctx.punto_id):
            raise PermissionError("Ticket fuera del alcance de asociaciones")
        if row["id"] in seen:
            raise ValueError("Ticket duplicado en asociaciones")
        seen.add(row["id"])
        if row["estado"] not in {"entregado", "confirmado", "fiado"}:
            raise ValueError("Asociaciones requieren tickets elegibles")
        items = {int(item["productoId"]) for item in row["items"]}
        if not items or not items.issubset(catalog):
            raise ValueError("Ticket sin SKU válido")
        if any(catalog[i]["negocio_id"] != ctx.negocio_id for i in items):
            raise PermissionError("Catálogo de otro negocio en asociaciones")
        baskets.append(items)
    n = len(baskets)
    min_count = max(MIN_COOCCURRENCE, ceil(n * MIN_SUPPORT))
    result = {
        "status": "datos_insuficientes", "baskets": n,
        "min_count": min_count, "min_support": MIN_SUPPORT,
        "min_confidence": MIN_CONFIDENCE, "min_lift": MIN_LIFT,
        "rules": [],
    }
    if n < MIN_BASKETS:
        return result
    columns = sorted(set().union(*baskets))
    if len(columns) > 200 or n > 20000:
        result["status"] = "limite_piloto"
        return result
    from mlxtend.frequent_patterns import fpgrowth

    encoded = pd.DataFrame(
        [[sku in basket for sku in columns] for basket in baskets],
        columns=columns, dtype=bool,
    )
    # Ajuste de una ULP para no excluir un recuento exactamente igual al umbral.
    frequent = fpgrowth(encoded,
        min_support=nextafter(min_count / n, 0.0), use_colnames=True, max_len=2)
    singles = Counter(sku for basket in baskets for sku in basket)
    rules = []
    for row in frequent.itertuples(index=False):
        if len(row.itemsets) != 2:
            continue
        a, b = sorted(row.itemsets)
        count = round(float(row.support) * n)
        if count < min_count:
            continue
        for antecedent, consequent in ((a,b),(b,a)):
            confidence = count / singles[antecedent]
            lift = confidence / (singles[consequent] / n)
            if confidence < MIN_CONFIDENCE or lift < MIN_LIFT:
                continue
            rules.append({
                "from_id": int(antecedent), "to_id": int(consequent),
                "from_name": str(catalog[antecedent]["nombre"]),
                "to_name": str(catalog[consequent]["nombre"]),
                "count": count, "support": round(count / n, 6),
                "confidence": round(confidence, 6), "lift": round(lift, 6),
            })
    rules.sort(key=lambda r: (-r["lift"], -r["count"], -r["confidence"],
                               r["from_id"], r["to_id"]))
    result["rules"] = rules[:20]
    result["status"] = "exploratorio" if rules else "sin_reglas"
    return result


def gemini_order(ids, metadata, *, api_key, model, post=requests.post):
    """Opcional: envía SOLO indicadores agregados, sin nombres ni identificadores.

    Respuesta restringida a una permutación de IDs internos, no texto del modelo.
    Falla a None (resumen determinista) sin exponer secretos o respuestas crudas.
    """
    if not api_key or not re.fullmatch(r"gemini-[A-Za-z0-9][A-Za-z0-9._-]{0,90}", model):
        return None
    allowed = list(ids)
    payload = {
        "systemInstruction": {"parts": [{"text":
            "Ordena los identificadores disponibles por utilidad para un dueño de "
            "restaurante. Prioriza calidad de datos y cautela. Devuelve solo una "
            "permutación completa; no generes texto, cifras ni órdenes."}]},
        "contents": [{"role": "user", "parts": [{"text": json.dumps(
            {"ids": allowed, "indicadores": metadata}, ensure_ascii=False)}]}],
        "generationConfig": {
            "temperature": 0, "maxOutputTokens": 512,
            "responseMimeType": "application/json",
            "responseSchema": {"type": "OBJECT", "properties": {
                "orden": {"type": "ARRAY", "items": {
                    "type": "STRING", "enum": allowed}}},
                "required": ["orden"]},
        },
    }
    try:
        response = post(
            f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
            headers={"x-goog-api-key": api_key, "Content-Type": "application/json"},
            json=payload, timeout=(5,20), allow_redirects=False)
        if response.status_code != 200:
            return None
        parts = response.json()["candidates"][0]["content"]["parts"]
        answer = json.loads("".join(p.get("text","") for p in parts if not p.get("thought")))
        order = answer["orden"]
        if (not isinstance(order, list) or any(not isinstance(v,str) for v in order)
                or len(order) != len(allowed) or set(order) != set(allowed)):
            return None
        return order
    except (requests.RequestException, ValueError, TypeError, KeyError, IndexError, AttributeError):
        return None


def build_summary(report, associations, *, ranker=None):
    """Frases y Telegram de muestra a partir del informe, sin llamadas por defecto."""
    tickets = report["tickets"]
    n = report["observed_days"]
    sample = report["historical_sample_days"]
    facts = {
        "calidad": f"Hay {n} jornadas con registros; el promedio histórico usa {sample}. "
                   "No equivale a una demanda por día calendario.",
    }
    if tickets["values"]:
        v = tickets["values"][0]
        facts["demanda"] = (f"Estimación orientativa para {v['day']}: {v['expected']:g} pedidos. "
                            "No es una garantía.")
    elif report["historical_orders_daily"] is not None:
        facts["demanda"] = (f"Promedio histórico: {report['historical_orders_daily']:g} pedidos "
                            "por jornada registrada. No hay pronóstico vigente.")
    else:
        facts["demanda"] = "Todavía no hay registros suficientes para describir la demanda."
    gaps = sum(i["gap"] is not None and i["gap"] > 0 for i in report["ingredients"])
    if report["ingredients"]:
        facts["inventario"] = (f"El escenario histórico estima consumo de {len(report['ingredients'])} insumos; "
                               f"{gaps} presentan brecha hipotética. "
                               "Verifica existencias, entregas, reservas y caducidades; no es una lista de compra.")
    else:
        facts["inventario"] = "No se puede completar el escenario de insumos con la evidencia disponible."
    if associations.get("status") == "procedencia_no_verificada":
        facts["asociaciones"] = "Las compras conjuntas requieren tickets originales verificables."
    elif associations["rules"]:
        r = associations["rules"][0]
        facts["asociaciones"] = (
            f"En {associations['baskets']} tickets elegibles, {r['from_name']} y "
            f"{r['to_name']} coinciden en {r['count']} pedidos. "
            "Explora un posible combo; asociación no implica causalidad.")
    else:
        facts["asociaciones"] = (
            f"Se analizaron {associations['baskets']} tickets. "
            "Todavía no hay pares que superen los umbrales exploratorios.")
    order = list(facts)
    source = "reglas"
    if ranker is not None:
        # Únicamente categorías/conteos; nada de nombres de productos, clientes,
        # precios, cantidades de ingredientes, IDs de negocio o de sucursal.
        metadata = {"jornadas": n, "muestra": sample, "forecast_disponible": bool(tickets["values"]),
                    "sku_count": len(report["skus"]), "escenario_disponible": bool(report["ingredients"]),
                    "brechas": gaps, "reglas": len(associations["rules"])}
        chosen = ranker(order, metadata)
        if (isinstance(chosen,list) and all(isinstance(x,str) for x in chosen)
                and len(chosen) == len(order) and set(chosen) == set(order)):
            order = chosen
            source = "gemini_priorizacion"
        else:
            source = "reglas_respaldo"
    lines = [facts[k] for k in order]
    # Texto plano deliberado. No hay token ni endpoint Telegram.
    preview = ("VendiMax · Inteligencia (VISTA PREVIA)\n"
               f"Corte: {report['local_day']} · sucursal {report['punto_id']}\n\n"
               + "\n\n".join(lines)
               + "\n\nSolo revisión del dueño. No se envió ninguna alerta ni se generó una orden.")
    return {"source": source, "facts": lines, "telegram_preview": preview[:4000]}


__all__ = ["mine_baskets", "gemini_order", "build_summary"]
