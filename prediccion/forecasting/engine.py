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



# Negocios de prueba cuyas ventas inventadas (origen = 'demo') se aceptan para
# mostrar la Inteligencia en la presentación. Barona Pizza MX (12) es una empresa
# de prueba: sus resultados son solo de demostración, no evidencia. Ver DATOS.md.
NEGOCIOS_DEMO = frozenset({12})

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
    min_recent_observed: int = 3
    min_baseline_observed: int = 3
    baseline_observations: int = 7
    min_mae_folds: int = 3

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
        if self.min_baseline_observed < 1 or self.baseline_observations < self.min_baseline_observed:
            raise ValueError("Configuración del promedio de observaciones inválida")
        if self.min_mae_folds < 1:
            raise ValueError("Número de bloques del MAE inválido")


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
    baseline_sample_days: int = 0
    baseline_window_days: int = 0
    method_description: str = ""
    disclaimer: str = ""
    display_message: str = ""
    historical_mae: float | None = None
    historical_mae_folds: int = 0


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

    Incluye ventas de VendiMax (origen NULL/vendimax), Tiendana y cargada
    (manual real). No admite etiquetas desconocidas ni 'estimado' heredado
    sin verificación de su procedencia. Anulados no aportan demanda.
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
    # Asegura que fuentes futuras o de prueba no entren silenciosamente al modelo.
    # La BD revisada el 23-11-2026 no tiene origen='estimado'; si reaparece debe
    # validarse la procedencia antes de convertirlo a 'cargada' o 'tiendana'.
    fuentes = raw["origen"] if "origen" in raw.columns else pd.Series(None, index=raw.index)
    fuentes = fuentes.fillna("vendimax").astype(str).str.strip().str.lower()
    fuentes = fuentes.replace("", "vendimax")
    permitidas = {"vendimax", "tiendana", "cargada"}
    if context.negocio_id in NEGOCIOS_DEMO:
        permitidas.add("demo")
    desconocidas = sorted(set(fuentes) - permitidas)
    if desconocidas:
        raise ValueError(
            f"Origen de pedido no verificado: {desconocidas}. "
            "Verifica procedencia y normaliza antes de entrenar."
        )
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


