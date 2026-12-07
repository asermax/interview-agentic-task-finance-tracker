import logging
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

from budget_tasks import clear_queue
from budget_worker.app_client import AppClient
from budget_worker.budgets_affected import BudgetsAffectedHandler, build_budgets_affected
from budget_worker.logging_setup import LOGGER_NAME
from budget_worker.queue_connection import open_queue_connection
from budget_worker.queues import BUDGET_EVENTS_QUEUE, BUDGETS_AFFECTED_TASK
from budget_worker.settings import Settings
from fake_app import APP_URL, INTERNAL_API_KEY, FakeApp

REPOSITORY_ROOT = Path(__file__).resolve().parents[2]
SOCKET_HOST_START_TIMEOUT_SECONDS = 120
SOCKET_HOST_READY_PREFIX = "pglite-socket ready "


def free_port() -> int:
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))

        return probe.getsockname()[1]


def read_socket_host_url(socket_host_process: subprocess.Popen[str]) -> str:
    assert socket_host_process.stdout is not None
    deadline = time.monotonic() + SOCKET_HOST_START_TIMEOUT_SECONDS
    socket_host_output: list[str] = []

    while time.monotonic() < deadline:
        readable, _, _ = select.select([socket_host_process.stdout], [], [], 1)

        if not readable:
            continue

        line = socket_host_process.stdout.readline()

        if not line:
            break

        socket_host_output.append(line)

        if line.startswith(SOCKET_HOST_READY_PREFIX):
            return line.removeprefix(SOCKET_HOST_READY_PREFIX).strip()

    raise RuntimeError("the app's socket host did not start:\n" + "".join(socket_host_output))


@pytest.fixture(scope="session")
def database_url() -> Iterator[str]:
    socket_host_process = subprocess.Popen(
        ["pnpm", "exec", "tsx", "scripts/pglite-socket-host.ts", "--port", str(free_port())],
        cwd=REPOSITORY_ROOT,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        start_new_session=True,
    )

    try:
        yield read_socket_host_url(socket_host_process)
    finally:
        os.killpg(socket_host_process.pid, signal.SIGTERM)
        socket_host_process.wait(timeout=30)


@pytest.fixture(autouse=True)
def reset_worker_logging() -> Iterator[None]:
    yield

    worker_logger = logging.getLogger(LOGGER_NAME)
    worker_logger.handlers = []
    worker_logger.setLevel(logging.NOTSET)


@pytest.fixture
def settings(database_url: str) -> Settings:
    return Settings(database_url=database_url, app_url=APP_URL, internal_api_key=INTERNAL_API_KEY)


@pytest.fixture
async def queue_connection(settings: Settings) -> AsyncIterator[AsyncConnection]:
    opened_queue_connection = await open_queue_connection(settings)

    await clear_queue(opened_queue_connection)

    yield opened_queue_connection

    await opened_queue_connection.close()


@pytest.fixture
def fake_app() -> Iterator[FakeApp]:
    with FakeApp(APP_URL, INTERNAL_API_KEY) as fake_app:
        yield fake_app


@pytest.fixture
async def app_client(settings: Settings) -> AsyncIterator[AppClient]:
    app_client = AppClient(settings)

    yield app_client

    await app_client.close()


@pytest.fixture
def budgets_affected_handler(app_client: AppClient) -> BudgetsAffectedHandler:
    return build_budgets_affected(app_client)


@pytest.fixture
def absurd(
    queue_connection: AsyncConnection,
    fake_app: FakeApp,
    budgets_affected_handler: BudgetsAffectedHandler,
) -> AsyncAbsurd:
    absurd = AsyncAbsurd(queue_connection, queue_name=BUDGET_EVENTS_QUEUE)
    absurd.register_task(BUDGETS_AFFECTED_TASK)(budgets_affected_handler)

    return absurd
