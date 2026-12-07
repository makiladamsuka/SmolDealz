# --- STAGE 1: Build the React frontend ---
FROM node:20-slim AS frontend-builder
WORKDIR /frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# --- STAGE 2: Final Python + Playwright runtime ---
FROM python:3.11-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    HEADLESS=true \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    PORT=7860

WORKDIR /app

# Install Python dependencies and exact matching Chromium + Linux system libraries
COPY requirements.txt ./
RUN apt-get update \
    && apt-get install -y --no-install-recommends libatomic1 \
    && pip install --no-cache-dir -r requirements.txt \
    && playwright install --with-deps chromium \
    && rm -rf /var/lib/apt/lists/*

# Copy backend code and compiled React frontend
COPY src/ ./src/
COPY --from=frontend-builder /frontend/dist ./frontend/dist

# Run as non-root user with writable screenshots directory
# (a+rX / a+rwX also supports Heroku's dynamic non-root container UID)
RUN useradd -m -u 1000 appuser \
    && mkdir -p /app/data/screenshots \
    && chown -R appuser:appuser /app /ms-playwright \
    && chmod -R a+rX /ms-playwright \
    && chmod -R a+rwX /app/data

USER appuser

EXPOSE 7860

CMD ["sh", "-c", "uvicorn src.server:app --host 0.0.0.0 --port ${PORT:-7860}"]
