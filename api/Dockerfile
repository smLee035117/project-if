FROM node:26-bookworm-slim AS build

WORKDIR /app/api

COPY api/package.json api/package-lock.json ./
RUN npm ci

COPY api/ ./
RUN npm run build


FROM node:26-bookworm-slim AS runtime

WORKDIR /app/api

COPY api/package.json api/package-lock.json ./
RUN npm ci --omit=dev

ENV NODE_ENV=production

COPY --from=build /app/api/dist ./dist
COPY api/public ./public
COPY data/ /app/data/

USER node

EXPOSE 3000

CMD ["node", "dist/main.js"]