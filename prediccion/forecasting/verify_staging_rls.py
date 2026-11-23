"""Acceptance checks against a SEPARATE Supabase staging project.

Needs 4 staged Auth accounts: owner business 1, manager of point 5,
owner business 12 and unrelated account. Requires one published forecast for
(1,1), (1,5), (12,11). Never creates, changes or deletes rows.
"""
from __future__ import annotations

from getpass import getpass
import os
from pathlib import Path

from dotenv import load_dotenv

from .staging_writer import StagingWriterConfig
from .supabase_repository import SupabaseConfig, SupabaseReadRepository


ACTORS = (
    ("VENDIMAX_STAGING_OWNER1_EMAIL", {(1, 1), (1, 5)}, "Dueño negocio 1"),
    ("VENDIMAX_STAGING_MANAGER5_EMAIL", {(1, 5)}, "Encargado sucursal 5"),
    ("VENDIMAX_STAGING_OWNER12_EMAIL", {(12, 11)}, "Dueño negocio 12"),
    ("VENDIMAX_STAGING_OUTSIDER_EMAIL", set(), "Usuario ajeno"),
)


def visible(repo: SupabaseReadRepository, table: str) -> set[tuple[int, int]]:
    url = f"{repo.config.url.rstrip('/')}/rest/v1/{table}"
    response = repo._session.get(
        url,
        params={"select": "negocio_id,punto_id", "limit": 1000},
        timeout=repo.config.timeout_seconds,
    )
    if not response.ok:
        raise RuntimeError(f"Lectura RLS {table} falló (HTTP {response.status_code})")
    rows = response.json()
    if not isinstance(rows, list) or len(rows) == 1000:
        raise RuntimeError(f"{table}: extracción inválida o truncada")
    return {(int(row["negocio_id"]), int(row["punto_id"])) for row in rows}


def main() -> None:
    load_dotenv(Path(__file__).resolve().parents[1] / ".env")
    staging = StagingWriterConfig.from_env()
    # Exigir proyecto staging separado incluso cuando NO escribimos.
    key = os.getenv("SUPABASE_STAGING_PUBLISHABLE_KEY", "")
    if not key.startswith("sb_publishable_"):
        raise ValueError("Se requiere una llave publicable de staging")
    config = SupabaseConfig(staging.url, key)
    for env_key, expected, label in ACTORS:
        email = os.getenv(env_key, "").strip()
        if not email:
            raise ValueError(f"Falta configurar {env_key}")
        pwd = getpass(f"Contraseña staging ({label}): ")
        repo = SupabaseReadRepository.sign_in(config, email, pwd)
        del pwd
        try:
            observed_runs = visible(repo, "forecast_run")
            observed_values = visible(repo, "forecast_value")
        finally:
            repo.close()
        if observed_runs != expected or observed_values != expected:
            raise AssertionError(
                f"RLS NO aprobado para {label}; "
                f"runs visibles={len(observed_runs)} / valores visibles={len(observed_values)} "
                f"/ esperados={len(expected)}"
            )
        print(label, "· aislamiento confirmado")
    print("Aislamiento staging aprobado para los cuatro perfiles.")


if __name__ == "__main__":
    main()
