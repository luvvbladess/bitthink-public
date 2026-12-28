FROM python:3.12-slim AS libredwg_builder

RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    curl \
    ca-certificates \
    xz-utils \
    libpcre2-dev \
    pkg-config \
    && rm -rf /var/lib/apt/lists/*

RUN curl -fsSL https://github.com/LibreDWG/libredwg/releases/download/0.15/libredwg-0.15.tar.xz -o /tmp/libredwg.tar.xz \
    && mkdir -p /tmp/libredwg \
    && tar -xf /tmp/libredwg.tar.xz -C /tmp/libredwg --strip-components=1 \
    && cd /tmp/libredwg \
    && ./configure --prefix=/usr/local --disable-write --disable-bindings --disable-shared --disable-docs CFLAGS="-O1" \
    && make -j"$(nproc)" -C src \
    && make -j"$(nproc)" -C programs dwg2dxf dwgread \
    && mkdir -p /out/usr/local/bin \
    && install -m 755 programs/dwg2dxf programs/dwgread /out/usr/local/bin/ \
    && rm -rf /tmp/libredwg /tmp/libredwg.tar.xz

FROM python:3.12-slim

WORKDIR /app

# Install system deps for document parsing / matplotlib / PostgreSQL
RUN apt-get update && apt-get install -y --no-install-recommends \
    gcc \
    libffi-dev \
    libssl-dev \
    libxml2-dev \
    libxslt1-dev \
    zlib1g-dev \
    libpcre2-8-0 \
    tesseract-ocr tesseract-ocr-rus tesseract-ocr-eng \
    libpq-dev \
    && rm -rf /var/lib/apt/lists/*

COPY --from=libredwg_builder /out/usr/local/bin/dwg* /usr/local/bin/

# Старый формат .doc: только LibreOffice превращает его в .docx с сохранением
# шрифтов, полей, колонтитулов и таблиц, а без этого присланный образец
# оформления в .doc остаётся набором слов и шаблоном служить не может.
# Замерено на настоящем ИТТ: +375 МБ к образу, 1.08 с на файл. Код работает и
# без пакета — тогда .doc читается как текст, без оформления.
RUN apt-get update && apt-get install -y --no-install-recommends \
    libreoffice-writer-nogui \
    libreoffice-calc-nogui \
    libreoffice-impress-nogui \
    fonts-liberation \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY . /app

# Make sure the uploads directory exists (used by document upload / static files).
RUN mkdir -p /app/uploads

ENV PYTHONPATH=/app

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
