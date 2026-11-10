"""Pronóstico nocturno de VendiMax (corre en GitHub Actions cada madrugada).

Para cada punto de venta de cada negocio activo:
  1. Arma la serie de ventas diarias (día de operación = hora Colombia − 6 h). Detecta los días de la semana que
     el punto no abre y los huecos sin registro (3+ días seguidos en 0), que no cuentan como "no vendió".
  2. Entrena Prophet (festivos de Colombia + quincena) y pronostica los próximos 14 días.
  3. Lo valida contra el promedio de los últimos 30 días y le pone una confianza (baja / media / alta).
  4. Pronostica unidades por producto y, con las recetas, cuántos días alcanza cada insumo y cuánto comprar.
  5. Guarda todo en Supabase con pronostico_guardar().

Usa un token propio (PRONOSTICO_TOKEN) que solo sirve para leer ventas y escribir pronósticos; no la llave maestra.

Variables de entorno: SUPABASE_URL, SUPABASE_KEY (llave publicable), PRONOSTICO_TOKEN.
Prueba sin guardar:  python pronostico_nocturno.py --seco
"""
import argparse
import datetime as dt
import logging
import math
import os
import sys
import warnings

import holidays
import numpy as np
import pandas as pd
import requests

for nombre in ("cmdstanpy", "prophet", "prophet.plot"):
    logging.getLogger(nombre).setLevel(logging.CRITICAL)
warnings.filterwarnings("ignore")
from prophet import Prophet  # noqa: E402
from prophet.diagnostics import cross_validation  # noqa: E402

logging.getLogger("cmdstanpy").disabled = True

HORIZONTE = 14            # días hacia adelante
COBERTURA = 7             # días que cubre una compra
MIN_DIAS = 14             # días con ventas para intentar un pronóstico
MIN_VENTAS_PRODUCTO = 30  # ventas para que un producto tenga su propio modelo
HUECO = 3                 # días seguidos en 0 que se toman como "sin registro"
FESTIVOS = holidays.Colombia(years=range(2025, 2032))


# ───────────── Supabase ─────────────

def rpc(nombre: str, cuerpo: dict):
    url = os.environ["SUPABASE_URL"].rstrip("/")
    clave = os.environ["SUPABASE_KEY"]
    r = requests.post(f"{url}/rest/v1/rpc/{nombre}", json=cuerpo, timeout=120,
                      headers={"apikey": clave, "Content-Type": "application/json"})
    if r.status_code >= 400:
        raise RuntimeError(f"{nombre}: {r.status_code} {r.text[:300]}")
    return r.json()


# ───────────── Series ─────────────

def quincena(fechas) -> np.ndarray:
    f = pd.Series(pd.to_datetime(fechas))
    return (f.dt.day.isin([1, 15, 16, 30]) | f.dt.is_month_end).astype(int).to_numpy()


def evento(d: pd.Timestamp) -> str:
    partes = [FESTIVOS.get(d.date(), "")]
    if quincena([d])[0]:
        partes.append("quincena")
    return ", ".join(p for p in partes if p)


def dias_cerrados(s: pd.Series) -> list[int]:
    """Días de la semana en que el punto casi nunca vende (≥ 80 % en 0), mirando solo semanas con ventas."""
    df = s.to_frame("y")
    df["semana"] = df.index.to_period("W")
    activas = df.groupby("semana")["y"].sum()
    df = df[df["semana"].isin(activas[activas > 0].index)]
    if df["semana"].nunique() < 2:
        return []
    cero = df.assign(d=df.index.dayofweek).groupby("d")["y"].apply(lambda x: (x == 0).mean())
    return sorted(int(d) for d, p in cero.items() if p >= 0.8)


def marcar_huecos(y: pd.Series) -> pd.Series:
    """Rachas de HUECO+ días en 0 → NaN (no hubo registro, no es que no se vendió)."""
    y = y.astype(float).copy()
    cero = (y == 0).to_numpy()
    i = 0
    while i < len(cero):
        if cero[i]:
            j = i
            while j < len(cero) and cero[j]:
                j += 1
            if j - i >= HUECO:
                y.iloc[i:j] = np.nan
            i = j
        else:
            i += 1
    return y


def serie(ventas: pd.DataFrame, valor: str, rango: pd.DatetimeIndex, cerrados: list[int], sin_registro) -> pd.DataFrame:
    """ds, y por día abierto; los días sin registro del punto quedan en NaN (Prophet los ignora)."""
    s = ventas.groupby("dia")[valor].sum().reindex(rango, fill_value=0).astype(float)
    s = s[~s.index.dayofweek.isin(cerrados)]
    s[s.index.isin(sin_registro)] = np.nan
    return pd.DataFrame({"ds": s.index, "y": s.to_numpy()})


# ───────────── Prophet ─────────────

def entrenar(df: pd.DataFrame, tendencia: str) -> Prophet:
    m = Prophet(growth=tendencia, weekly_seasonality=True, yearly_seasonality=False, daily_seasonality=False,
                interval_width=0.80, changepoint_prior_scale=0.05)
    m.add_country_holidays(country_name="CO")
    m.add_regressor("quincena")
    m.fit(df.assign(quincena=quincena(df["ds"])))
    return m


