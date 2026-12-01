FROM node:22.14.0-alpine AS builder
WORKDIR /usr/src/app

# Copy the application files and install dependencies
COPY . .
RUN npm ci
RUN npm run build

# Production stage
FROM node:22.14.0-alpine

WORKDIR /usr/src/app
ENV TZ=UTC

# Copy the built application files from the builder stage
COPY --from=builder /usr/src/app/ .

# Process manager
RUN npm install pm2 -g

RUN addgroup -S appgroup && \
    adduser -S -D -h /home/appuser -s /bin/sh -G appgroup appuser && \
    mkdir -p /home/appuser/.pm2 && \
    mkdir -p /usr/src/app/logs && \
    chown -R appuser:appgroup /home/appuser /usr/src/app/logs

ENV HOME=/home/appuser
USER appuser

EXPOSE 8787

# API container. Run the tenant worker as a second container from the same image with
#   pm2-runtime ecosystem.config.js --only mobpilot-tenant-worker
# Migrations run from the pipeline before the new version starts:
#   node build/src/scripts/db.js migrate   then   node build/src/scripts/db.js migrate:tenants
CMD ["sh", "-c", "pm2-runtime ecosystem.config.js --only mobpilot-api"]
