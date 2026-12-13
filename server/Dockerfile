FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json* ./
COPY server/package.json ./server/
COPY web/package.json ./web/
RUN npm install --workspace server --omit=dev

FROM node:22-alpine
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY server ./server
WORKDIR /app/server
EXPOSE 3000
CMD ["sh", "-c", "if [ -z \"$MIGRATION_DATABASE_URL\" ]; then echo \"MIGRATION_DATABASE_URL is required\" >&2; exit 1; fi; DATABASE_URL=\"$MIGRATION_DATABASE_URL\" npm run migrate && exec node src/server.js"]
