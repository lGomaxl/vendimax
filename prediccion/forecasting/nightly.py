"""Job piloto Barona. Lee con JWT normal y publica solo vía RPC allowlist.

No modifica tablas operativas; --publicar y VENDIMAX_JOB_WRITE_ENABLED=YES
son requisitos simultáneos. Sin JSON local, sin service_role.
"""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
from getpass import getpass
import json
import os
from pathlib import Path
from urllib.parse import urlparse

from dotenv import load_dotenv

from .pilot import build_pilot_report
from .pilot_insights import build_summary
from .supabase_repository import SupabaseConfig, SupabaseReadRepository

POINTS = {"CO": ((1,1),(1,5)), "MX": ((12,11),(19,18))}
PROJECT_HOST = "gkrphmtkaavjyimfzvbd.supabase.co"


def publication_report(report):
    """Convertir resultados experimentales a contrato de publicación conservador."""
    report = json.loads(json.dumps(report, allow_nan=False))
    report["schema"] = "vendimax-pilot-3"
    report["research_only"] = (report["negocio_id"],report["punto_id"]) == (1,5)
    if report["research_only"]:
        for estimate in [report["tickets"], *report["skus"]]:
            estimate.update(status="solo_descriptivos", method=None, values=[], mae=None, folds=0)
        report["associations"].update(status="procedencia_no_verificada", rules=[])
        report["scenario_status"] = "Escenario ilustrativo: parte del historial fue reconstruido"
        report["disclaimer"] = ("Historial de Restrepo incluye pedidos reconstruidos a partir de totales. "
            "No representa cestas ni demanda por SKU verificadas. " + report["disclaimer"])
    report["summary"] = build_summary(report, report["associations"])
    if report["research_only"]:
        note = "Restrepo: pedidos reconstruidos; cifras solo ilustrativas, sin inferir compras conjuntas."
        report["summary"]["facts"].insert(0,note)
        report["summary"]["telegram_preview"] = (note+"\n\n"+report["summary"]["telegram_preview"])[:4000]
    return report


def publish(repo, ctx, report):
    if os.getenv("VENDIMAX_JOB_WRITE_ENABLED") != "YES":
        raise PermissionError("Escritura desactivada")
    if (ctx.negocio_id, ctx.punto_id) not in (*POINTS["CO"],*POINTS["MX"]):
        raise PermissionError("Fuera del piloto")
    parsed = urlparse(repo.config.url)
    if parsed.hostname != PROJECT_HOST or parsed.scheme != "https" or parsed.path not in ("","/") or parsed.query or parsed.fragment or parsed.port or parsed.username or parsed.password:
        raise PermissionError("Proyecto de destino incorrecto")
    if (report["negocio_id"],report["punto_id"]) != (ctx.negocio_id,ctx.punto_id) or report["project_host"] != PROJECT_HOST:
        raise PermissionError("Informe fuera del alcance")
    payload = publication_report(report)
    response = repo._session.post(repo.config.url.rstrip("/")+"/rest/v1/rpc/intelligence_publish",
        json={"p_negocio":ctx.negocio_id,"p_punto":ctx.punto_id,"p_reporte":payload},
        timeout=repo.config.timeout_seconds, allow_redirects=False)
    if response.status_code != 200 or response.json() is not True:
        raise RuntimeError(f"Publicación rechazada (HTTP {response.status_code})")


def main():
    p = argparse.ArgumentParser(description="Job Inteligencia: lectura y publicación piloto")
    p.add_argument("--pais", choices=POINTS, required=True)
    p.add_argument("--punto", type=int)
    p.add_argument("--sin-prophet", action="store_true")
    p.add_argument("--publicar", action="store_true")
    args = p.parse_args()
    load_dotenv(Path(__file__).resolve().parents[1]/".env")
    config = SupabaseConfig(os.environ["SUPABASE_URL"],os.environ["SUPABASE_PUBLISHABLE_KEY"])
    if urlparse(config.url).hostname != PROJECT_HOST:
        raise ValueError("Este job piloto solo admite el proyecto Barona configurado")
    if args.publicar and os.getenv("VENDIMAX_JOB_WRITE_ENABLED") != "YES":
        p.error("Habilita VENDIMAX_JOB_WRITE_ENABLED=YES explícitamente")
    email = os.getenv(f"VENDIMAX_JOB_EMAIL_{args.pais}") or os.getenv("VENDIMAX_EMAIL")
    password = os.getenv(f"VENDIMAX_JOB_PASSWORD_{args.pais}") or os.getenv("VENDIMAX_JOB_PASSWORD")
    if os.getenv("CI") and (not email or not password):
        p.error("Configura credenciales de cuenta normal del job en Secrets")
    email = email or input("Cuenta normal: ").strip()
    password = password or getpass("Contraseña: ")
    points = [(n,s) for n,s in POINTS[args.pais] if args.punto is None or s==args.punto]
    if not points:
        p.error("Sucursal no pertenece al país piloto")
    repo = SupabaseReadRepository.sign_in(config,email,password)
    del password
    failed = False
    try:
        for tenant,point in points:
            try:
                ctx = repo.context(tenant,point,target="unidades")
                now = datetime.now(timezone.utc)
                r = build_pilot_report(ctx,repo.orders(ctx,as_of_utc=now),repo.products(ctx),
                    repo.ingredients(ctx),repo.stock(ctx),now=now,project_host=PROJECT_HOST,
                    include_prophet=not args.sin_prophet and (tenant,point)!=(1,5))
                if args.publicar:
                    publish(repo,ctx,r)
                result = publication_report(r)
                print(f"{tenant}/{point}: {result['tickets']['status']} · {len(result['skus'])} SKU · "
                      f"{len(result['associations']['rules'])} reglas · {'publicado' if args.publicar else 'dry-run'}")
            except Exception as exc:
                # No imprimir respuestas HTTP ni datos comerciales.
                print(f"{tenant}/{point}: error {type(exc).__name__}")
                failed = True
    finally:
        repo.close()
    if failed:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
