"""CLI local de prueba: lectura con RLS -> evaluate -> forecast -> payload SIN escribir.

Ejemplo desde prediccion/:
python -m forecasting.preview --negocio 1 --punto 5 --research
"""
from __future__ import annotations

import argparse
import getpass
import json
import os
from pathlib import Path

from dotenv import load_dotenv

from .engine import ForecastingEngine
from .publication import prepare_forecast_payload
from .supabase_repository import SupabaseConfig, SupabaseReadRepository


def main() -> None:
    parser = argparse.ArgumentParser(description="Validar pronósticos VendiMax sin escribir a Supabase")
    parser.add_argument("--negocio", type=int, required=True)
    parser.add_argument("--punto", type=int, required=True)
    parser.add_argument("--objetivo", choices=["tickets", "unidades", "ingresos"], default="tickets")
    parser.add_argument("--dias", type=int, default=180)
    parser.add_argument("--research", action="store_true",
                        help="Anclar proyección a la última venta, etiquetada NO VIGENTE")
    parser.add_argument("--sin-prophet", action="store_true")
    parser.add_argument("--as-of", default=None,
                        help="Fecha local AAAA-MM-DD. Predeterminado: hoy del negocio.")
    parser.add_argument("--ver-contrato", action="store_true",
                        help="Mostrar JSON que usaría el escritor futuro (NO lo envía)")
    args = parser.parse_args()

    root = Path(__file__).resolve().parents[1]
    load_dotenv(root / ".env")
    config = SupabaseConfig(
        os.environ["SUPABASE_URL"].strip(),
        os.environ["SUPABASE_PUBLISHABLE_KEY"].strip(),
    )
    email = os.getenv("VENDIMAX_EMAIL") or input("Correo de cuenta normal VendiMax: ").strip()
    pwd = getpass.getpass("Contraseña de cuenta normal VendiMax: ")
    repo = SupabaseReadRepository.sign_in(config, email, pwd)
    del pwd
    try:
        context = repo.context(args.negocio, args.punto, target=args.objetivo)
        serie = repo.daily(context, days=args.dias)
    finally:
        repo.close()

    engine = ForecastingEngine()
    evaluation = engine.evaluate(serie, context, include_prophet=not args.sin_prophet)
    result = engine.forecast(
        serie, context, evaluation=evaluation,
        as_of=args.as_of, research=args.research,
    )
    print("Negocio:",context.negocio_id,"/ sucursal:",context.punto_id,
          "| país:",context.country_code,"| zona:",context.timezone_name)
    print("Días observados:",result.observed_days,"| evaluación:",evaluation.folds,"bloques")
    if not evaluation.metrics.empty:
        print(evaluation.metrics.sort_values("mae").round(3).to_string(index=False))
    print("Estado:",result.status,"| método:",result.method,
          "| investigación:",result.research_only)
    print("Estimación:",result.display_message)
    print("Aviso:",result.disclaimer)
    if not result.forecast.empty:
        print(result.forecast.to_string(index=False))
    if args.ver_contrato:
        try:
            run, values = prepare_forecast_payload(result, evaluation)
            print("CONTRATO JSON SOLO PARA REVISIÓN (NO SE ESCRIBE):")
            print(json.dumps({"run":run,"values":values},indent=2,ensure_ascii=False))
        except ValueError as exc:
            print("No publicable:",exc)
    print("Finalizado sin escrituras, notificaciones ni despliegues.")


if __name__ == "__main__":
    main()
