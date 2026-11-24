"""Adaptador de lectura Supabase para VendiMax; nunca utiliza service_role.

La sesión JWT pertenece a un usuario normal, Supabase aplica RLS y TODA consulta
se restringe por negocio_id; pedidos se restringen además por punto_id.
No hay operaciones de escritura, transacciones ni RPC de pronóstico.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import urlparse

import requests

from .engine import TenantContext, build_daily_series


@dataclass(frozen=True)
class SupabaseConfig:
    url: str
    publishable_key: str
    max_rows: int = 20000
    page_size: int = 500
    timeout_seconds: int = 45

    def __post_init__(self) -> None:
        u = urlparse(self.url)
        if (u.scheme != "https" or not u.hostname or not u.hostname.endswith(".supabase.co")
                or u.path not in ("","/") or u.port or u.username or u.password or u.query or u.fragment
                or not self.publishable_key):
            raise ValueError("Se requiere URL HTTPS y llave publicable")
        if self.publishable_key.startswith(("sb_secret_", "eyJ")):
            raise ValueError("No usar secret/service_role: la lectura exige JWT de usuario")
        if self.max_rows < 1 or not 1 <= self.page_size <= 1000:
            raise ValueError("Límites de paginación inválidos")


class RepositoryError(RuntimeError):
    pass


class SupabaseReadRepository:
    """Lee un negocio/sucursal por vez con JWT de usuario, filtros y RLS."""

    def __init__(
        self,
        config: SupabaseConfig,
        access_token: str,
        session: requests.Session | None = None,
    ):
        if not access_token or access_token.count(".") != 2:
            raise ValueError("Se requiere un JWT de sesión de usuario autenticado")
        self.config = config
        self._session = session or requests.Session()
        self._session.headers.update({
            "apikey": config.publishable_key,
            "Authorization": f"Bearer {access_token}",
            "Accept": "application/json",
        })

    @classmethod
    def sign_in(
        cls,
        config: SupabaseConfig,
        email: str,
        password: str,
        session: requests.Session | None = None,
    ) -> "SupabaseReadRepository":
        """ÚNICO POST permitido: endpoint de autenticación de Supabase."""
        if not email or not password:
            raise ValueError("Credenciales normales requeridas")
        sess = session or requests.Session()
        response = sess.post(
            f"{config.url.rstrip('/')}/auth/v1/token?grant_type=password",
            headers={"apikey": config.publishable_key, "Content-Type": "application/json"},
            json={"email": email, "password": password},
            timeout=config.timeout_seconds, allow_redirects=False,
        )
        if not 200 <= response.status_code < 300:
            raise RepositoryError(f"Autenticación fallida: HTTP {response.status_code}")
        jwt = response.json().get("access_token")
        if not isinstance(jwt, str):
            raise RepositoryError("Auth no devolvió una sesión")
        return cls(config, jwt, session=sess)

    def _rows(self, table: str, tenant: int, select: str,
              *, point: int | None = None, extra: dict[str, str] | None = None,
              order: str = "id.asc") -> list[dict[str, Any]]:
        if table not in {"negocio", "punto", "pedido", "producto", "insumo", "stock"} or tenant <= 0:
            raise ValueError("Consulta o negocio fuera del contrato")
        if point is not None and point <= 0:
            raise ValueError("Punto fuera del contrato")
        params: dict[str, Any] = {
            "id" if table == "negocio" else "negocio_id": f"eq.{tenant}",
            "select": select, "order": order,
        }
        if point is not None:
            if table not in {"pedido", "stock"}:
                raise ValueError("Filtro punto solo para pedidos y stock")
            params["punto_id"] = f"eq.{point}"
        if extra:
            if set(extra).intersection({"id", "negocio_id", "punto_id", "select", "order", "limit", "offset"}):
                raise ValueError("No se permite sobrescribir filtros obligatorios")
            params.update(extra)
        output: list[dict[str, Any]] = []
        while len(output) < self.config.max_rows:
            page = min(self.config.page_size, self.config.max_rows - len(output))
            query = dict(params, limit=page, offset=len(output))
            result = self._session.get(
                f"{self.config.url.rstrip('/')}/rest/v1/{table}",
                params=query,
                timeout=self.config.timeout_seconds, allow_redirects=False,
            )
            if not 200 <= result.status_code < 300:
                raise RepositoryError(f"GET de {table} rechazado: HTTP {result.status_code}")
            rows = result.json()
            if not isinstance(rows, list):
                raise RepositoryError(f"Respuesta inválida de {table}")
            for row in rows:
                key = "id" if table == "negocio" else "negocio_id"
                if not isinstance(row, dict) or row.get(key) != tenant:
                    raise PermissionError(f"Consulta de {table} devolvió otro negocio")
                if point is not None and row.get("punto_id") != point:
                    raise PermissionError("Consulta devolvió otra sucursal")
            output.extend(rows)
            if len(rows) < page:
                return output
        # Conservador: si se alcanzó el tope, no entrenar con un historial truncado.
        raise RepositoryError(f"{table}: se alcanzó el límite de {self.config.max_rows} filas")

    def context(self, negocio_id: int, punto_id: int,
                *, target: str = "tickets", cutoff_hour: int = 6) -> TenantContext:
        business = self._rows("negocio", negocio_id, "id,pais,zona")
        if len(business) != 1:
            raise PermissionError("No existe el negocio o el usuario no tiene acceso")
        points = self._rows("punto", negocio_id, "id,negocio_id,activo")
        if not any(p["id"] == punto_id and p.get("activo") is True for p in points):
            raise PermissionError("La sucursal no pertenece al negocio o no es visible")
        info = business[0]
        if info.get("pais") not in ("MX", "CO") or not info.get("zona"):
            raise ValueError("Negocio sin país/zona horaria admitida")
        return TenantContext(
            negocio_id=negocio_id, punto_id=punto_id,
            country_code=info["pais"], timezone_name=info["zona"],
            target=target, cutoff_hour=cutoff_hour,
        )

    def orders(self, context: TenantContext, *, days: int = 180,
               as_of_utc: datetime | None = None) -> list[dict[str, Any]]:
        if days < 1 or days > 730:
            raise ValueError("Historial permitido: 1-730 días")
        cutoff = as_of_utc or datetime.now(timezone.utc)
        if cutoff.tzinfo is None:
            raise ValueError("as_of_utc requiere zona horaria UTC")
        cutoff = cutoff.astimezone(timezone.utc)
        start = cutoff - timedelta(days=days)
        return self._rows(
            "pedido", context.negocio_id,
            "id,negocio_id,punto_id,fecha,estado,origen,total,items",
            point=context.punto_id,
            extra={"fecha": f"gte.{start.isoformat()}"},
            order="fecha.asc,id.asc",
        )

    def products(self, context: TenantContext) -> list[dict[str, Any]]:
        """Catálogo completo del negocio para analizar recetas actuales."""
        return self._rows(
            "producto", context.negocio_id,
            "id,negocio_id,nombre,receta,sabores,activo",
        )

    def ingredients(self, context: TenantContext) -> list[dict[str, Any]]:
        """Unidad y metadatos de insumos del mismo negocio (sin stock histórico)."""
        return self._rows(
            "insumo", context.negocio_id,
            "id,negocio_id,nombre,unidad,stock_minimo,dias_entrega,vida_util_dias",
        )

    def stock(self, context: TenantContext) -> list[dict[str, Any]]:
        """Stock de una sola sucursal; no se permite sumar stock entre puntos."""
        return self._rows(
            "stock", context.negocio_id,
            "insumo_id,negocio_id,punto_id,cantidad,consumo_dia,ultima_entrada",
            point=context.punto_id, order="insumo_id.asc",
        )

    def daily(self, context: TenantContext, **options: Any):
        return build_daily_series(self.orders(context, **options), context)

    def close(self) -> None:
        self._session.close()