def _baseline(
    train: pd.Series,
    dates: pd.DatetimeIndex,
    method: str,
    *,
    lookback_days: int | None = None,
    max_observations: int = 7,
    minimum_recent: int = 1,
) -> np.ndarray:
    """media7 usa hasta las 7 jornadas CON ventas recientes; huecos = desconocidos.

    En backtesting y forecast se usa la misma ventana retrospectiva. Así el MAE
    reportado sí corresponde a la receta del promedio que mostramos al cliente.
    """
    hist = train.dropna()
    if hist.empty:
        raise ValueError("No hay historial para predecir")
    if method == "media7" and lookback_days is not None:
        cutoff = train.index.max()
        hist = hist.loc[hist.index > cutoff - pd.Timedelta(days=lookback_days)]
        if len(hist) < minimum_recent:
            raise ValueError("Insuficientes días recientes con ventas observadas")
    result = []
    for day in dates:
        if method == "ultimo":
            value = hist.iloc[-1]
        elif method == "media7":
            value = hist.iloc[-max_observations:].mean()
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
            methods = {}
            for method in BASELINES:
                try:
                    methods[method] = _baseline(
                        train, test.index, method,
                        lookback_days=pol.recent_window_days if method == "media7" else None,
                        max_observations=pol.baseline_observations,
                        minimum_recent=pol.min_baseline_observed if method == "media7" else 1,
                    )
                except ValueError:
                    notes.append(f"Baseline {method} no evaluable al corte {train.index.max().date()}")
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
        """Baseline media7 como fallback; Prophet sólo si supera a ese baseline."""
        default = "media7"
        if evaluation is None or evaluation.metrics.empty:
            return default
        tab = evaluation.metrics
        baselines = tab[tab["metodo"] == default]
        prop = tab[tab["metodo"] == "prophet"]
        if baselines.empty or prop.empty or observed < self.policy.min_prophet_selection:
            return default
        base_row = baselines.iloc[0]
        prop_row = prop.iloc[0]
        if min(int(base_row["bloques"]), int(prop_row["bloques"])) < self.policy.min_prophet_folds:
            return default
        # Exigir exactamente los mismos cortes/días de evaluación.
        pred = evaluation.predictions
        a = set(zip(pred.loc[pred["metodo"] == "prophet", "corte"],
                    pred.loc[pred["metodo"] == "prophet", "dia"]))
        b = set(zip(pred.loc[pred["metodo"] == default, "corte"],
                    pred.loc[pred["metodo"] == default, "dia"]))
        if not a or a != b:
            return default
        mae_base = float(base_row["mae"])
        mae_prop = float(prop_row["mae"])
        if (np.isfinite(mae_base) and np.isfinite(mae_prop)
                and mae_base > 0
                and mae_prop <= mae_base * (1 - self.policy.min_prophet_improvement)):
            return "prophet"
        return default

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
        """Pronóstico futuro o proyección de investigación, nunca escritura a BD.

        Un Prophet no elegible se reemplaza por un promedio de 3-7 días observados
        recientemente; datos antiguos o muy escasos no generan predicción operativa.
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
        pol = self.policy
        empty = pd.DataFrame(columns=["ds", "yhat", "yhat_lower", "yhat_upper"])
        disclaimer_base = (
            "Esta es una estimación inicial, no una garantía de ventas. "
            "A medida que registres ventas de forma constante, VendiMax podrá evaluar "
            "mejor sus errores históricos y personalizar tus estimaciones. "
            "Los días sin ventas registradas no se interpretan como cero ventas."
        )

        def blocked(status: str, why: str) -> ForecastResult:
            return ForecastResult(
                context, run_id, None, status, empty, observed, last, research,
                [why], baseline_window_days=pol.recent_window_days,
                display_message="Todavía no hay datos suficientes y recientes para estimar pedidos.",
                disclaimer="Registra tus ventas regularmente para obtener una estimación. "
                           "Un día sin ventas registradas no significa necesariamente que el negocio haya cerrado.",
            )

        if last is None or observed < pol.min_baseline_observed:
            return blocked("solo_descriptivos",
                           f"Menos de {pol.min_baseline_observed} días con ventas registradas")
        age = (today - last).days
        if age > pol.stale_after_days and not research:
            return blocked("bloqueado_por_antiguedad",
                           f"Última venta observada hace {age} días; no emitir estimación operativa")

        anchor = last if research else today
        recientes = s.loc[(s.index > anchor - pd.Timedelta(days=pol.recent_window_days))
                          & (s.index <= anchor)].dropna()
        n_recent = int(len(recientes))
        min_required = max(pol.min_baseline_observed, pol.min_recent_observed)
        if n_recent < min_required:
            return blocked("bloqueado_por_cobertura",
                           f"Solo {n_recent} días observados en los últimos "
                           f"{pol.recent_window_days}; mínimo provisional {min_required}")
        sample_size = min(n_recent, pol.baseline_observations)
        dates = pd.date_range(anchor + pd.Timedelta(days=1),
                              periods=pol.horizon, freq="D")
        notes: list[str] = []
        if evaluation is None:
            notes.append("Sin evaluación suministrada: promedio reciente conservador")
        # Con menos de siete jornadas recientes, nunca promocionar Prophet
        # automáticamente: el cliente recibe solo un promedio preliminar.
        method = (
            self._choose_method(evaluation, observed)
            if sample_size >= pol.baseline_observations else "media7"
        )
        if method == "prophet":
            try:
                yhat, low, high = _prophet(
                    s, dates, context, promotions, anchor, pol.min_prophet_train)
            except (ImportError, ValueError, RuntimeError) as exc:
                method = "media7"
                notes.append(f"Prophet no pudo ajustarse; promedio reciente ({type(exc).__name__})")
        if method != "prophet":
            yhat = _baseline(
                s.loc[s.index <= anchor], dates, "media7",
                lookback_days=pol.recent_window_days,
                max_observations=pol.baseline_observations,
                minimum_recent=pol.min_baseline_observed,
            )
            low = np.full(len(yhat), np.nan)
            high = np.full(len(yhat), np.nan)
            notes.append("El promedio no tiene intervalo de confianza calibrado")
        else:
            notes.append("Intervalos de Prophet no calibrados para este negocio")
        forecast = pd.DataFrame({
            "ds": dates, "yhat": yhat,
            "yhat_lower": low, "yhat_upper": high,
        })
        mae: float | None = None
        folds = 0
        # Si el promedio usa sólo 3-6 jornadas, un MAE calculado históricamente
        # con 7 no describe la misma evidencia actual: no mostrarlo.
        comparable_sample = method == "prophet" or sample_size >= pol.baseline_observations
        if comparable_sample and evaluation is not None and not evaluation.metrics.empty:
            match = evaluation.metrics[evaluation.metrics["metodo"] == method]
            if not match.empty and int(match.iloc[0]["bloques"]) >= pol.min_mae_folds:
                maybe_mae = float(match.iloc[0]["mae"])
                if np.isfinite(maybe_mae):
                    mae = maybe_mae
                    folds = int(match.iloc[0]["bloques"])
        if method == "media7":
            description = (
                f"Promedio de las últimas {sample_size} jornadas con ventas registradas "
                f"en los últimos {pol.recent_window_days} días."
            )
        else:
            description = "Prophet ajustado con el historial disponible de este negocio y sucursal."
        if research:
            description = "PROYECCIÓN DE INVESTIGACIÓN, no vigente. " + description
        label = {"tickets": "Pedidos", "unidades": "Unidades", "ingresos": "Ingresos"}
        quantity = round(float(yhat[0]))
        name = label[context.target]
        date_label = str(dates[0].date())
        if context.target == "ingresos":
            quantity_text = f"{float(yhat[0]):,.2f} (moneda del negocio)"
        else:
            quantity_text = f"aproximadamente {quantity}"
        display = (
            f"{name} estimados para {date_label}: {quantity_text}."
            if not research else
            f"Proyección histórica de {name.lower()} para {date_label}: {quantity_text}."
        )
        if mae is not None:
            display += (
                f" MAE histórico: {mae:.2f} en {folds} bloques de evaluación. "
                "El MAE no constituye un intervalo garantizado."
            )
        disclaimer = disclaimer_base
        if sample_size < pol.baseline_observations and method == "media7":
            disclaimer = (
                f"Muestra limitada: solo {sample_size} jornadas recientes registradas. "
                + disclaimer_base
            )
        if research:
            disclaimer = "Solo investigación: estas fechas pueden estar en el pasado. " + disclaimer
            notes.append("NO vigente: proyección histórica sin autorización para alertas o compras")
        notes.append("No se calcula compra de inventario ni se escribe en Supabase")
        return ForecastResult(
            context, run_id, method,
            "experimental" if research else (
                "estimacion_preliminar" if method == "media7" and sample_size < pol.baseline_observations
                else "calculado_no_publicado"
            ),
            forecast, observed, last, research, notes,
            baseline_sample_days=sample_size if method == "media7" else 0,
            baseline_window_days=pol.recent_window_days if method == "media7" else 0,
            method_description=description, disclaimer=disclaimer,
            display_message=display,
            historical_mae=mae, historical_mae_folds=folds,
        )
