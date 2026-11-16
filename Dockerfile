FROM node:22-alpine

WORKDIR /app

# Сначала только манифесты — слой с зависимостями кешируется отдельно от кода.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY . .

ENV NODE_ENV=production
EXPOSE 3000

CMD ["node", "server/index.js"]
