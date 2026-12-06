import asyncio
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
from conftest import INTERNAL_API_KEY
from fake_app import FakeApp

READY_LINE = "budget worker ready"
STOPPED_LINE = "budget worker stopped"
PROCESS_TIMEOUT_SECONDS = 30


@pytest.fixture
async def ready_app() -> AsyncIterator[str]:
    async def ready(_request: web.Request) -> web.Response:
        return web.Response()

    app = web.Application()
    app.router.add_get("/health/ready", ready)

    async with TestServer(app) as server:
        yield str(server.make_url("")).rstrip("/")


async def read_until(stream: asyncio.StreamReader, line_prefix: str) -> list[str]:
    lines: list[str] = []

    async def read() -> None:
        while True:
            line = (await stream.readline()).decode()

            if not line:
                raise AssertionError(f"output ended before {line_prefix!r}: {lines}")

            lines.append(line.strip())

            if line.startswith(line_prefix):
                return

    await asyncio.wait_for(read(), timeout=PROCESS_TIMEOUT_SECONDS)

    return lines


async def test_start_polls_until_the_app_is_ready_then_prints_the_ready_line(
    settings: Settings,
    queue_connection: AsyncConnection,
    fake_app: FakeApp,
    capsys: pytest.CaptureFixture[str],
) -> None:
    fake_app.ready(503, 503, 200)

    worker = asyncio.create_task(serve_budget_worker(settings))
    printed = ""

    for _ in range(PROCESS_TIMEOUT_SECONDS * 10):
        printed += capsys.readouterr().out

        if READY_LINE in printed:
            break

        await asyncio.sleep(0.1)

    assert READY_LINE in printed
    assert fake_app.all_consumed()

    worker.cancel()

    with pytest.raises(asyncio.CancelledError):
        await worker


def test_start_exits_with_an_error_when_the_app_never_becomes_ready(
    monkeypatch: pytest.MonkeyPatch,
    fake_app: FakeApp,
    capsys: pytest.CaptureFixture[str],
) -> None:
    fake_app.ready_forever(503)
    monkeypatch.setenv("DATABASE_URL", "postgres://postgres@127.0.0.1:1/postgres")
    monkeypatch.setenv("APP_URL", "http://app.test")
    monkeypatch.setenv("INTERNAL_API_KEY", INTERNAL_API_KEY)
    monkeypatch.setenv("READY_TIMEOUT_SECONDS", "1")

    with pytest.raises(SystemExit) as exit_info:
        run_budget_worker()

    assert "was not ready" in str(exit_info.value)
    assert READY_LINE not in capsys.readouterr().out


def test_start_without_the_internal_api_key_exits_naming_the_setting(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("DATABASE_URL", "postgres://postgres@127.0.0.1:1/postgres")
    monkeypatch.setenv("APP_URL", "http://app.test")
    monkeypatch.delenv("INTERNAL_API_KEY", raising=False)

    with pytest.raises(SystemExit) as exit_info:
        run_budget_worker()

    assert "INTERNAL_API_KEY" in str(exit_info.value)


@pytest.mark.parametrize("stop_signal", [signal.SIGTERM, signal.SIGINT], ids=["sigterm", "sigint"])
async def test_a_running_worker_stops_cleanly_on_a_stop_signal(
    stop_signal: signal.Signals,
    settings: Settings,
    queue_connection: AsyncConnection,
    ready_app: str,
) -> None:
    process = await asyncio.create_subprocess_exec(
        str(Path(sys.executable).parent / "budget-worker"),
        env={
            **os.environ,
            "DATABASE_URL": settings.database_url,
            "APP_URL": ready_app,
            "INTERNAL_API_KEY": INTERNAL_API_KEY,
            "POLL_INTERVAL_SECONDS": "0.1",
        },
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.STDOUT,
    )
    assert process.stdout is not None

    try:
        await read_until(process.stdout, READY_LINE)

        process.send_signal(stop_signal)

        stopped = await read_until(process.stdout, STOPPED_LINE)
        returncode = await asyncio.wait_for(process.wait(), timeout=PROCESS_TIMEOUT_SECONDS)

        assert stopped[-1] == STOPPED_LINE
        assert returncode == 0
    finally:
        if process.returncode is None:
            process.kill()
            await process.wait()
