from collections.abc import Callable, Mapping
from dataclasses import dataclass


class MissingSettingError(Exception):
    pass


@dataclass(frozen=True)
class Settings:
    database_url: str
    app_url: str
    internal_api_key: str
    concurrency: int = 4
    poll_interval: float = 0.25
    claim_timeout: int = 120
    ready_timeout: float = 300.0

    @classmethod
    def from_environment(cls, environment: Mapping[str, str]) -> "Settings":
        def read_required_setting(name: str) -> str:
            setting_value = environment.get(name)

            if setting_value is None or setting_value == "":
                raise MissingSettingError(f"missing required setting {name}")

            return setting_value

        def read_optional_setting[T](name: str, cast: Callable[[str], T], default: T) -> T:
            setting_value = environment.get(name)

            return default if setting_value is None else cast(setting_value)

        return cls(
            database_url=read_required_setting("DATABASE_URL"),
            app_url=read_required_setting("APP_URL").rstrip("/"),
            internal_api_key=read_required_setting("INTERNAL_API_KEY"),
            concurrency=read_optional_setting("WORKER_CONCURRENCY", int, cls.concurrency),
            poll_interval=read_optional_setting("POLL_INTERVAL_SECONDS", float, cls.poll_interval),
            claim_timeout=read_optional_setting("CLAIM_TIMEOUT_SECONDS", int, cls.claim_timeout),
            ready_timeout=read_optional_setting("READY_TIMEOUT_SECONDS", float, cls.ready_timeout),
        )
