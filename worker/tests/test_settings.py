import pytest

from budget_worker.settings import Settings, SettingsError, read_settings

REQUIRED_ENVIRONMENT = {
    "DATABASE_URL": "postgres://postgres@127.0.0.1:5432/postgres",
    "APP_URL": "http://app.test/",
    "INTERNAL_API_KEY": "test-internal-api-key",
}

OPTIONAL_ENVIRONMENT_NAMES = (
    "WORKER_CONCURRENCY",
    "POLL_INTERVAL_SECONDS",
    "CLAIM_TIMEOUT_SECONDS",
    "READY_TIMEOUT_SECONDS",
    "LOG_LEVEL",
)


@pytest.fixture
def required_environment(monkeypatch: pytest.MonkeyPatch) -> pytest.MonkeyPatch:
    for name in OPTIONAL_ENVIRONMENT_NAMES:
        monkeypatch.delenv(name, raising=False)

    for name, value in REQUIRED_ENVIRONMENT.items():
        monkeypatch.setenv(name, value)

    return monkeypatch


def test_reads_the_required_settings_and_defaults_the_others(
    required_environment: pytest.MonkeyPatch,
) -> None:
    assert read_settings() == Settings(
        database_url="postgres://postgres@127.0.0.1:5432/postgres",
        app_url="http://app.test",
        internal_api_key="test-internal-api-key",
        worker_concurrency=4,
        poll_interval_seconds=0.25,
        claim_timeout_seconds=120,
        ready_timeout_seconds=300.0,
        log_level="info",
    )


def test_reads_each_optional_setting_from_its_variable(
    required_environment: pytest.MonkeyPatch,
) -> None:
    required_environment.setenv("WORKER_CONCURRENCY", "8")
    required_environment.setenv("POLL_INTERVAL_SECONDS", "0.5")
    required_environment.setenv("CLAIM_TIMEOUT_SECONDS", "60")
    required_environment.setenv("READY_TIMEOUT_SECONDS", "5")
    required_environment.setenv("LOG_LEVEL", "debug")

    settings = read_settings()

    assert (
        settings.worker_concurrency,
        settings.poll_interval_seconds,
        settings.claim_timeout_seconds,
        settings.ready_timeout_seconds,
        settings.log_level,
    ) == (8, 0.5, 60, 5.0, "debug")


@pytest.mark.parametrize("name", list(REQUIRED_ENVIRONMENT))
def test_refuses_a_missing_required_setting(
    name: str, required_environment: pytest.MonkeyPatch
) -> None:
    required_environment.delenv(name)

    with pytest.raises(SettingsError, match=f"missing required setting {name}"):
        read_settings()


@pytest.mark.parametrize("name", list(REQUIRED_ENVIRONMENT))
def test_refuses_an_empty_required_setting(
    name: str, required_environment: pytest.MonkeyPatch
) -> None:
    required_environment.setenv(name, "")

    with pytest.raises(SettingsError, match=f"missing required setting {name}"):
        read_settings()


@pytest.mark.parametrize(
    ("name", "value"),
    [("WORKER_CONCURRENCY", "many"), ("POLL_INTERVAL_SECONDS", "soon"), ("LOG_LEVEL", "loud")],
)
def test_refuses_an_invalid_optional_setting_naming_it(
    name: str, value: str, required_environment: pytest.MonkeyPatch
) -> None:
    required_environment.setenv(name, value)

    with pytest.raises(SettingsError, match=f"invalid setting {name}"):
        read_settings()
