"""Motor experimental de demanda VendiMax: evaluate() y forecast().

No conecta a Supabase, no guarda predicciones y no envía alertas.
Sus entradas siempre son series locales de UN negocio y UNA sucursal.
La política impide tratar una investigación como un pronóstico de producción.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
from hashlib import sha256
from typing import Literal
from uuid import uuid4
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd


Target = Literal["tickets", "unidades", "ingresos"]
Method = Literal["ultimo", "media7", "media4_semanal", "prophet"]
BASELINES: tuple[str, ...] = ("ultimo", "media7", "media4_semanal")


@dataclass(frozen=True)
class TenantContext:
    negocio_id: int
    punto_id: int
    country_code: str
    timezone_name: str
    target: Target = "tickets"
    cutoff_hour: int = 6

    def __post_init__(self) -> None:
        if self.negocio_id <= 0 or self.punto_id <= 0:
            raise ValueError("negocio_id y punto_id deben ser positivos")
        if not 0 <= self.cutoff_hour <= 23:
            raise ValueError("cutoff_hour fuera de rango")
        if self.target not in ("tickets", "unidades", "ingresos"):
            raise ValueError("target debe ser tickets, unidades o ingresos")
        if len(self.country_code) != 2 or not self.country_code.isalpha():
            raise ValueError("country_code debe tener 2 letras ISO")
        ZoneInfo(self.timezone_name)

    def identity(self) -> tuple[int, int, str]:
        return (self.negocio_id, self.punto_id, self.target)


@dataclass(frozen=True)
class ForecastPolicy:
    horizon: int = 7
    max_folds: int = 4
    min_train_observed: int = 14
    min_test_observed: int = 3
    min_prophet_train: int = 18
    min_prophet_selection: int = 56
    min_prophet_folds: int = 3
    min_prophet_improvement: float = 0.10
    stale_after_days: int = 7
    recent_window_days: int = 14
    min_recent_observed: int = 4

    def __post_init__(self) -> None:
        if not 1 <= self.horizon <= 30 or not 1 <= self.max_folds <= 30:
            raise ValueError("Horizonte o número de folds inválido")
        if self.min_train_observed < 2 or self.min_test_observed < 1:
            raise ValueError("Mínimos de entrenamiento/prueba inválidos")
        if self.min_prophet_train < 2 or self.min_prophet_selection < self.min_prophet_train:
            raise ValueError("Umbrales de Prophet inválidos")
        if not 0 <= self.min_prophet_improvement < 1 or self.stale_after_days < 0:
            raise ValueError("Política de selección inválida")
        if self.recent_window_days < 1 or not 1 <= self.min_recent_observed <= self.recent_window_days:
            raise ValueError("Política de cobertura reciente inválida")


@dataclass
class EvaluationResult:
    context: TenantContext
    run_id: str
    predictions: pd.DataFrame
    metrics: pd.DataFrame
    observed_days: int
    folds: int
    last_observed_day: pd.Timestamp | None
    series_fingerprint: str
    notes: list[str] = field(default_factory=list)
    generated_at_utc: str = field(default_factory=lambda: datetime.now(timezone.utc).isoformat())


@dataclass
class ForecastResult:
    context: TenantContext
    run_id: str
    method: str | None
    status: str
    forecast: pd.DataFrame
    observed_days: int
    last_observed_day: pd.Timestamp | None
    research_only: bool
    notes: list[str] = field(default_factory=list)
    generated_at_utc: str = field(default_factory=lambda: datetime.now(timezone.utc).isoformat())


def _fingerprint(s: pd.Series) -> str:
    """Identidad reproducible de valores+fechas; no es un ID de negocio."""
    return sha256(pd.util.hash_pandas_object(s, index=True).values.tobytes()).hexdigest()


def _local_day(value: str | pd.Timestamp | None, context: TenantContext) -> pd.Timestamp:
    if value is None:
        return pd.Timestamp.now(tz=context.timezone_name).tz_localize(None).normalize()
    instant = pd.Timestamp(value)
    if instant.tzinfo is not None:
        instant = instant.tz_convert(context.timezone_name).tz_localize(None)
    return instant.normalize()


def build_daily_series(
    orders: list[dict] | pd.DataFrame,
    context: TenantContext,
) -> pd.Series:
    """UTC de Supabase -> hora local -> día operativo, estrictamente por tenant.

    Incluye los orígenes estimado (captura manual real), tiendana y vendimax.
    Anulados no aportan demanda. Días no registrados se marcan NaN, nunca cero.
    Esta función no reinterpreta fechas que ya son etiquetas de día operativo.
    """
    raw = pd.DataFrame(orders).copy()
    if raw.empty:
        return pd.Series(dtype=float, name=context.target)
    required = {"negocio_id", "punto_id", "fecha", "estado", "items", "total"}
    if not required.issubset(raw.columns):
        raise ValueError(f"Faltan columnas: {sorted(required - set(raw.columns))}")
    # Fallar en vez de filtrar silenciosamente datos de otro negocio.
    negocios = pd.to_numeric(raw["negocio_id"], errors="coerce")
    if negocios.isna().any() or not negocios.eq(context.negocio_id).all():
        raise PermissionError("Se encontraron ventas de otro negocio; extracción no aislada")
    puntos = pd.to_numeric(raw["punto_id"], errors="coerce")
    raw = raw.loc[puntos.eq(context.punto_id)].copy()
    if raw.empty:
        return pd.Series(dtype=float, name=context.target)
    if "id" in raw.columns and raw["id"].duplicated().any():
        raise ValueError("Hay pedidos duplicados (id repetido)")
    raw = raw.loc[raw["estado"].ne("anulado")].copy()
    if raw.empty:
        return pd.Series(dtype=float, name=context.target)
    utc = pd.to_datetime(raw["fecha"], utc=True, errors="coerce", format="mixed")
    if utc.isna().any():
        raise ValueError("Pedidos con fecha UTC inválida")
    local = utc.dt.tz_convert(context.timezone_name).dt.tz_localize(None)
    raw["dia"] = (local - pd.Timedelta(hours=context.cutoff_hour)).dt.normalize()
    if context.target == "tickets":
        raw["y"] = 1.0
    elif context.target == "ingresos":
        raw["y"] = pd.to_numeric(raw["total"], errors="coerce")
    else:
        def units(items: object) -> float:
            if not isinstance(items, list):
                return float("nan")
            try:
                vals = [float(it["cantidad"]) for it in items]
                if any(not np.isfinite(q) or q <= 0 for q in vals):
                    return float("nan")
                return float(sum(vals))
            except (TypeError, ValueError, KeyError):
                return float("nan")
        raw["y"] = raw["items"].map(units)
    if raw["y"].isna().any() or not np.isfinite(raw["y"].to_numpy(dtype=float)).all():
        raise ValueError("Pedidos con variable objetivo inválida")
    if (raw["y"] < 0).any():
        raise ValueError("La demanda no puede ser negativa")
    values = raw.groupby("dia")["y"].sum().sort_index()
    if values.empty:
        return pd.Series(dtype=float, name=context.target)
    return values.reindex(pd.date_range(values.index.min(), values.index.max(), freq="D")).rename(context.target)


def _series(series: pd.Series) -> pd.Series:
    if not isinstance(series, pd.Series):
        raise TypeError("series debe ser una pd.Series diaria por sucursal")
    s = series.copy()
    if s.empty:
        return pd.Series(dtype=float, name=series.name)
    s.index = pd.DatetimeIndex(pd.to_datetime(s.index))
    if s.index.tz is not None:
        raise ValueError("Las fechas del índice deben ser etiquetas de día LOCAL sin zona horaria")
    if not (s.index == s.index.normalize()).all() or s.index.has_duplicates:
        raise ValueError("Índice con horas o días duplicados")
    s = pd.to_numeric(s, errors="coerce").sort_index().astype(float)
    if np.isinf(s.to_numpy()).any() or (s.dropna() < 0).any():
        raise ValueError("Serie con valores infinitos o negativos")
    return s.reindex(pd.date_range(s.index.min(), s.index.max(), freq="D"))


def _baseline(train: pd.Series, dates: pd.DatetimeIndex, method: str) -> np.ndarray:
    hist = train.dropna()
    if hist.empty:
        raise ValueError("No hay historial para predecir")
    result = []
    for day in dates:
        if method == "ultimo":
            value = hist.iloc[-1]
        elif method == "media7":
            value = hist.iloc[-7:].mean()
        elif method == "media4_semanal":
            same = hist[hist.index.dayofweek == day.dayofweek]
            value = same.iloc[-4:].mean() if len(same) else hist.iloc[-7:].mean()
        else:
            raise ValueError(f"Modelo no soportado: {method}")
        result.append(max(0.0, float(value)))
    return np.asarray(result, dtype=float)


def _promo_flags(
    dates: pd.DatetimeIndex,
    context: TenantContext,
    cutoff: pd.Timestamp,
    promotions: pd.DataFrame | None,
) -> np.ndarray:
    """Promociones conocidas hasta cutoff, separadas por negocio y sucursal.

    Requiere negocio_id, punto_id (admite NaN), inicio, fin, conocido_desde.
    No se estiman efectos causales.
    """
    result = np.zeros(len(dates), dtype=float)
    if promotions is None or promotions.empty:
        return result
    fields = {"negocio_id", "punto_id", "inicio", "fin", "conocido_desde"}
    if not fields.issubset(promotions.columns):
        raise ValueError(f"Promociones sin {sorted(fields - set(promotions.columns))}")
    selected = promotions[
        (promotions["negocio_id"] == context.negocio_id) &
        (promotions["punto_id"].isna() | (promotions["punto_id"] == context.punto_id))
    ]
    for _, item in selected.iterrows():
        known = pd.Timestamp(item["conocido_desde"]).normalize()
        if known > cutoff:
            continue
        start = pd.Timestamp(item["inicio"]).normalize()
        end = pd.Timestamp(item["fin"]).normalize()
        if end < start:
            raise ValueError("Promoción con fecha final antes del inicio")
        result[(dates >= start) & (dates <= end)] = 1.0
    return result


def _prophet(
    train: pd.Series,
    dates: pd.DatetimeIndex,
    context: TenantContext,
    promotions: pd.DataFrame | None,
    cutoff: pd.Timestamp,
    min_observed: int,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Fit NUEVO por corte / forecast; Prophet no tiene partial_fit."""
    from prophet import Prophet

    hist = train.dropna()
    if len(hist) < min_observed or hist.nunique() < 2:
        raise ValueError("Historial insuficiente o constante para Prophet")
    df = pd.DataFrame({"ds": hist.index, "y": hist.to_numpy(dtype=float)})
    model = Prophet(
        growth="flat",
        weekly_seasonality=len(hist) >= 21,
        yearly_seasonality=False,
        daily_seasonality=False,
        seasonality_prior_scale=2,
        holidays_prior_scale=1,
        interval_width=0.80,
        uncertainty_samples=200,
    )
    if context.country_code.upper() in {"CO", "MX"}:
        model.add_country_holidays(country_name=context.country_code.upper())
    marks = _promo_flags(pd.DatetimeIndex(df["ds"]), context, cutoff, promotions)
    has_regressor = np.unique(marks).size == 2
    if has_regressor:
        model.add_regressor("promocion", prior_scale=1.0, standardize=False)
        df["promocion"] = marks
    model.fit(df)
    future = pd.DataFrame({"ds": dates})
    if has_regressor:
        future["promocion"] = _promo_flags(dates, context, cutoff, promotions)
    result = model.predict(future)
    yhat = np.maximum(result["yhat"].to_numpy(dtype=float), 0)
    low = np.maximum(result["yhat_lower"].to_numpy(dtype=float), 0)
    high = np.maximum(result["yhat_upper"].to_numpy(dtype=float), 0)
    return yhat, np.minimum(low, yhat), np.maximum(high, yhat)


