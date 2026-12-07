import asyncio
import json
import os
import signal
import sys
from collections.abc import AsyncIterator
from pathlib import Path

import pytest
from aiohttp import web
from aiohttp.test_utils import TestServer
from psycopg import AsyncConnection

from budget_worker.main import run_budget_worker, serve_budget_worker
from budget_worker.settings import Settings
from fake_app import APP_URL, INTERNAL_API_KEY, FakeApp

READY_LINE = "budget worker ready"
STOPPED_LINE = "budget worker stopped"
PROCESS_TIMEOUT_SECONDS = 30


@pytest.fixture
async def ready_app_url() -> AsyncIterator[str]:
    async def reply_ready(_request: web.Request) -> web.Response:
        return web.Response()

    app = web.Application()
    app.router.add_get("/health/ready", reply_ready)

    async with TestServer(app) as server:
        yield str(server.make_url("")).rstrip("/")


@pytest.fixture
def queue_and_app_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("DATABASE_URL", "postgres://postgres@127.0.0.1:1/postgres")
    monkeypatch.setenv("APP_URL", APP_URL)


async def read_messages_until(stream: asyncio.StreamReader, message: str) -> list[str]:
    output_messages: list[str] = []

    async def read_lines() -> None:
        while True:
            line = (await stream.readline()).decode()

            if not line:
                raise AssertionError(f"output ended before {message!r}: {output_messages}")

            output_messages.append(json.loads(line)["msg"])

            if output_messages[-1] == message:
                return

    await asyncio.wait_for(read_lines(), timeout=PROCESS_TIMEOUT_SECONDS)

    return output_messages


async def test_start_polls_until_the_app_is_ready_then_prints_the_ready_line(
    settings: Settings,
    queue_connection: AsyncConnection,
    fake_app: FakeApp,
    capsys: pytest.CaptureFixture[str],
) -> None:
    fake_app.reply_ready_with(503, 503, 200)

    worker_task = asyncio.create_task(serve_budget_worker(settings))
    printed_output = ""

    for _ in range(PROCESS_TIMEOUT_SECONDS * 10):
        printed_output += capsys.readouterr().out

        if READY_LINE in printed_output:
            break

        await asyncio.sleep(0.1)

    assert READY_LINE in printed_output
    assert fake_app.all_consumed()

    logged_messages = [json.loads(line)["msg"] for line in printed_output.splitlines()]

    assert logged_messages == [
        "budget worker starting",
        "waiting for the app to be ready",
        "the app is ready",
        "budget worker ready",
    ]
    assert settings.internal_api_key not in printed_output
    assert settings.database_url not in printed_output

    worker_task.cancel()

    with pytest.raises(asyncio.CancelledError):
        await worker_task


def test_start_exits_with_an_error_when_the_app_never_becomes_ready(
    monkeypatch: pytest.MonkeyPatch,
    queue_and_app_environment: None,
    fake_app: FakeApp,
    capsys: pytest.CaptureFixture[str],
) -> None:
    fake_app.reply_ready_forever(503)
    monkeypatch.setenv("INTERNAL_API_KEY", INTERNAL_API_KEY)
    monkeypatch.setenv("READY_TIMEOUT_SECONDS", "1")

    with pytest.raises(SystemExit) as exit_info:
        run_budget_worker()

    assert isinstance(exit_info.value.code, str)
    assert APP_URL in exit_info.value.code
    assert READY_LINE not in capsys.readouterr().out


def test_start_without_the_internal_api_key_exits_naming_the_setting(
    monkeypatch: pytest.MonkeyPatch,
    queue_and_app_environment: None,
) -> None:
    monkeypatch.delenv("INTERNAL_API_KEY", raising=False)

    with pytest.raises(SystemExit) as exit_info:
        run_budget_worker()

    assert "INTERNAL_API_KEY" in str(exit_info.value)


@pytest.mark.parametrize("stop_signal", [signal.SIGTERM, signal.SIGINT], ids=["sigterm", "sigint"])
async def test_a_running_worker_stops_cleanly_on_a_stop_signal(
    stop_signal: signal.Signals,
    settings: Settings,
    queue_connection: AsyncConnection,
    ready_app_url: str,
) -> None:
    worker_process = await asyncio.create_subprocess_exec(
        str(Path(sys.executable).parent / "budget-worker"),
        env={
            **os.environ,
            "DATABASE_URL": settings.database_url,
            "APP_URL": ready_app_url,
            "INTERNAL_API_KEY": INTERNAL_API_KEY,
            "POLL_INTERVAL_SECONDS": "0.1",
        },
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.STDOUT,
    )
    assert worker_process.stdout is not None

    try:
        await read_messages_until(worker_process.stdout, READY_LINE)

        worker_process.send_signal(stop_signal)

        stopped_messages = await read_messages_until(worker_process.stdout, STOPPED_LINE)
        returncode = await asyncio.wait_for(worker_process.wait(), timeout=PROCESS_TIMEOUT_SECONDS)

        assert stopped_messages[-1] == STOPPED_LINE
        assert returncode == 0
    finally:
        if worker_process.returncode is None:
            worker_process.kill()
            await worker_process.wait()
