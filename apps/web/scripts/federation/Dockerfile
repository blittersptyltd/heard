FROM node:22-alpine
WORKDIR /app
RUN npm install --omit=dev --ignore-scripts --no-audit --no-fund --no-save sharp@0.35.5
COPY worker.cjs ./
USER node
CMD ["node","worker.cjs"]
