from typing import Literal

from pydantic import Field, ValidationError, field_validator
from pydantic_core import ErrorDetails
from pydantic_settings import BaseSettings, SettingsConfigDict

type LogLevel = Literal["fatal", "error", "warn", "info", "debug", "trace"]


class SettingsError(Exception):
    pass


class Settings(BaseSettings):
    model_config = SettingsConfigDict(frozen=True)

    database_url: str = Field(min_length=1)
    app_url: str = Field(min_length=1)
    internal_api_key: str = Field(min_length=1)
    worker_concurrency: int = 4
    poll_interval_seconds: float = 0.25
    claim_timeout_seconds: int = 120
    ready_timeout_seconds: float = 300.0
    log_level: LogLevel = "info"

    @field_validator("app_url")
    @classmethod
    def strip_trailing_slash(cls, app_url: str) -> str:
        return app_url.rstrip("/")


def read_settings() -> Settings:
    try:
        return Settings()
    except ValidationError as error:
        raise SettingsError(
            "; ".join(_describe_setting_error(setting_error) for setting_error in error.errors())
        ) from error


def _describe_setting_error(setting_error: ErrorDetails) -> str:
    setting_name = str(setting_error["loc"][0]).upper()

    if setting_error["type"] in ("missing", "string_too_short"):
        return f"missing required setting {setting_name}"

    return f"invalid setting {setting_name}: {setting_error['msg']}"
