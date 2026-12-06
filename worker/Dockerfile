# Python worker for the budgets-affected queue. Runs the same console script
# as local development; the app's database and URL come from the environment
# (DATABASE_URL, APP_URL, INTERNAL_API_KEY).

FROM python:3.13-slim
WORKDIR /app
RUN pip install --no-cache-dir poetry==2.5.2
ENV POETRY_VIRTUALENVS_CREATE=false \
    POETRY_NO_INTERACTION=1 \
    PYTHONUNBUFFERED=1
COPY pyproject.toml poetry.lock ./
RUN poetry install --only main --no-root
COPY src ./src
RUN poetry install --only main
USER nobody
CMD ["budget-worker"]
