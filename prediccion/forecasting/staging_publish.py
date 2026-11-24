"""Prueba end-to-end con un proyecto Supabase STAGING independiente.

Predeterminado: DRY RUN. Para escribir se requieren simultáneamente:
 --publish --confirm-project-ref <ref> y VENDIMAX_STAGING_WRITE_ENABLED=YES.
Nunca utiliza SUPABASE_URL de producción ni escribe con un JWT de usuario.
"""
from __future__ import annotations

import argparse
from getpass import getpass
import os
from pathlib import Path

from dotenv import load_dotenv

from .engine import ForecastingEngine
from .publication import prepare_forecast_payload
from .staging_writer import StagingWriterConfig, SupabaseStagingForecastWriter
from .supabase_repository import SupabaseConfig, SupabaseReadRepository


def main() -> None:
    parser = argparse.ArgumentParser(description="Evaluar pronósticos en Supabase staging (dry-run por defecto)")
    parser.add_argument("--negocio", type=int, required=True)
    parser.add_argument("--punto", type=int, required=True)
    parser.add_argument("--objetivo", choices=["tickets", "unidades", "ingresos"], default="tickets")
    parser.add_argument("--sin-prophet", action="store_true")
    parser.add_argument("--publish", action="store_true", help="Escribir en staging tras validación")
    parser.add_argument("--confirm-project-ref", default="", help="Referencia explícita del proyecto staging")
    args = parser.parse_args()

    root = Path(__file__).resolve().parents[1]
    load_dotenv(root / ".env")
    staging = StagingWriterConfig.from_env()
    if not staging.url or not staging.project_ref:
        raise ValueError("Configura un proyecto de staging independiente")
    key = os.getenv("SUPABASE_STAGING_PUBLISHABLE_KEY", "")
    if not key.startswith("sb_publishable_"):
        raise ValueError("Hace falta SUPABASE_STAGING_PUBLISHABLE_KEY")

    # Leer únicamente del MISMO proyecto staging donde se escribiría después.
    email = os.getenv("VENDIMAX_STAGING_EMAIL", "") or input("Cuenta normal staging: ").strip()
    pwd = getpass("Contraseña staging (nunca se guarda): ")
    repo = SupabaseReadRepository.sign_in(
        SupabaseConfig(staging.url, key), email, pwd)
    del pwd
    try:
        context = repo.context(args.negocio, args.punto, target=args.objetivo)
        series = repo.daily(context, days=180)
    finally:
        repo.close()

    engine = ForecastingEngine()
    evaluation = engine.evaluate(series, context, include_prophet=not args.sin_prophet)
    forecast = engine.forecast(series, context, evaluation=evaluation)
    print("Estado:", forecast.status, "· Método:", forecast.method)
    print(forecast.display_message)
    print(forecast.disclaimer)
    run, values = prepare_forecast_payload(forecast, evaluation)
    print("Contrato listo:", run["run_key"][:12], "·", len(values), "días")
    if not args.publish:
        print("DRY RUN: cero escrituras. Para probar RLS debes publicar datos de staging.")
        return
    if args.confirm_project_ref != staging.project_ref:
        raise ValueError("Confirma con --confirm-project-ref exactamente el staging configurado")
    writer = SupabaseStagingForecastWriter(staging)
    try:
        uid = writer.publish(forecast, evaluation)
    finally:
        writer.close()
    print("Publicación de STAGING:", uid)
    print("Verifica vistas del dueño/encargado, RLS y el dashboard antes de activar una bandera.")


if __name__ == "__main__":
    main()
