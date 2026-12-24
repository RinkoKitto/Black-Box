FROM node:20-bookworm-slim
WORKDIR /opt/ncm
RUN npm config set registry https://registry.npmmirror.com \
 && npm install --no-audit --no-fund --omit=dev @neteasecloudmusicapienhanced/api
COPY run.cjs /opt/ncm/run.cjs
EXPOSE 18766
CMD ["node", "/opt/ncm/run.cjs"]
