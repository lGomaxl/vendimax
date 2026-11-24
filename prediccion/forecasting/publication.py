"""Contrato JSON para publicar pronósticos V2 SIN escribir en Supabase.

Este módulo permite revisar manualmente un payload. La migración está solamente
propuesta en prediccion/sql/forecast_v2_review_only.sql. No existe escritor aquí.
"""
from __future__ import annotations

from hashlib import sha256
import json
import math
from typing import Any

import pandas as pd

from .engine import EvaluationResult, ForecastResult

ENGINE_VERSION = "forecasting-v2.0.0-experimental"


def prepare_forecast_payload(
    forecast: ForecastResult,
    evaluation: EvaluationResult,
    *,
    engine_version: str = ENGINE_VERSION,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Prepara la estructura de forecast_run/forecast_value, sin writes.

    La misma serie de datos y el mismo modelo producen una run_key estable.
    Solo admite pronósticos operativos que superaron las reglas mínimas del motor.
    """
    if forecast.context != evaluation.context:
        raise ValueError("No se pueden vincular evaluación y proyección de otros clientes")
    if forecast.research_only or forecast.status == "experimental":
        raise ValueError("No publicar proyecciones históricas de investigación")
    if forecast.status not in {"estimacion_preliminar", "calculado_no_publicado"}:
        raise ValueError("No publicar un pronóstico bloqueado o descriptivo")
    if forecast.method not in {"media7", "prophet"} or forecast.forecast.empty:
        raise ValueError("No hay método o filas de pronóstico publicables")
    if forecast.last_observed_day is None:
        raise ValueError("Falta la fecha de última venta")
    if not evaluation.series_fingerprint or len(evaluation.series_fingerprint) != 64:
        raise ValueError("Falta un hash de dataset válido")
    if not engine_version or len(engine_version) > 40:
        raise ValueError("Versión de motor inválida")
    df = forecast.forecast.copy()
    if not {"ds", "yhat", "yhat_lower", "yhat_upper"}.issubset(df.columns):
        raise ValueError("Faltan campos del pronóstico")
    dias = pd.to_datetime(df["ds"]).dt.normalize()
    if dias.duplicated().any() or dias.isna().any() or len(dias) > 30:
        raise ValueError("Días duplicados, inválidos o fuera del horizonte permitido")
    forecast_origin = dias.min() - pd.Timedelta(days=1)
    if list(dias) != list(pd.date_range(forecast_origin + pd.Timedelta(days=1), periods=len(dias))):
        raise ValueError("Horizonte diario no consecutivo u ordenado")
    last = pd.Timestamp(forecast.last_observed_day).normalize()
    if not 0 <= (forecast_origin - last).days <= 7:
        raise ValueError("Última venta obsoleta o futura")
    if df["yhat_lower"].isna().ne(df["yhat_upper"].isna()).any():
        raise ValueError("Intervalos incompletos")
    values: list[dict[str, Any]] = []
    for _, fila in df.iterrows():
        expected = float(fila["yhat"])
        low = None if pd.isna(fila["yhat_lower"]) else float(fila["yhat_lower"])
        high = None if pd.isna(fila["yhat_upper"]) else float(fila["yhat_upper"])
        if (not math.isfinite(expected) or expected < 0
                or (low is not None and (not math.isfinite(low) or low < 0 or low > expected))
                or (high is not None and (not math.isfinite(high) or high < expected))):
            raise ValueError("Pronóstico con valores inválidos")
        values.append({
            "dia": pd.Timestamp(fila["ds"]).date().isoformat(),
            "esperado": round(expected, 4),
            "minimo": None if low is None else round(low, 4),
            "maximo": None if high is None else round(high, 4),
        })
    c = forecast.context
    origin = forecast_origin.date().isoformat()
    digest_input = {
        "tenant": c.negocio_id, "point": c.punto_id, "target": c.target,
        "origin": origin, "method": forecast.method,
        "dataset": evaluation.series_fingerprint,
        "version": engine_version, "values": values,
    }
    digest = sha256(json.dumps(digest_input, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    run = {
        "run_key": digest,
        "negocio_id": c.negocio_id,
        "punto_id": c.punto_id,
        "objetivo": c.target,
        "modelo": forecast.method,
        "estado": forecast.status,
        "research_only": False,
        "fecha_origen": origin,
        "ultima_venta": forecast.last_observed_day.date().isoformat(),
        "dias_observados": forecast.observed_days,
        "dias_muestra": forecast.baseline_sample_days,
        "ventana_dias": forecast.baseline_window_days or 14,
        "dataset_hash": evaluation.series_fingerprint,
        "engine_version": engine_version,
        "mae_historico": forecast.historical_mae,
        "bloques_mae": forecast.historical_mae_folds,
        "descripcion": forecast.method_description,
        "mensaje": forecast.display_message,
        "disclaimer": forecast.disclaimer,
    }
    return run, values
