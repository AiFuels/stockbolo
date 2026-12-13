# StockBolo on Cloud Run: build the app, then serve it with the Live proxy (server/server.mjs).
FROM node:22-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
ARG VITE_GMAPS_KEY=""
ENV VITE_GMAPS_KEY=$VITE_GMAPS_KEY
RUN npm run build

FROM node:22-slim
WORKDIR /app
RUN npm i --no-save --omit=dev ws@8
COPY --from=build /app/dist ./dist
COPY server ./server
ENV NODE_ENV=production
CMD ["node", "server/server.mjs"]
