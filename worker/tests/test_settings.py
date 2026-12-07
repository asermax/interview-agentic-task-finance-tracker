import pytest

from budget_worker.settings import MissingSettingError, Settings

REQUIRED_ENVIRONMENT = {
    "DATABASE_URL": "postgres://postgres@127.0.0.1:5432/postgres",
    "APP_URL": "http://app.test/",
    "INTERNAL_API_KEY": "test-internal-api-key",
}


def test_reads_the_required_settings_and_defaults_the_others() -> None:
    assert Settings.from_environment(REQUIRED_ENVIRONMENT) == Settings(
        database_url="postgres://postgres@127.0.0.1:5432/postgres",
        app_url="http://app.test",
        internal_api_key="test-internal-api-key",
        concurrency=4,
        poll_interval=0.25,
        claim_timeout=120,
        ready_timeout=300.0,
    )


def test_reads_each_optional_setting_from_its_variable() -> None:
    settings = Settings.from_environment(
        {
            **REQUIRED_ENVIRONMENT,
            "WORKER_CONCURRENCY": "8",
            "POLL_INTERVAL_SECONDS": "0.5",
            "CLAIM_TIMEOUT_SECONDS": "60",
            "READY_TIMEOUT_SECONDS": "5",
        }
    )

    assert (
        settings.concurrency,
        settings.poll_interval,
        settings.claim_timeout,
        settings.ready_timeout,
    ) == (8, 0.5, 60, 5.0)


@pytest.mark.parametrize("name", list(REQUIRED_ENVIRONMENT))
def test_refuses_a_missing_required_setting(name: str) -> None:
    with pytest.raises(MissingSettingError, match=name):
        Settings.from_environment(
            {key: value for key, value in REQUIRED_ENVIRONMENT.items() if key != name}
        )


@pytest.mark.parametrize("name", list(REQUIRED_ENVIRONMENT))
def test_refuses_an_empty_required_setting(name: str) -> None:
    with pytest.raises(MissingSettingError, match=name):
        Settings.from_environment({**REQUIRED_ENVIRONMENT, name: ""})
