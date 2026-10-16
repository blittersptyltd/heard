FROM node:22-alpine
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --ignore-scripts
COPY gateway.ts server.ts ./
USER node
CMD ["node", "--experimental-strip-types", "server.ts"]
