FROM python:3.11-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 OMP_THREAD_LIMIT=1 OPENBLAS_NUM_THREADS=1
RUN apt-get update && apt-get install -y --no-install-recommends tesseract-ocr-eng tesseract-ocr libglib2.0-0 && rm -rf /var/lib/apt/lists/* && useradd --create-home desk
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
RUN apt-get update && apt-get install -y --no-install-recommends fonts-noto-core tesseract-ocr-hin && rm -rf /var/lib/apt/lists/*
COPY ocr-requirements.txt .
ARG MULTILINGUAL=1
RUN if [ "$MULTILINGUAL" = 1 ]; then pip install --no-cache-dir -r ocr-requirements.txt; fi
RUN mkdir /home/desk/models && chown desk:desk /home/desk/models
COPY . .
USER desk
CMD ["uvicorn", "desk.api:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log"]
