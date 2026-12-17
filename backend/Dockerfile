FROM node:20-alpine

WORKDIR /app/backend

COPY backend/package.json backend/package-lock.json ./
RUN npm install --omit=dev

COPY backend/ ./
COPY shared/highlight-client.txt /app/shared/highlight-client.txt

EXPOSE 3001

CMD ["node", "server.js"]
