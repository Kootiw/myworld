# MyWorld server: one world for claude.ai, Claude Code on any computer, and the 3D view.
#   docker build -t myworld .
#   docker run -d --name myworld -p 127.0.0.1:4319:4319 -v myworld:/data myworld
#   docker exec myworld myworld token
# Put it behind HTTPS (claude.ai only connects to https:// addresses) and set MYWORLD_PUBLIC_URL to that address.
FROM node:22-alpine
WORKDIR /app
COPY plugin/server ./plugin/server
COPY plugin/web ./plugin/web
RUN ln -s /app/plugin/server/bin/myworld.js /usr/local/bin/myworld \
  && mkdir -p /data && chown node:node /data
ENV MYWORLD_HOME=/data MYWORLD_HOST=0.0.0.0 MYWORLD_PORT=4319 MYWORLD_NO_BROWSER=1 NODE_ENV=production
USER node
VOLUME /data
EXPOSE 4319
# Shell form, so it asks the port the server really uses (serve reads PORT before MYWORLD_PORT).
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- "http://127.0.0.1:${PORT:-${MYWORLD_PORT:-4319}}/healthz" || exit 1
CMD ["node", "/app/plugin/server/bin/myworld.js", "serve"]