def predecir(m: Prophet, fechas: pd.DatetimeIndex) -> pd.DataFrame:
    p = m.predict(pd.DataFrame({"ds": fechas, "quincena": quincena(fechas)}))
    for c in ("yhat", "yhat_lower", "yhat_upper"):
        p[c] = p[c].clip(lower=0)
    return p[["ds", "yhat", "yhat_lower", "yhat_upper"]]


def validar(m: Prophet, df: pd.DataFrame) -> tuple[float | None, float | None]:
    """MAE de Prophet y del promedio de 30 días en validación cruzada de 7 días."""
    hist = df.dropna()
    lapso = (hist["ds"].max() - hist["ds"].min()).days
    if len(hist) < 21 or lapso < 21:
        return None, None
    try:
        cv = cross_validation(m, initial=f"{max(14, lapso // 2)} days", period="7 days", horizon="7 days",
                              disable_tqdm=True)
    except Exception:
        return None, None
    cv["yhat"] = cv["yhat"].clip(lower=0)
    base = [hist[hist["ds"] <= c]["y"].tail(30).mean() for c in cv["cutoff"]]
    return float(np.mean(np.abs(cv["yhat"] - cv["y"]))), float(np.mean(np.abs(np.array(base) - cv["y"])))


def confianza(dias: int, mae_p, mae_b) -> tuple[str, str]:
    if mae_p is None:
        return "baja", f"Con {dias} días de ventas todavía no se puede medir qué tan bien acierta."
    if mae_p >= mae_b:
        return "baja", "Con los datos que hay, el promedio de los últimos 30 días acierta más que el modelo."
    if dias < 56:
        return "baja", f"Acierta más que el promedio, pero con {dias} días de ventas; lo ideal son 8 semanas o más."
    if dias >= 84 and mae_p < 0.9 * mae_b:
        return "alta", "Acierta claramente más que el promedio de los últimos 30 días."
    return "media", "Acierta un poco más que el promedio de los últimos 30 días."


def redondear(valor: float, unidad: str) -> float:
    if valor <= 0 or math.isnan(valor):
        return 0
    if unidad == "unidad":
        return math.ceil(valor)
    paso = 500 if valor >= 1000 else 100
    return math.ceil(valor / paso) * paso


# ───────────── Un punto ─────────────

def pronosticar_punto(neg: dict, punto: dict, ventas: pd.DataFrame, lineas: pd.DataFrame, hoy: pd.Timestamp):
    ayer = hoy - pd.Timedelta(days=1)
    vp = ventas[(ventas["punto_id"] == punto["id"]) & (ventas["dia"] <= ayer)]
    if vp.empty:
        return None
    rango = pd.date_range(vp["dia"].min(), ayer, freq="D")
    total_dia = vp.groupby("dia")["total"].sum().reindex(rango, fill_value=0)
    cerrados = dias_cerrados(total_dia)
    abiertos = total_dia[~total_dia.index.dayofweek.isin(cerrados)]
    sin_registro = abiertos.index[marcar_huecos(abiertos).isna()]
    df = serie(vp, "total", rango, cerrados, sin_registro)
    dias = int((df["y"] > 0).sum())
    hist = df.dropna()
    modelo = {"desde": str(hist["ds"].min().date()), "hasta": str(hist["ds"].max().date()), "dias_datos": dias,
              "dias_cerrados": cerrados, "mae_prophet": None, "mae_base": None}
    if dias < MIN_DIAS:
        modelo.update(confianza="baja", nota=f"Faltan datos: hay {dias} días con ventas y se necesitan al menos {MIN_DIAS}.")
        return modelo, [], []

    tendencia = "linear" if (hist["ds"].max() - hist["ds"].min()).days >= 90 else "flat"
    m = entrenar(df, tendencia)
    futuro = pd.date_range(hoy, hoy + pd.Timedelta(days=HORIZONTE - 1), freq="D")
    futuro = futuro[~futuro.dayofweek.isin(cerrados)]
    p = predecir(m, futuro)
    mae_p, mae_b = validar(m, df)
    nivel, nota = confianza(dias, mae_p, mae_b)
    modelo.update(mae_prophet=None if mae_p is None else round(mae_p, 2),
                  mae_base=None if mae_b is None else round(mae_b, 2), confianza=nivel, nota=nota)
    filas_ventas = [{"dia": str(r.ds.date()), "esperado": round(r.yhat, 2), "minimo": round(r.yhat_lower, 2),
                     "maximo": round(r.yhat_upper, 2), "evento": evento(r.ds)} for r in p.itertuples()]

    # Unidades por producto: Prophet propio para los frecuentes, top-down para el resto
    lp = lineas[(lineas["punto_id"] == punto["id"]) & (lineas["dia"] <= ayer)]
    if lp.empty:
        return modelo, filas_ventas, []
    por_prod = lp.groupby("producto_id").agg(ventas=("pedido", "nunique"), unidades=("cantidad", "sum"))
    por_prod["part"] = por_prod["unidades"] / por_prod["unidades"].sum()
    pu = predecir(entrenar(serie(lp, "cantidad", rango, cerrados, sin_registro), tendencia), futuro)
    pron = []
    for pid, r in por_prod.iterrows():
        if r["ventas"] >= MIN_VENTAS_PRODUCTO:
            f = predecir(entrenar(serie(lp[lp["producto_id"] == pid], "cantidad", rango, cerrados, sin_registro), tendencia), futuro)
        else:
            f = pu.assign(yhat=pu["yhat"] * r["part"], yhat_upper=pu["yhat_upper"] * r["part"])
        pron.append(f[["ds", "yhat", "yhat_upper"]].assign(producto_id=pid))
    pron = pd.concat(pron, ignore_index=True)

    # Insumos: unidades × receta
    recetas = pd.DataFrame(neg["recetas"])
    if recetas.empty:
        return modelo, filas_ventas, []
    consumo = (pron.merge(recetas, on="producto_id")
               .assign(esperado=lambda d: d["yhat"] * d["cantidad"], alto=lambda d: d["yhat_upper"] * d["cantidad"])
               .groupby(["insumo_id", "ds"])[["esperado", "alto"]].sum().reset_index())
    stock = {s["insumo_id"]: float(s["cantidad"]) for s in neg["stock"] if s["punto_id"] == punto["id"]}
    insumos = {i["id"]: i for i in neg["insumos"]}
    fin = hoy + pd.Timedelta(days=COBERTURA)
    filas_insumos = []
    for iid, g in consumo.groupby("insumo_id"):
        if iid not in insumos:
            continue
        g = g.sort_values("ds")
        hay = max(0.0, stock.get(iid, 0.0))
        se_acaba = g.loc[g["esperado"].cumsum() > hay, "ds"]
        semana = g.loc[g["ds"] < fin, "alto"].sum()
        ins = insumos[iid]
        filas_insumos.append({
            "insumo_id": int(iid),
            "consumo_dia": round(float(g["esperado"].mean()), 3),
            "alcanza_dias": int((se_acaba.iloc[0] - hoy).days) if len(se_acaba) else None,
            "comprar": redondear(semana + float(ins["stock_minimo"]) - hay, ins["unidad"]),
        })
    return modelo, filas_ventas, filas_insumos


