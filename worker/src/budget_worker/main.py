import asyncio
import logging
import os
import signal
import socket

from absurd_sdk import AsyncAbsurd

from budget_worker.app_client import AppClient
from budget_worker.budgets_affected import build_budgets_affected
from budget_worker.logging_setup import configure_logging
from budget_worker.queue_connection import open_queue_connection
from budget_worker.queues import BUDGET_EVENTS_QUEUE, BUDGETS_AFFECTED_TASK
from budget_worker.settings import Settings, SettingsError, read_settings

logger = logging.getLogger(__name__)


async def serve_budget_worker(settings: Settings) -> None:
    configure_logging(settings.log_level)

    logger.info(
        "budget worker starting",
        extra={
            "appUrl": settings.app_url,
            "concurrency": settings.worker_concurrency,
            "pollIntervalSeconds": settings.poll_interval_seconds,
            "claimTimeoutSeconds": settings.claim_timeout_seconds,
        },
    )

    app_client = AppClient(settings)

    try:
        await app_client.wait_until_ready(settings.ready_timeout_seconds)
        queue_connection = await open_queue_connection(settings)

        try:
            absurd = AsyncAbsurd(queue_connection, queue_name=BUDGET_EVENTS_QUEUE)
            absurd.register_task(BUDGETS_AFFECTED_TASK)(build_budgets_affected(app_client))

            loop = asyncio.get_running_loop()
            loop.add_signal_handler(signal.SIGTERM, absurd.stop_worker)
            loop.add_signal_handler(signal.SIGINT, absurd.stop_worker)

            logger.info("budget worker ready")

            await absurd.start_worker(
                worker_id=f"{socket.gethostname()}:{os.getpid()}",
                claim_timeout=settings.claim_timeout_seconds,
                concurrency=settings.worker_concurrency,
                poll_interval=settings.poll_interval_seconds,
            )

            logger.info("budget worker stopped")
        finally:
            await queue_connection.close()
    finally:
        await app_client.close()


def run_budget_worker() -> None:
    try:
        settings = read_settings()
    except SettingsError as error:
        raise SystemExit(f"budget-worker: {error}") from error

    try:
        asyncio.run(serve_budget_worker(settings))
    except TimeoutError as error:
        raise SystemExit(f"budget-worker: {error}") from error