class ForecastingEngine:
    """Servicio puro y aislado: evaluate() históricos, forecast() días futuros."""

    def __init__(self, policy: ForecastPolicy | None = None):
        self.policy = policy or ForecastPolicy()

    def evaluate(
        self,
        series: pd.Series,
        context: TenantContext,
        promotions: pd.DataFrame | None = None,
        include_prophet: bool = True,
    ) -> EvaluationResult:
        s = _series(series)
        pol = self.policy
        rows: list[dict] = []
        notes: list[str] = []
        indices = list(range(max(21, pol.min_train_observed), len(s) - pol.horizon + 1, pol.horizon))
        indices = indices[-pol.max_folds:]
        for pos in indices:
            train = s.iloc[:pos]
            test = s.iloc[pos:pos + pol.horizon].dropna()
            if train.notna().sum() < pol.min_train_observed or len(test) < pol.min_test_observed:
                continue
            methods = {m: _baseline(train, test.index, m) for m in BASELINES}
            if include_prophet and train.notna().sum() >= pol.min_prophet_train:
                try:
                    fitted, _, _ = _prophet(train, test.index, context, promotions,
                                            train.index.max(), pol.min_prophet_train)
                    methods["prophet"] = fitted
                except (ImportError, ValueError, RuntimeError) as exc:
                    notes.append(f"Prophet omitido en corte {train.index.max().date()}: {type(exc).__name__}")
            for method, estimate in methods.items():
                for day, real, pred in zip(test.index, test.to_numpy(dtype=float), estimate):
                    rows.append({
                        "negocio_id": context.negocio_id, "punto_id": context.punto_id,
                        "objetivo": context.target, "metodo": method,
                        "corte": train.index.max(), "dia": day,
                        "real": float(real), "predicho": float(pred),
                    })
        predictions = pd.DataFrame(rows, columns=[
            "negocio_id", "punto_id", "objetivo", "metodo", "corte",
            "dia", "real", "predicho",
        ])
        metrics_rows = []
        if len(predictions):
            predictions["error_absoluto"] = (predictions["predicho"] - predictions["real"]).abs()
            predictions["error_firmado"] = predictions["predicho"] - predictions["real"]
            for method, group in predictions.groupby("metodo"):
                total_actual = float(group["real"].sum())
                metrics_rows.append({
                    "metodo": method,
                    "mae": float(group["error_absoluto"].mean()),
                    "wape_pct": 100 * float(group["error_absoluto"].sum()) / total_actual
                                if total_actual > 0 else float("nan"),
                    "sesgo": float(group["error_firmado"].mean()),
                    "dias_prueba": len(group),
                    "bloques": group["corte"].nunique(),
                })
        metrics = pd.DataFrame(metrics_rows, columns=[
            "metodo", "mae", "wape_pct", "sesgo", "dias_prueba", "bloques",
        ])
        if metrics.empty:
            notes.append("Sin suficientes cortes temporales; no se puede seleccionar modelo")
        else:
            # Un método puede tener menos folds que otro; conservar esta advertencia.
            if metrics["dias_prueba"].nunique() > 1:
                notes.append("Prophet y baselines no tienen idénticas ventanas; comparar solo su intersección")
        return EvaluationResult(
            context=context, run_id=str(uuid4()), predictions=predictions, metrics=metrics,
            observed_days=int(s.notna().sum()),
            folds=int(predictions["corte"].nunique()) if len(predictions) else 0,
            last_observed_day=s.last_valid_index(), series_fingerprint=_fingerprint(s), notes=notes,
        )

    def _choose_method(self, evaluation: EvaluationResult | None, observed: int) -> str:
        """No elegir Prophet con evidencia insuficiente aunque su MAE sea menor."""
        if evaluation is None or evaluation.metrics.empty:
            return "media7"
        tab = evaluation.metrics
        baselines = tab[tab["metodo"].isin(BASELINES)]
        if baselines.empty:
            return "media7"
        sufficient = baselines[baselines["bloques"] >= 2]
        best = str(sufficient.sort_values("mae").iloc[0]["metodo"]) if len(sufficient) else "media7"
        prop = tab[tab["metodo"] == "prophet"]
        if prop.empty or observed < self.policy.min_prophet_selection:
            return best
        if int(prop.iloc[0]["bloques"]) < self.policy.min_prophet_folds:
            return best
        reference = baselines[baselines["metodo"] == best]
        if reference.empty:
            return best
        # Solo se acepta selección automática si se evaluó en los mismos días.
        pred = evaluation.predictions
        a = set(zip(pred.loc[pred["metodo"] == "prophet", "corte"],
                    pred.loc[pred["metodo"] == "prophet", "dia"]))
        b = set(zip(pred.loc[pred["metodo"] == best, "corte"],
                    pred.loc[pred["metodo"] == best, "dia"]))
        if not a or a != b:
            return best
        mae_base = float(reference.iloc[0]["mae"])
        mae_prop = float(prop.iloc[0]["mae"])
        if mae_base > 0 and mae_prop <= mae_base * (1 - self.policy.min_prophet_improvement):
            return "prophet"
        return best

    def forecast(
        self,
        series: pd.Series,
        context: TenantContext,
        *,
        evaluation: EvaluationResult | None = None,
        as_of: str | pd.Timestamp | None = None,
        research: bool = False,
        promotions: pd.DataFrame | None = None,
    ) -> ForecastResult:
        """Entrena sobre TODOS los datos disponibles hasta as_of y predice días posteriores.

        research=True: ancla al último día observado, aunque sea antiguo;
        el resultado NO debe enviarse a clientes, compras ni Telegram.
        Sin research, historial anticuado bloquea el pronóstico.
        """
        s = _series(series)
        if evaluation is not None and evaluation.context != context:
            raise ValueError("Evaluación pertenece a otro negocio, sucursal u objetivo")
        today = _local_day(as_of, context)
        if len(s):
            s = s.loc[s.index <= today]
        if evaluation is not None and evaluation.series_fingerprint != _fingerprint(s):
            raise ValueError("El historial cambió desde evaluate(); vuelve a evaluarlo antes de forecast()")
        last = s.last_valid_index() if len(s) else None
        observed = int(s.notna().sum()) if len(s) else 0
        run_id = str(uuid4())
        notes: list[str] = []
        empty = pd.DataFrame(columns=["ds", "yhat", "yhat_lower", "yhat_upper"])
        if last is None or observed < self.policy.min_train_observed:
            return ForecastResult(context, run_id, None, "solo_descriptivos",
                                  empty, observed, last, research,
                                  ["No hay al menos 14 días observados"])
        age = (today - last).days
        if age > self.policy.stale_after_days and not research:
            return ForecastResult(context, run_id, None, "bloqueado_por_antiguedad",
                                  empty, observed, last, False,
                                  [f"Última venta observada hace {age} días; no emitir alertas"])
        recientes = s.loc[s.index > today - pd.Timedelta(days=self.policy.recent_window_days)]
        if not research and recientes.notna().sum() < self.policy.min_recent_observed:
            return ForecastResult(context, run_id, None, "bloqueado_por_cobertura",
                                  empty, observed, last, False,
                                  ["Pocos días con ventas recientes; no inferir días abiertos o cerrados"])
        # En research proyectar desde el último dato registrado, nunca llamar 'mañana'
        # a una fecha ya pasada.
        anchor = last if research else today
        dates = pd.date_range(anchor + pd.Timedelta(days=1),
                              periods=self.policy.horizon, freq="D")
        if evaluation is None:
            notes.append("Sin evaluación suministrada: se utiliza media7 conservadora")
        method = self._choose_method(evaluation, observed)
        yhat: np.ndarray
        if method == "prophet":
            try:
                yhat, low, high = _prophet(s, dates, context, promotions,
                                          anchor, self.policy.min_prophet_train)
            except (ImportError, ValueError, RuntimeError) as exc:
                method = "media7"
                notes.append(f"Prophet no pudo ajustarse; fallback media7 ({type(exc).__name__})")
                yhat = _baseline(s, dates, method)
                low = np.full(len(yhat), np.nan)
                high = np.full(len(yhat), np.nan)
        else:
            yhat = _baseline(s, dates, method)
            # No reportar intervalos estadísticos ficticios para el promedio.
            low = np.full(len(yhat), np.nan)
            high = np.full(len(yhat), np.nan)
        output = pd.DataFrame({"ds": dates, "yhat": yhat,
                               "yhat_lower": low, "yhat_upper": high})
        if method == "prophet":
            notes.append("Intervalos nominales de Prophet; cobertura sin validar para este negocio")
        else:
            notes.append("Sin intervalos calibrados para baselines; incertidumbre pendiente")
        if research and age > self.policy.stale_after_days:
            notes.append("Proyección histórica anclada al último día registrado, NO vigente")
        notes.append("No se calculan compras ni se escribe en Supabase")
        return ForecastResult(
            context, run_id, method, "experimental" if research else "calculado_no_publicado",
            output, observed, last, research, notes,
        )
