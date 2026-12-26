FROM python:3.12-slim
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends tzdata ca-certificates && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY safehouse_cloud ./safehouse_cloud

ENV SAFEHOUSE_CLOUD_HOST=0.0.0.0
ENV SAFEHOUSE_CLOUD_PORT=7860
ENV SAFEHOUSE_CLOUD_DB=/data/safehouse_cloud.sqlite

EXPOSE 7860
CMD ["python", "-m", "safehouse_cloud.server"]