# ───────────── Todo ─────────────

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--seco", action="store_true", help="calcula y muestra, sin guardar")
    seco = ap.parse_args().seco
    token = os.environ["PRONOSTICO_TOKEN"]
    hoy = pd.Timestamp((dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=5)).date())  # fecha en Colombia
    negocios = rpc("pronostico_datos", {"p_token": token})
    hechos = fallos = 0
    for neg in negocios:
        ventas = pd.DataFrame(neg["ventas"])
        if ventas.empty:
            continue
        ventas["fecha"] = pd.to_datetime(ventas["fecha"])
        ventas["dia"] = (ventas["fecha"] - pd.Timedelta(hours=6)).dt.normalize()
        ventas["pedido"] = range(len(ventas))
        lineas = (ventas[["pedido", "punto_id", "dia", "items"]].explode("items").dropna(subset=["items"]))
        lineas = lineas.assign(producto_id=lineas["items"].map(lambda i: i["producto_id"]),
                               cantidad=lineas["items"].map(lambda i: float(i["cantidad"]))).drop(columns="items")
        for punto in neg["puntos"]:
            nombre = f"{neg['nombre']} · {punto['nombre']}"
            try:
                r = pronosticar_punto(neg, punto, ventas, lineas, hoy)
                if r is None:
                    continue
                modelo, fv, fi = r
                total = sum(f["esperado"] for f in fv)
                print(f"{nombre}: {modelo['dias_datos']} días de datos · confianza {modelo['confianza']} · "
                      f"{len(fv)} días pronosticados (${total:,.0f}) · {len(fi)} insumos")
                if seco:
                    for f in fv[:7]:
                        print(f"   {f['dia']}  ${f['esperado']:>10,.0f}  [{f['minimo']:,.0f} – {f['maximo']:,.0f}]  {f['evento']}")
                    pronto = sorted((f for f in fi if f["alcanza_dias"] is not None), key=lambda f: f["alcanza_dias"])[:5]
                    for f in pronto:
                        print(f"   insumo {f['insumo_id']}: alcanza {f['alcanza_dias']} días · comprar {f['comprar']}")
                else:
                    rpc("pronostico_guardar", {"p_token": token, "p_punto": punto["id"], "p_modelo": modelo,
                                               "p_ventas": fv, "p_insumos": fi})
                hechos += 1
            except Exception as e:  # un punto que falla no tumba a los demás
                fallos += 1
                print(f"{nombre}: ERROR {e}", file=sys.stderr)
    print(f"Listo: {hechos} puntos, {fallos} con error{' (sin guardar)' if seco else ''}.")
    if fallos and not hechos:
        sys.exit(1)


if __name__ == "__main__":
    main()
