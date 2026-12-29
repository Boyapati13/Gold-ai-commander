FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run lint && npm test && npm run build

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY --from=build /app/dist ./dist
COPY --from=build /app/server.js /app/signalEngine.js /app/backtestEngine.js /app/historicalFutures.js /app/newsEngine.js /app/economicCalendar.js /app/alertMonitor.js ./
COPY --from=build /app/research/*.js ./research/
COPY --from=build /app/utils/signalFormulaCore.js /app/utils/confirmedAlerts.js /app/utils/newsTradeGuard.js ./utils/
USER node
EXPOSE 3000
CMD ["node", "server.js"]
