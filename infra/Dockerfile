FROM node:24-bookworm-slim AS web
WORKDIR /src
COPY frontend/package*.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ .
ENV VITE_API_BASE_URL=/api/v1 VITE_ENABLE_MOCKS=false VITE_MAX_UPLOAD_MB=12
RUN npm run build && test -s dist/index.html
FROM nginx:alpine
COPY --from=web /src/dist/ /usr/share/nginx/html/
COPY infra/production.conf /etc/nginx/conf.d/default.conf
COPY --chmod=755 infra/40-tls.sh /docker-entrypoint.d/40-tls.sh
