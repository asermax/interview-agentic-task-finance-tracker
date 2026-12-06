from psycopg import AsyncConnection

from budget_worker.settings import Settings


async def open_queue_connection(settings: Settings) -> AsyncConnection:
    # PGlite serves every socket client from one session, so server-side
    # prepared statement names would collide across connections.
    return await AsyncConnection.connect(
        settings.database_url,
        autocommit=True,
        prepare_threshold=None,
    )
