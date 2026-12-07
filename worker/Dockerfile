# Python worker for the budgets-affected queue. Runs the same console script
# as local development; the app's database and URL come from the environment
# (DATABASE_URL, APP_URL, INTERNAL_API_KEY).

FROM python:3.13-slim
COPY --from=ghcr.io/astral-sh/uv:0.13.13 /uv /usr/local/bin/uv
WORKDIR /app
ENV UV_NO_DEV=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    PATH="/app/.venv/bin:$PATH" \
    PYTHONUNBUFFERED=1
COPY pyproject.toml uv.lock ./
RUN uv sync --locked --no-install-project
COPY src ./src
RUN uv sync --locked --no-editable
USER nobody
CMD ["budget-worker"]
