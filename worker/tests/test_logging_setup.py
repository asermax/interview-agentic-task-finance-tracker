import json
import logging

import pytest

from budget_worker.logging_setup import configure_logging
from budget_worker.settings import LogLevel

logger = logging.getLogger("budget_worker.test")


def read_log_lines(capsys: pytest.CaptureFixture[str]) -> list[dict[str, object]]:
    return [json.loads(line) for line in capsys.readouterr().out.splitlines()]


def test_writes_one_json_line_per_record_with_the_pino_level_and_the_extra_fields(
    capsys: pytest.CaptureFixture[str],
) -> None:
    configure_logging("info")

    logger.info("budget checked", extra={"taskId": "t-1", "budgetId": "b-1"})

    [line] = read_log_lines(capsys)

    assert line["level"] == 30
    assert line["msg"] == "budget checked"
    assert (line["taskId"], line["budgetId"]) == ("t-1", "b-1")
    assert isinstance(line["time"], int)
    assert set(line) == {"level", "time", "msg", "taskId", "budgetId"}


def test_writes_an_error_with_its_type_message_and_stack(
    capsys: pytest.CaptureFixture[str],
) -> None:
    configure_logging("info")

    try:
        raise ValueError("boom")
    except ValueError:
        logger.error("task failed", exc_info=True)

    [line] = read_log_lines(capsys)
    error = line["err"]

    assert line["level"] == 50
    assert isinstance(error, dict)
    assert (error["type"], error["message"]) == ("ValueError", "boom")
    assert "ValueError: boom" in error["stack"]


@pytest.mark.parametrize(
    ("log_level", "written_messages"),
    [
        ("debug", ["debug", "info", "warn", "error"]),
        ("info", ["info", "warn", "error"]),
        ("warn", ["warn", "error"]),
        ("error", ["error"]),
    ],
)
def test_writes_only_the_records_at_or_above_the_configured_level(
    log_level: LogLevel, written_messages: list[str], capsys: pytest.CaptureFixture[str]
) -> None:
    configure_logging(log_level)

    logger.debug("debug")
    logger.info("info")
    logger.warning("warn")
    logger.error("error")

    assert [line["msg"] for line in read_log_lines(capsys)] == written_messages


def test_configuring_twice_does_not_repeat_the_lines(capsys: pytest.CaptureFixture[str]) -> None:
    configure_logging("info")
    configure_logging("info")

    logger.info("once")

    assert len(read_log_lines(capsys)) == 1
