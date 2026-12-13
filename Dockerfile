# StockBolo on Cloud Run: build the app and the API bundle, then serve everything from server/server.mjs.
# node:22-slim pinned by digest (multi-arch index, 2026-12-09). Bump it on purpose, not by accident.
ARG NODE_IMAGE=node:22-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070

FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
ARG VITE_GMAPS_KEY=""
ENV VITE_GMAPS_KEY=$VITE_GMAPS_KEY
# Type-checks, then builds the client (dist/) and bundles api/ into server/api/.
RUN npm run build

FROM ${NODE_IMAGE}
WORKDIR /app
# Set before installing, so nothing in the runtime stage pulls in devDependencies.
ENV NODE_ENV=production
COPY package*.json ./
# Only the server's runtime deps (firestore, google-auth-library, ws), exactly as the lockfile pins them.
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY --from=build /app/server ./server
USER node
CMD ["node", "server/server.mjs"]
