FROM node:22-alpine

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY . .

ENV NODE_ENV=production
ENV DEPLOY_MODE=cloud
ENV BOT_MODE=webhook
ENV GENERATION_BACKEND=api
ENV UPLOAD_BACKEND=supabase
ENV PORT=8080

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${PORT}/health || exit 1

CMD ["node", "bot.mjs"]
