import json
import logging
import sys
from typing import Any

from budget_worker.settings import LogLevel

# Never pass amounts, descriptions or emails to the logger: it writes whatever the call
# site gives it. Task, user and budget ids are the only identifiers it carries.

LOGGER_NAME = "budget_worker"

PYTHON_LEVELS: dict[LogLevel, int] = {
    "trace": 5,
    "debug": logging.DEBUG,
    "info": logging.INFO,
    "warn": logging.WARNING,
    "error": logging.ERROR,
    "fatal": logging.CRITICAL,
}

PINO_LEVELS = {5: 10, logging.DEBUG: 20, logging.INFO: 30, logging.WARNING: 40}
PINO_ERROR_LEVEL = 50
PINO_FATAL_LEVEL = 60

STANDARD_RECORD_FIELDS = frozenset(logging.LogRecord("", 0, "", 0, "", (), None).__dict__) | {
    "message",
    "asctime",
    "taskName",
}


class PinoJsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        line: dict[str, Any] = {
            "level": PINO_LEVELS.get(
                record.levelno,
                PINO_FATAL_LEVEL if record.levelno >= logging.CRITICAL else PINO_ERROR_LEVEL,
            ),
            "time": round(record.created * 1000),
            "msg": record.getMessage(),
        }

        line.update(
            (field, value)
            for field, value in record.__dict__.items()
            if field not in STANDARD_RECORD_FIELDS
        )

        if isinstance(record.exc_info, tuple) and record.exc_info[1] is not None:
            line["err"] = {
                "type": type(record.exc_info[1]).__name__,
                "message": str(record.exc_info[1]),
                "stack": self.formatException(record.exc_info),
            }

        return json.dumps(line, default=str)


def configure_logging(log_level: LogLevel) -> None:
    logger = logging.getLogger(LOGGER_NAME)
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(PinoJsonFormatter())

    logger.handlers = [handler]
    logger.setLevel(PYTHON_LEVELS[log_level])
