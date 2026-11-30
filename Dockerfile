FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev
COPY server.mjs *.html *.css *.js ./
ENV NODE_ENV=production PORT=8080
RUN apk add --no-cache su-exec
ENTRYPOINT ["sh","-ec","chown node:node /data && exec su-exec node:node \"$@\"", "--"]
EXPOSE 8080
CMD ["node","server.mjs"]

