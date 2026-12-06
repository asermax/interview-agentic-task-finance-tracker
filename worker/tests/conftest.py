import os
import select
import signal
import socket
import subprocess
import time
from collections.abc import AsyncIterator, Iterator
from pathlib import Path

import pytest
from absurd_sdk import AsyncAbsurd
from psycopg import AsyncConnection

from budget_worker.app_client import AppClient
from budget_worker.budgets_affected import build_budgets_affected
from budget_worker.queue_connection import open_queue_connection
from budget_worker.queues import BUDGET_EVENTS_QUEUE, BUDGETS_AFFECTED_TASK
from budget_worker.settings import Settings
from fake_app import FakeApp

REPOSITORY_ROOT = Path(__file__).resolve().parents[2]
SOCKET_HOST_START_TIMEOUT_SECONDS = 120
SOCKET_HOST_READY_PREFIX = "pglite-socket ready "

APP_URL = "http://app.test"
INTERNAL_API_KEY = "test-internal-api-key"


def free_port() -> int:
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))

        return probe.getsockname()[1]


def wait_for_socket_host(process: subprocess.Popen[str]) -> str:
    assert process.stdout is not None
    deadline = time.monotonic() + SOCKET_HOST_START_TIMEOUT_SECONDS
    output: list[str] = []

    while time.monotonic() < deadline:
        readable, _, _ = select.select([process.stdout], [], [], 1)

        if not readable:
            continue

        line = process.stdout.readline()

        if not line:
            break

        output.append(line)

        if line.startswith(SOCKET_HOST_READY_PREFIX):
            return line.removeprefix(SOCKET_HOST_READY_PREFIX).strip()

    raise RuntimeError("the app's socket host did not start:\n" + "".join(output))


@pytest.fixture(scope="session")
def database_url() -> Iterator[str]:
    process = subprocess.Popen(
        ["pnpm", "exec", "tsx", "scripts/pglite-socket-host.ts", "--port", str(free_port())],
        cwd=REPOSITORY_ROOT,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        start_new_session=True,
    )

    try:
        yield wait_for_socket_host(process)
    finally:
        os.killpg(process.pid, signal.SIGTERM)
        process.wait(timeout=30)


@pytest.fixture
def settings(database_url: str) -> Settings:
    return Settings(database_url=database_url, app_url=APP_URL, internal_api_key=INTERNAL_API_KEY)


async def clear_queue(connection: AsyncConnection) -> None:
    for prefix in ("t_", "r_", "c_", "w_"):
        await connection.execute(f'delete from absurd."{prefix}{BUDGET_EVENTS_QUEUE}"')


@pytest.fixture
async def queue_connection(settings: Settings) -> AsyncIterator[AsyncConnection]:
    connection = await open_queue_connection(settings)

    await clear_queue(connection)

    yield connection

    await clear_queue(connection)
    await connection.close()


@pytest.fixture
def fake_app() -> Iterator[FakeApp]:
    with FakeApp(APP_URL, INTERNAL_API_KEY) as fake_app:
        yield fake_app


@pytest.fixture
async def absurd(
    settings: Settings, queue_connection: AsyncConnection, fake_app: FakeApp
) -> AsyncIterator[AsyncAbsurd]:
    app_client = AppClient(settings)
    absurd = AsyncAbsurd(queue_connection, queue_name=BUDGET_EVENTS_QUEUE)
    absurd.register_task(BUDGETS_AFFECTED_TASK)(build_budgets_affected(app_client))

    yield absurd

    await app_client.close()
