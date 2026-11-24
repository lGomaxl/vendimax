"""Escritor de pronósticos V2 para staging, NUNCA para el navegador.

Escribe mediante UNA RPC transaccional y restringida a service_role. Acepta
únicamente una clave secreta moderna sb_secret_ (NO claves de usuario).
No permite reutilizar la URL del proyecto de producción indicado en .env.
No se importa ni se ejecuta automáticamente desde el CLI de lectura.

No utilizar hasta aplicar el SQL en un proyecto Supabase STAGING independiente
y superar las pruebas de seguridad con identidades reales.
"""
from __future__ import annotations

from dataclasses import dataclass, field
import os
from urllib.parse import urlparse
from uuid import UUID

import requests

from .engine import EvaluationResult, ForecastResult
from .publication import prepare_forecast_payload


class ForecastWriteError(RuntimeError):
    pass


@dataclass(frozen=True)
class StagingWriterConfig:
    url: str
    project_ref: str
    secret_key: str = field(repr=False)
    enabled: bool = False
    timeout_seconds: int = 30

    def __post_init__(self) -> None:
        parsed = urlparse(self.url)
        expected = f"{self.project_ref}.supabase.co"
        if (parsed.scheme != "https" or parsed.hostname != expected
                or parsed.username or parsed.password or parsed.port
                or parsed.path not in ("", "/") or parsed.query or parsed.fragment):
            raise ValueError("URL del proyecto staging no coincide con su referencia")
        if not self.project_ref or not self.project_ref.replace("-", "").isalnum():
            raise ValueError("Referencia de staging inválida")
        if not self.secret_key.startswith("sb_secret_"):
            raise ValueError("Usa exclusivamente una clave sb_secret_ de staging (server-only)")
        if not 1 <= self.timeout_seconds <= 120:
            raise ValueError("Timeout inválido")

    @classmethod
    def from_env(cls) -> "StagingWriterConfig":
        """Falla cerrado si faltan la referencia o habilitación explícita."""
        ref = os.getenv("VENDIMAX_STAGING_PROJECT_REF", "").strip()
        url = os.getenv("SUPABASE_STAGING_URL", "").strip()
        secret = os.getenv("SUPABASE_STAGING_SECRET_KEY", "").strip()
        prod = os.getenv("SUPABASE_URL", "").strip()
        # La protección staging exige conocer también el proyecto de producción.
        # Sin esta comparación no se puede demostrar que NO estamos en producción.
        parsed_prod = urlparse(prod)
        if (parsed_prod.scheme != "https" or not parsed_prod.hostname
                or not parsed_prod.hostname.endswith(".supabase.co")
                or parsed_prod.username or parsed_prod.password or parsed_prod.port not in (None, 443)
                or parsed_prod.path not in ("", "/") or parsed_prod.query or parsed_prod.fragment):
            raise ValueError("SUPABASE_URL de producción debe estar definida como referencia HTTPS estándar")
        if urlparse(url).hostname == parsed_prod.hostname:
            raise ValueError("Staging y producción apuntan al mismo proyecto: escritura bloqueada")
        enabled = os.getenv("VENDIMAX_STAGING_WRITE_ENABLED") == "YES"
        return cls(url=url, project_ref=ref, secret_key=secret, enabled=enabled)


class SupabaseStagingForecastWriter:
    """Punto único de escritura en staging, sin claves públicas ni exposición al frontend."""

    def __init__(self, config: StagingWriterConfig,
                 session: requests.Session | None = None):
        self.config = config
        self._session = session or requests.Session()
        self._session.headers.update({
            "apikey": config.secret_key,
            "Accept": "application/json",
            "Content-Type": "application/json",
            "User-Agent": "VendiMax-Forecasting-Staging/2",
        })

    def publish(self, forecast: ForecastResult,
                evaluation: EvaluationResult) -> UUID:
        if not self.config.enabled:
            raise ForecastWriteError(
                "Escritura inhabilitada; requiere VENDIMAX_STAGING_WRITE_ENABLED=YES")
        run, values = prepare_forecast_payload(forecast, evaluation)
        try:
            response = self._session.post(
                f"{self.config.url.rstrip('/')}/rest/v1/rpc/forecast_v2_guardar",
                json={"p_run": run, "p_valores": values},
                timeout=self.config.timeout_seconds,
                allow_redirects=False,
            )
        except requests.RequestException:
            raise ForecastWriteError("No se pudo completar la RPC en staging") from None
        if not 200 <= response.status_code < 300:
            # No imprimir cuerpos de HTTP ni headers con información comercial.
            raise ForecastWriteError(f"RPC de staging rechazada: HTTP {response.status_code}")
        try:
            return UUID(str(response.json()))
        except (TypeError, ValueError, AttributeError):
            raise ForecastWriteError("La RPC no devolvió un UUID válido") from None

    def close(self) -> None:
        self._session.close()
