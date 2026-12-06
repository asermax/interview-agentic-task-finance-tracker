from collections.abc import Mapping
from dataclasses import dataclass

DEFAULT_CONCURRENCY = 4
DEFAULT_POLL_INTERVAL_SECONDS = 0.25
DEFAULT_CLAIM_TIMEOUT_SECONDS = 120
DEFAULT_READY_TIMEOUT_SECONDS = 300.0


class MissingSettingError(Exception):
    def __init__(self, name: str) -> None:
        super().__init__(f"missing required setting {name}")
        self.name = name


@dataclass(frozen=True)
class Settings:
    database_url: str
    app_url: str
    internal_api_key: str
    concurrency: int = DEFAULT_CONCURRENCY
    poll_interval: float = DEFAULT_POLL_INTERVAL_SECONDS
    claim_timeout: int = DEFAULT_CLAIM_TIMEOUT_SECONDS
    ready_timeout: float = DEFAULT_READY_TIMEOUT_SECONDS

    @classmethod
    def from_environment(cls, environment: Mapping[str, str]) -> "Settings":
        def required(name: str) -> str:
            value = environment.get(name)

            if not value:
                raise MissingSettingError(name)

            return value

        return cls(
            database_url=required("DATABASE_URL"),
            app_url=required("APP_URL").rstrip("/"),
            internal_api_key=required("INTERNAL_API_KEY"),
            concurrency=int(environment.get("WORKER_CONCURRENCY", DEFAULT_CONCURRENCY)),
            poll_interval=float(
                environment.get("POLL_INTERVAL_SECONDS", DEFAULT_POLL_INTERVAL_SECONDS)
            ),
            claim_timeout=int(
                environment.get("CLAIM_TIMEOUT_SECONDS", DEFAULT_CLAIM_TIMEOUT_SECONDS)
            ),
            ready_timeout=float(
                environment.get("READY_TIMEOUT_SECONDS", DEFAULT_READY_TIMEOUT_SECONDS)
            ),
        )
