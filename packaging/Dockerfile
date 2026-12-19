# Stage 1: Build React SPA
FROM node:22-alpine AS frontend-builder
WORKDIR /src/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# Stage 2: Python FastAPI + SPA Runtime
FROM python:3.12-slim
WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    LABOLAB_DATA_DIR=/app/labolab_data

COPY backend/requirements.txt /app/backend/requirements.txt
RUN pip install --no-cache-dir -r /app/backend/requirements.txt

COPY backend/app /app/backend/app
COPY --from=frontend-builder /src/frontend/dist /app/frontend/dist

WORKDIR /app/backend
EXPOSE 8765
VOLUME ["/app/labolab_data"]

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8765"]
